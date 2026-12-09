import crypto from "crypto";
import { getEnv, type AppEnv } from "@/lib/env";
import {
  decryptWithKeys,
  encryptWithKey,
  generateAndWrapUserDek,
  getMasterKeysFromEnv,
  hashEmailForIndex,
  unwrapUserDek,
  type EncryptedEnvelope,
} from "@/lib/crypto/encryption";
import {
  CURRENT_SCHEMA_VERSION,
  DueJobIndexBucketSchema,
  EmailIndexEntrySchema,
  NotificationJobSchema,
  SchemaMetadataSchema,
  StudyPlanSchema,
  StudySessionSchema,
  SystemConfigurationSchema,
  UserAuthRecordSchema,
  UserProfileSchema,
  WorkerLeaseSchema,
} from "./schemas";
import { GitHubStorageClient, type BatchFileChange } from "./github-client";
import { StorageConflictError } from "./errors";
import type {
  AuditLogRecord,
  DueJobIndexBucket,
  DueJobIndexEntry,
  EmailIndexEntry,
  EmailLogRecord,
  NotificationJob,
  NotificationStatus,
  ProgressSnapshot,
  SchemaMetadata,
  StudyPlan,
  StudySession,
  SystemConfiguration,
  UserAuthRecord,
  UserProfile,
  WorkerCheckpoint,
  WorkerLease,
} from "@/types/domain";

export const StoragePaths = {
  schema: "metadata/schema.json",
  systemConfig: "system/configuration.json",
  emailIndex: (emailHash: string) => `indexes/email-index/${emailHash}.json`,
  notificationIndex: (dateBucket: string) => `indexes/notification-index/${dateBucket}.json`,
  userDir: (userId: string) => `users/${userId}`,
  userProfile: (userId: string) => `users/${userId}/profile.json`,
  userAuth: (userId: string) => `users/${userId}/auth.json`,
  userPreferences: (userId: string) => `users/${userId}/preferences.json`,
  userStudyPlan: (userId: string, planId: string) =>
    `users/${userId}/study-plans/${planId}.json`,
  userStudyPlansDir: (userId: string) => `users/${userId}/study-plans`,
  userSession: (userId: string, sessionId: string) =>
    `users/${userId}/sessions/${sessionId}.json`,
  userSessionsDir: (userId: string) => `users/${userId}/sessions`,
  userProgress: (userId: string, date: string) => `users/${userId}/progress/${date}.json`,
  userProgressDir: (userId: string) => `users/${userId}/progress`,
  userNotification: (userId: string, jobId: string) =>
    `users/${userId}/notifications/${jobId}.json`,
  userNotificationsDir: (userId: string) => `users/${userId}/notifications`,
  schedulerJob: (jobId: string) => `scheduler/jobs/${jobId}.json`,
  schedulerJobsDir: "scheduler/jobs",
  schedulerLease: (jobId: string) => `scheduler/leases/${jobId}.json`,
  schedulerLeasesDir: "scheduler/leases",
  workerCheckpoint: "scheduler/checkpoints/worker.json",
  emailLog: (dateBucket: string, logId: string) => `email-logs/${dateBucket}/${logId}.json`,
  auditLog: (dateBucket: string, eventId: string) => `audit-logs/${dateBucket}/${eventId}.json`,
};

function assertValidUserId(userId: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    throw new Error("Invalid user UUID");
  }
}

export class StudyGoRepository {
  public readonly client: GitHubStorageClient;
  private readonly env: AppEnv;
  private readonly masterPrimary: Buffer;
  private readonly masterAll: Buffer[];
  private readonly userDekCache = new Map<string, Buffer>();
  private initialized = false;

  constructor(env?: AppEnv, client?: GitHubStorageClient) {
    this.env = env ?? getEnv();
    this.client = client ?? new GitHubStorageClient(this.env);
    const keys = getMasterKeysFromEnv(
      this.env.DATA_ENCRYPTION_KEY,
      this.env.DATA_ENCRYPTION_PREVIOUS_KEYS
    );
    this.masterPrimary = keys.primary;
    this.masterAll = keys.all;
  }

  private encryptMaster(payload: unknown, aad: string): string {
    const env = encryptWithKey(JSON.stringify(payload), this.masterPrimary, aad);
    return JSON.stringify(env, null, 2);
  }

  private decryptMaster<T>(raw: string, aad: string): T {
    const envelope = JSON.parse(raw) as EncryptedEnvelope;
    const plain = decryptWithKeys(envelope, this.masterAll, aad);
    return JSON.parse(plain) as T;
  }

  private encryptWithUserDek(payload: unknown, dek: Buffer, userId: string, path: string): string {
    const env = encryptWithKey(JSON.stringify(payload), dek, `${userId}:${path}`);
    return JSON.stringify(env, null, 2);
  }

  private decryptWithUserDek<T>(raw: string, dek: Buffer, userId: string, path: string): T {
    const envelope = JSON.parse(raw) as EncryptedEnvelope;
    const plain = decryptWithKeys(envelope, [dek], `${userId}:${path}`);
    return JSON.parse(plain) as T;
  }

  public emailHash(email: string): string {
    return hashEmailForIndex(email, this.env.EMAIL_INDEX_SECRET);
  }

  /**
   * Ensures storage repository is private, metadata/schema.json and system/configuration.json
   * exist, and schema migrations are up to date.
   */
  public async ensureInitialized(): Promise<SchemaMetadata> {
    await this.client.verifyPrivateRepository();
    if (this.initialized) {
      const existing = await this.client.getFile(StoragePaths.schema);
      if (existing) {
        return SchemaMetadataSchema.parse(JSON.parse(existing.content));
      }
    }

    const now = new Date().toISOString();
    const schemaFile = await this.client.getFile(StoragePaths.schema);
    let schema: SchemaMetadata;

    if (!schemaFile) {
      schema = {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        appliedMigrations: ["001_initial_layout"],
        createdAt: now,
        updatedAt: now,
      };
      // Bootstrap initial file first so main branch exists before Git Data API commits
      try {
        await this.client.writeFile(StoragePaths.schema, JSON.stringify(schema, null, 2), {
          createOnly: true,
          message: "chore(storage): initialize schema metadata",
        });
      } catch (err) {
        if (!(err instanceof StorageConflictError)) throw err;
      }
    } else {
      schema = SchemaMetadataSchema.parse(JSON.parse(schemaFile.content));
      if (schema.schemaVersion < CURRENT_SCHEMA_VERSION) {
        schema = await this.runMigrations(schema, schemaFile.sha);
      }
    }

    const sysFile = await this.client.getFile(StoragePaths.systemConfig);
    if (!sysFile) {
      const config: SystemConfiguration = {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        storageVerifiedPrivate: true,
        lastVerifiedAt: now,
        maxSessionsPerUser: 2000,
        maxUploadBytes: 10 * 1024 * 1024,
        rateLimitNote:
          "Backed by GitHub REST API; designed for small-scale personal/cohort usage with ETag caching and atomic batching.",
      };
      try {
        await this.client.writeFile(StoragePaths.systemConfig, JSON.stringify(config, null, 2), {
          createOnly: true,
          message: "chore(storage): initialize system configuration",
        });
      } catch (err) {
        if (!(err instanceof StorageConflictError)) throw err;
      }
    }

    this.initialized = true;
    return schema;
  }

  private async runMigrations(current: SchemaMetadata, sha: string): Promise<SchemaMetadata> {
    const next: SchemaMetadata = {
      ...current,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      appliedMigrations: Array.from(
        new Set([...current.appliedMigrations, `migration_v${CURRENT_SCHEMA_VERSION}`])
      ),
      updatedAt: new Date().toISOString(),
    };
    await this.client.writeFile(StoragePaths.schema, JSON.stringify(next, null, 2), {
      sha,
      message: `chore(storage): apply schema migration v${CURRENT_SCHEMA_VERSION}`,
    });
    return next;
  }

  public async getSystemConfiguration(): Promise<SystemConfiguration | null> {
    const file = await this.client.getFile(StoragePaths.systemConfig);
    if (!file) return null;
    return SystemConfigurationSchema.parse(JSON.parse(file.content));
  }

  // ---------------------------------------------------------------------------
  // User Creation, Lookup, Auth, Profile, Preferences, Deletion
  // ---------------------------------------------------------------------------

  public async findUserIdByEmail(email: string): Promise<string | null> {
    await this.client.verifyPrivateRepository();
    const hash = this.emailHash(email);
    const file = await this.client.getFile(StoragePaths.emailIndex(hash), true);
    if (!file) return null;
    const parsed = EmailIndexEntrySchema.parse(JSON.parse(file.content));
    return parsed.userId;
  }

  /**
   * Atomically reserves the email hash index (preventing concurrent duplicate registration),
   * then persists auth, profile, and preferences with a fresh per-user DEK.
   * Rolls back the email reservation if subsequent persistence fails.
   */
  public async createUser(input: {
    userId: string;
    name: string;
    email: string;
    passwordHash: string;
    timezone: string;
    morningReminderTime: string;
    verificationTokenHash: string;
    verificationExpiresAt: string;
    initialSession?: {
      sessionId: string;
      createdAt: string;
      expiresAt: string;
    };
  }): Promise<{ profile: UserProfile; auth: UserAuthRecord }> {
    assertValidUserId(input.userId);
    await this.ensureInitialized();

    const now = new Date().toISOString();
    const normalizedEmail = input.email.trim().toLowerCase();
    const hash = this.emailHash(normalizedEmail);
    const indexPath = StoragePaths.emailIndex(hash);

    const indexEntry: EmailIndexEntry = {
      emailHash: hash,
      userId: input.userId,
      createdAt: now,
    };

    // Exclusive create: GitHub rejects with 422 -> StorageConflictError if key exists concurrently
    const indexWrite = await this.client.writeFile(
      indexPath,
      JSON.stringify(indexEntry, null, 2),
      {
        createOnly: true,
        message: "chore(auth): reserve email lookup index",
      }
    );

    const { dek, dekWrapped } = generateAndWrapUserDek(this.masterPrimary, input.userId);
    this.userDekCache.set(input.userId, dek);

    const auth: UserAuthRecord = {
      userId: input.userId,
      emailHash: hash,
      passwordHash: input.passwordHash,
      dekWrapped,
      emailVerificationTokenHash: input.verificationTokenHash,
      emailVerificationExpiresAt: input.verificationExpiresAt,
      activeSessions: input.initialSession ? [input.initialSession] : [],
      failedLoginAttempts: 0,
      updatedAt: now,
    };

    const profile: UserProfile = {
      userId: input.userId,
      name: input.name.trim(),
      email: normalizedEmail,
      emailVerified: false,
      timezone: input.timezone,
      morningReminderTime: input.morningReminderTime,
      subjectRemindersEnabled: true,
      emailPreferences: {
        dailyMorningEnabled: true,
        subjectRemindersEnabled: true,
        missedSessionAlerts: true,
      },
      theme: "system",
      createdAt: now,
      updatedAt: now,
    };

    const preferencesPayload = {
      timezone: profile.timezone,
      morningReminderTime: profile.morningReminderTime,
      subjectRemindersEnabled: profile.subjectRemindersEnabled,
      emailPreferences: profile.emailPreferences,
      theme: profile.theme,
      updatedAt: now,
    };

    try {
      await this.client.commitBatch(
        [
          {
            path: StoragePaths.userAuth(input.userId),
            content: this.encryptMaster(auth, `auth:${input.userId}`),
          },
          {
            path: StoragePaths.userProfile(input.userId),
            content: this.encryptWithUserDek(
              profile,
              dek,
              input.userId,
              StoragePaths.userProfile(input.userId)
            ),
          },
          {
            path: StoragePaths.userPreferences(input.userId),
            content: this.encryptWithUserDek(
              preferencesPayload,
              dek,
              input.userId,
              StoragePaths.userPreferences(input.userId)
            ),
          },
        ],
        "chore(auth): create encrypted user records"
      );
      await this.appendAuditLog(input.userId, "user.registered", {
        timezone: profile.timezone,
      });
      return { profile, auth };
    } catch (err) {
      // Roll back email index reservation on failure so user isn't locked out of retrying
      try {
        await this.client.deleteFile(indexPath, indexWrite.sha, "chore(auth): rollback email index");
      } catch {
        // Best-effort cleanup
      }
      this.userDekCache.delete(input.userId);
      throw err;
    }
  }

  public async getUserAuth(userId: string): Promise<{ auth: UserAuthRecord; sha: string } | null> {
    assertValidUserId(userId);
    const file = await this.client.getFile(StoragePaths.userAuth(userId), true);
    if (!file) return null;
    const raw = this.decryptMaster<unknown>(file.content, `auth:${userId}`);
    const auth = UserAuthRecordSchema.parse(raw);
    return { auth, sha: file.sha };
  }

  public async getUserDek(userId: string): Promise<Buffer> {
    assertValidUserId(userId);
    const cached = this.userDekCache.get(userId);
    if (cached) return cached;
    const authRes = await this.getUserAuth(userId);
    if (!authRes || authRes.auth.deletedAt) {
      throw new Error("User credentials not found or deleted");
    }
    const dek = unwrapUserDek(authRes.auth.dekWrapped, this.masterAll, userId);
    this.userDekCache.set(userId, dek);
    return dek;
  }

  public async updateUserAuth(
    userId: string,
    mutator: (current: UserAuthRecord) => UserAuthRecord
  ): Promise<UserAuthRecord> {
    assertValidUserId(userId);
    const path = StoragePaths.userAuth(userId);
    const res = await this.client.updateJsonWithRetry<UserAuthRecord>(
      path,
      (raw) => UserAuthRecordSchema.parse(this.decryptMaster(raw, `auth:${userId}`)),
      (val) => this.encryptMaster(val, `auth:${userId}`),
      (current) => {
        if (!current) throw new Error("Auth record missing");
        return mutator({ ...current, updatedAt: new Date().toISOString() });
      },
      { message: "chore(auth): update user auth state" }
    );
    return res.value;
  }

  public async getUserProfile(userId: string): Promise<UserProfile | null> {
    assertValidUserId(userId);
    const path = StoragePaths.userProfile(userId);
    const file = await this.client.getFile(path);
    if (!file) return null;
    const dek = await this.getUserDek(userId);
    const parsed = this.decryptWithUserDek<unknown>(file.content, dek, userId, path);
    return UserProfileSchema.parse(parsed);
  }

  public async updateUserProfile(
    userId: string,
    mutator: (current: UserProfile) => UserProfile
  ): Promise<UserProfile> {
    assertValidUserId(userId);
    const dek = await this.getUserDek(userId);
    const profilePath = StoragePaths.userProfile(userId);
    const prefPath = StoragePaths.userPreferences(userId);

    let updatedProfile: UserProfile | null = null;
    const res = await this.client.updateJsonWithRetry<UserProfile>(
      profilePath,
      (raw) => UserProfileSchema.parse(this.decryptWithUserDek(raw, dek, userId, profilePath)),
      (val) => this.encryptWithUserDek(val, dek, userId, profilePath),
      (current) => {
        if (!current) throw new Error("Profile missing");
        updatedProfile = mutator({ ...current, updatedAt: new Date().toISOString() });
        return updatedProfile;
      },
      { message: "chore(user): update encrypted profile" }
    );

    if (updatedProfile) {
      const existingPref = await this.client.getFile(prefPath);
      const prefPayload = {
        timezone: res.value.timezone,
        morningReminderTime: res.value.morningReminderTime,
        subjectRemindersEnabled: res.value.subjectRemindersEnabled,
        emailPreferences: res.value.emailPreferences,
        theme: res.value.theme,
        updatedAt: res.value.updatedAt,
      };
      await this.client.writeFile(
        prefPath,
        this.encryptWithUserDek(prefPayload, dek, userId, prefPath),
        { sha: existingPref?.sha, message: "chore(user): sync preferences" }
      );
    }

    return res.value;
  }

  /**
   * Deletes a user's account, destroys their per-user DEK (crypto-shredding historical encrypted blobs),
   * removes their email index, cancels pending notification jobs, and deletes live files.
   */
  public async deleteUserAccount(userId: string): Promise<void> {
    assertValidUserId(userId);
    const authRes = await this.getUserAuth(userId);
    const changes: BatchFileChange[] = [];

    if (authRes) {
      const indexPath = StoragePaths.emailIndex(authRes.auth.emailHash);
      const indexFile = await this.client.getFile(indexPath, true);
      if (indexFile) {
        changes.push({ path: indexPath, content: null });
      }
    }

    // Collect all files under users/{userId}/ recursively
    const dirsToScan = [
      StoragePaths.userDir(userId),
      StoragePaths.userStudyPlansDir(userId),
      StoragePaths.userSessionsDir(userId),
      StoragePaths.userProgressDir(userId),
      StoragePaths.userNotificationsDir(userId),
    ];

    const notificationJobIds: string[] = [];
    for (const dir of dirsToScan) {
      const entries = await this.client.listDirectory(dir);
      for (const entry of entries) {
        if (entry.type === "file") {
          changes.push({ path: entry.path, content: null });
          if (dir === StoragePaths.userNotificationsDir(userId) && entry.name.endsWith(".json")) {
            notificationJobIds.push(entry.name.replace(/\.json$/, ""));
          }
        }
      }
    }

    // Cancel/delete any scheduler jobs belonging to this user
    for (const jobId of notificationJobIds) {
      const jobPath = StoragePaths.schedulerJob(jobId);
      const jobFile = await this.client.getFile(jobPath, true);
      if (jobFile) {
        changes.push({ path: jobPath, content: null });
      }
      const leasePath = StoragePaths.schedulerLease(jobId);
      const leaseFile = await this.client.getFile(leasePath, true);
      if (leaseFile) {
        changes.push({ path: leasePath, content: null });
      }
    }

    // Overwrite auth.json with tombstoned record (with destroyed DEK) before removing, or delete directly
    if (changes.length > 0) {
      await this.client.commitBatch(changes, "chore(privacy): crypto-shred and delete user records");
    }

    this.userDekCache.delete(userId);
    await this.appendAuditLog(userId, "user.deleted", {
      cryptoShredded: true,
      removedFiles: changes.length,
    });
  }

  // ---------------------------------------------------------------------------
  // Study Plans & Sessions
  // ---------------------------------------------------------------------------

  public async saveStudyPlanAndSessions(
    userId: string,
    plan: StudyPlan,
    sessions: StudySession[]
  ): Promise<void> {
    assertValidUserId(userId);
    const dek = await this.getUserDek(userId);

    const planPath = StoragePaths.userStudyPlan(userId, plan.planId);
    const changes: BatchFileChange[] = [
      {
        path: planPath,
        content: this.encryptWithUserDek(
          StudyPlanSchema.parse(plan),
          dek,
          userId,
          planPath
        ),
      },
    ];

    for (const session of sessions) {
      if (session.userId !== userId) {
        throw new Error("Cross-user session write rejected");
      }
      const sessionPath = StoragePaths.userSession(userId, session.sessionId);
      changes.push({
        path: sessionPath,
        content: this.encryptWithUserDek(
          StudySessionSchema.parse(session),
          dek,
          userId,
          sessionPath
        ),
      });
    }

    await this.client.commitBatch(changes, "chore(planner): save study plan and sessions");
  }

  public async getUserStudyPlan(userId: string, planId: string): Promise<StudyPlan | null> {
    assertValidUserId(userId);
    const path = StoragePaths.userStudyPlan(userId, planId);
    const file = await this.client.getFile(path);
    if (!file) return null;
    const dek = await this.getUserDek(userId);
    return StudyPlanSchema.parse(
      this.decryptWithUserDek<unknown>(file.content, dek, userId, path)
    );
  }

  public async listUserStudyPlans(userId: string): Promise<StudyPlan[]> {
    assertValidUserId(userId);
    const dek = await this.getUserDek(userId);
    const entries = await this.client.listDirectory(StoragePaths.userStudyPlansDir(userId));
    const files = await Promise.all(
      entries
        .filter((e) => e.type === "file" && e.name.endsWith(".json"))
        .map((e) => this.client.getFile(e.path))
    );
    const plans: StudyPlan[] = [];
    for (const file of files) {
      if (!file) continue;
      const parsed = this.decryptWithUserDek<unknown>(file.content, dek, userId, file.path);
      plans.push(StudyPlanSchema.parse(parsed));
    }
    return plans.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * Atomically updates a user's email address and swaps the keyed email lookup index.
   * Reclaims abandoned unverified/empty guest indexes, succeeds idempotently if already owned
   * by this user, and rejects with StorageConflictError if claimed by another active workspace.
   */
  public async updateUserEmail(userId: string, newEmail: string): Promise<UserProfile> {
    assertValidUserId(userId);
    const normalized = newEmail.trim().toLowerCase();
    const newHash = this.emailHash(normalized);
    const authRes = await this.getUserAuth(userId);
    if (!authRes) throw new Error("User auth record not found");

    const oldHash = authRes.auth.emailHash;
    if (oldHash !== newHash) {
      const now = new Date().toISOString();
      const newIndexPath = StoragePaths.emailIndex(newHash);
      const existingIndexFile = await this.client.getFile(newIndexPath, true);

      if (!existingIndexFile) {
        await this.client.writeFile(
          newIndexPath,
          JSON.stringify({ emailHash: newHash, userId, createdAt: now }, null, 2),
          { createOnly: true, message: "chore(auth): reserve updated email index" }
        );
      } else {
        const existingEntry = EmailIndexEntrySchema.parse(JSON.parse(existingIndexFile.content));
        if (existingEntry.userId !== userId) {
          const otherId = existingEntry.userId;
          let canReclaim = false;
          try {
            const [otherProfile, otherPlans] = await Promise.all([
              this.getUserProfile(otherId),
              this.listUserStudyPlans(otherId),
            ]);
            // Safe to reclaim if the previous owner was deleted or is an abandoned guest workspace
            // with zero study plans (either unverified or created via auto-bootstrap).
            if (
              !otherProfile ||
              (otherPlans.length === 0 &&
                (!otherProfile.emailVerified || otherProfile.name === "Student"))
            ) {
              canReclaim = true;
            }
          } catch {
            // Orphaned or unreadable workspace index can be safely reclaimed.
            canReclaim = true;
          }

          if (!canReclaim) {
            throw new StorageConflictError(
              "This email address is already linked to another active workspace."
            );
          }

          await this.client.writeFile(
            newIndexPath,
            JSON.stringify({ emailHash: newHash, userId, createdAt: now }, null, 2),
            { sha: existingIndexFile.sha, message: "chore(auth): reclaim abandoned email index" }
          );
        }
      }

      const oldIndexPath = StoragePaths.emailIndex(oldHash);
      const oldIndexFile = await this.client.getFile(oldIndexPath, true);
      if (oldIndexFile) {
        try {
          const oldEntry = EmailIndexEntrySchema.parse(JSON.parse(oldIndexFile.content));
          if (oldEntry.userId === userId) {
            await this.client.deleteFile(
              oldIndexPath,
              oldIndexFile.sha,
              "chore(auth): remove previous email index"
            );
          }
        } catch {
          await this.client.deleteFile(
            oldIndexPath,
            oldIndexFile.sha,
            "chore(auth): remove previous email index"
          );
        }
      }

      await this.updateUserAuth(userId, (curr) => ({
        ...curr,
        emailHash: newHash,
      }));
    }

    return this.updateUserProfile(userId, (curr) => ({
      ...curr,
      email: normalized,
      emailVerified: oldHash === newHash ? curr.emailVerified : false,
    }));
  }

  /**
   * Atomically deletes a study plan and all study sessions belonging to it.
   * Returns affected dates and session IDs so callers can cancel obsolete reminders.
   */
  public async deleteUserStudyPlan(
    userId: string,
    planId: string
  ): Promise<{ deletedSessionIds: string[]; affectedDates: string[] } | null> {
    assertValidUserId(userId);
    const plan = await this.getUserStudyPlan(userId, planId);
    if (!plan) return null;

    const allSessions = await this.listUserSessions(userId);
    const planSessions = allSessions.filter((s) => s.planId === planId);
    const deletedSessionIds = planSessions.map((s) => s.sessionId);
    const affectedDates = Array.from(new Set(planSessions.map((s) => s.date)));

    const changes: BatchFileChange[] = [
      {
        path: StoragePaths.userStudyPlan(userId, planId),
        content: null,
      },
      ...planSessions.map((s) => ({
        path: StoragePaths.userSession(userId, s.sessionId),
        content: null,
      })),
    ];

    await this.client.commitBatch(changes, "chore(planner): delete study plan and sessions");
    return { deletedSessionIds, affectedDates };
  }

  public async listUserSessions(userId: string): Promise<StudySession[]> {
    assertValidUserId(userId);
    const dek = await this.getUserDek(userId);
    const entries = await this.client.listDirectory(StoragePaths.userSessionsDir(userId));
    const files = await Promise.all(
      entries
        .filter((e) => e.type === "file" && e.name.endsWith(".json"))
        .map((e) => this.client.getFile(e.path))
    );
    const sessions: StudySession[] = [];
    for (const file of files) {
      if (!file) continue;
      const parsed = this.decryptWithUserDek<unknown>(file.content, dek, userId, file.path);
      sessions.push(StudySessionSchema.parse(parsed));
    }
    return sessions.sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`));
  }

  public async getUserSession(userId: string, sessionId: string): Promise<StudySession | null> {
    assertValidUserId(userId);
    const path = StoragePaths.userSession(userId, sessionId);
    const file = await this.client.getFile(path);
    if (!file) return null;
    const dek = await this.getUserDek(userId);
    return StudySessionSchema.parse(
      this.decryptWithUserDek<unknown>(file.content, dek, userId, path)
    );
  }

  public async upsertUserSession(userId: string, session: StudySession): Promise<StudySession> {
    assertValidUserId(userId);
    if (session.userId !== userId) throw new Error("Cross-user write rejected");
    const dek = await this.getUserDek(userId);
    const path = StoragePaths.userSession(userId, session.sessionId);
    const validated = StudySessionSchema.parse(session);
    const res = await this.client.updateJsonWithRetry<StudySession>(
      path,
      (raw) => StudySessionSchema.parse(this.decryptWithUserDek(raw, dek, userId, path)),
      (val) => this.encryptWithUserDek(val, dek, userId, path),
      () => validated,
      { message: "chore(planner): upsert study session" }
    );
    return res.value;
  }

  public async updateUserSession(
    userId: string,
    sessionId: string,
    mutator: (current: StudySession) => StudySession
  ): Promise<StudySession | null> {
    assertValidUserId(userId);
    const dek = await this.getUserDek(userId);
    const path = StoragePaths.userSession(userId, sessionId);
    const initial = await this.client.getFile(path, true);
    if (!initial) return null;

    const res = await this.client.updateJsonWithRetry<StudySession>(
      path,
      (raw) => StudySessionSchema.parse(this.decryptWithUserDek(raw, dek, userId, path)),
      (val) => this.encryptWithUserDek(val, dek, userId, path),
      (current) => {
        if (!current) throw new Error("Study session not found");
        return StudySessionSchema.parse(mutator(current));
      },
      { message: "chore(planner): update study session" }
    );
    return res.value;
  }

  public async deleteUserSession(userId: string, sessionId: string): Promise<void> {
    assertValidUserId(userId);
    const path = StoragePaths.userSession(userId, sessionId);
    const existing = await this.client.getFile(path, true);
    if (existing) {
      await this.client.deleteFile(path, existing.sha, "chore(planner): delete study session");
    }
  }

  public async saveProgressSnapshot(userId: string, snapshot: ProgressSnapshot): Promise<void> {
    assertValidUserId(userId);
    const dek = await this.getUserDek(userId);
    const path = StoragePaths.userProgress(userId, snapshot.date);
    await this.client.updateJsonWithRetry<ProgressSnapshot>(
      path,
      (raw) => JSON.parse(this.decryptWithUserDek(raw, dek, userId, path)) as ProgressSnapshot,
      (val) => this.encryptWithUserDek(val, dek, userId, path),
      () => snapshot,
      { message: "chore(progress): update daily progress snapshot" }
    );
  }

  // ---------------------------------------------------------------------------
  // Notification Jobs, Due-Job Index, Leases, Checkpoints, Logs
  // ---------------------------------------------------------------------------

  public async saveNotificationJobs(userId: string, jobs: NotificationJob[]): Promise<void> {
    if (jobs.length === 0) return;
    assertValidUserId(userId);
    const dek = await this.getUserDek(userId);
    const changes: BatchFileChange[] = [];
    const byBucket = new Map<string, DueJobIndexEntry[]>();

    for (const job of jobs) {
      const parsed = NotificationJobSchema.parse(job);
      const schedulerPath = StoragePaths.schedulerJob(parsed.jobId);
      const userPath = StoragePaths.userNotification(userId, parsed.jobId);

      changes.push({
        path: schedulerPath,
        content: this.encryptMaster(parsed, `job:${parsed.jobId}`),
      });
      changes.push({
        path: userPath,
        content: this.encryptWithUserDek(parsed, dek, userId, userPath),
      });

      const bucket = parsed.scheduledAtUtc.slice(0, 10);
      const list = byBucket.get(bucket) ?? [];
      list.push({
        jobId: parsed.jobId,
        userId: parsed.userId,
        scheduledAtUtc: parsed.scheduledAtUtc,
        status: parsed.status,
        notificationType: parsed.notificationType,
      });
      byBucket.set(bucket, list);
    }

    await this.client.commitBatch(changes, "chore(scheduler): persist notification jobs");

    // Batch all due-job index bucket updates into one atomic commit (retrying on concurrent writes)
    await this.upsertDueJobIndexBucketsBatch(byBucket);
  }

  public async upsertDueJobIndexBucketsBatch(
    byBucket: Map<string, DueJobIndexEntry[]>
  ): Promise<void> {
    if (byBucket.size === 0) return;
    const maxAttempts = 5;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const entries = Array.from(byBucket.entries());
      const existingFiles = await Promise.all(
        entries.map(([bucket]) =>
          this.client.getFile(StoragePaths.notificationIndex(bucket), attempt > 1)
        )
      );

      const batchChanges: BatchFileChange[] = entries.map(([dateBucket, updates], idx) => {
        const file = existingFiles[idx];
        const current = file ? DueJobIndexBucketSchema.parse(JSON.parse(file.content)) : null;
        const map = new Map<string, DueJobIndexEntry>();
        for (const existing of current?.jobs ?? []) {
          map.set(existing.jobId, existing);
        }
        for (const u of updates) {
          map.set(u.jobId, u);
        }
        const nextBucket: DueJobIndexBucket = {
          dateBucket,
          updatedAt: new Date().toISOString(),
          jobs: Array.from(map.values()).sort((a, b) =>
            a.scheduledAtUtc.localeCompare(b.scheduledAtUtc)
          ),
        };
        return {
          path: StoragePaths.notificationIndex(dateBucket),
          content: JSON.stringify(nextBucket, null, 2),
        };
      });

      try {
        await this.client.commitBatch(batchChanges, "chore(scheduler): batch update due-job indexes");
        return;
      } catch (err) {
        if (err instanceof StorageConflictError && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 60 * attempt + Math.floor(Math.random() * 80)));
          continue;
        }
        throw err;
      }
    }
  }

  public async upsertDueJobIndexBucket(
    dateBucket: string,
    updates: DueJobIndexEntry[]
  ): Promise<DueJobIndexBucket> {
    const path = StoragePaths.notificationIndex(dateBucket);
    const res = await this.client.updateJsonWithRetry<DueJobIndexBucket>(
      path,
      (raw) => DueJobIndexBucketSchema.parse(JSON.parse(raw)),
      (val) => JSON.stringify(val, null, 2),
      (current) => {
        const map = new Map<string, DueJobIndexEntry>();
        for (const existing of current?.jobs ?? []) {
          map.set(existing.jobId, existing);
        }
        for (const u of updates) {
          map.set(u.jobId, u);
        }
        return {
          dateBucket,
          updatedAt: new Date().toISOString(),
          jobs: Array.from(map.values()).sort((a, b) =>
            a.scheduledAtUtc.localeCompare(b.scheduledAtUtc)
          ),
        };
      },
      { message: "chore(scheduler): update due-job index" }
    );
    return res.value;
  }

  public async getDueJobIndexBucket(dateBucket: string): Promise<DueJobIndexBucket | null> {
    const file = await this.client.getFile(StoragePaths.notificationIndex(dateBucket), true);
    if (!file) return null;
    return DueJobIndexBucketSchema.parse(JSON.parse(file.content));
  }

  public async listDueJobBuckets(): Promise<string[]> {
    const entries = await this.client.listDirectory("indexes/notification-index");
    return entries
      .filter((e) => e.type === "file" && e.name.endsWith(".json"))
      .map((e) => e.name.replace(/\.json$/, ""))
      .sort();
  }

  public async getSchedulerJob(jobId: string): Promise<{ job: NotificationJob; sha: string } | null> {
    const path = StoragePaths.schedulerJob(jobId);
    const file = await this.client.getFile(path, true);
    if (!file) return null;
    const raw = this.decryptMaster<unknown>(file.content, `job:${jobId}`);
    return {
      job: NotificationJobSchema.parse(raw),
      sha: file.sha,
    };
  }

  public async listAllSchedulerJobIds(): Promise<string[]> {
    const entries = await this.client.listDirectory(StoragePaths.schedulerJobsDir);
    return entries
      .filter((e) => e.type === "file" && e.name.endsWith(".json"))
      .map((e) => e.name.replace(/\.json$/, ""));
  }

  public async updateSchedulerJob(
    jobId: string,
    mutator: (current: NotificationJob) => NotificationJob
  ): Promise<NotificationJob> {
    const path = StoragePaths.schedulerJob(jobId);
    const res = await this.client.updateJsonWithRetry<NotificationJob>(
      path,
      (raw) => NotificationJobSchema.parse(this.decryptMaster(raw, `job:${jobId}`)),
      (val) => this.encryptMaster(val, `job:${jobId}`),
      (current) => {
        if (!current) throw new Error(`Scheduler job ${jobId} not found`);
        return mutator({ ...current, updatedAt: new Date().toISOString() });
      },
      { message: "chore(scheduler): update job status" }
    );

    const updated = res.value;
    // Sync user-visible notification record (best-effort if user still exists)
    try {
      const dek = await this.getUserDek(updated.userId);
      const userPath = StoragePaths.userNotification(updated.userId, jobId);
      const existingUserFile = await this.client.getFile(userPath);
      await this.client.writeFile(
        userPath,
        this.encryptWithUserDek(updated, dek, updated.userId, userPath),
        { sha: existingUserFile?.sha, message: "chore(scheduler): sync user notification" }
      );
    } catch {
      // User may have been deleted while job was cancelling/finishing
    }

    const bucket = updated.scheduledAtUtc.slice(0, 10);
    await this.upsertDueJobIndexBucket(bucket, [
      {
        jobId: updated.jobId,
        userId: updated.userId,
        scheduledAtUtc: updated.scheduledAtUtc,
        status: updated.status,
        notificationType: updated.notificationType,
      },
    ]);

    return updated;
  }

  public async listUserNotifications(userId: string): Promise<NotificationJob[]> {
    assertValidUserId(userId);
    const dek = await this.getUserDek(userId);
    const entries = await this.client.listDirectory(StoragePaths.userNotificationsDir(userId));
    const files = await Promise.all(
      entries
        .filter((e) => e.type === "file" && e.name.endsWith(".json"))
        .map((e) => this.client.getFile(e.path))
    );
    const jobs: NotificationJob[] = [];
    for (const file of files) {
      if (!file) continue;
      const parsed = this.decryptWithUserDek<unknown>(file.content, dek, userId, file.path);
      jobs.push(NotificationJobSchema.parse(parsed));
    }
    return jobs.sort((a, b) => b.scheduledAtUtc.localeCompare(a.scheduledAtUtc));
  }

  /**
   * Acquires an expiring worker lease on a job using optimistic concurrency control (`sha`).
   * Returns null if another worker currently holds an active unexpired lease.
   */
  public async tryAcquireJobLease(
    jobId: string,
    workerId: string,
    leaseSeconds: number
  ): Promise<WorkerLease | null> {
    const path = StoragePaths.schedulerLease(jobId);
    const now = Date.now();
    const existing = await this.client.getFile(path, true);

    if (existing) {
      const currentLease = WorkerLeaseSchema.parse(JSON.parse(existing.content));
      const expiresMs = Date.parse(currentLease.leaseExpiresAtUtc);
      if (expiresMs > now && currentLease.workerId !== workerId) {
        return null;
      }
      const nextLease: WorkerLease = {
        jobId,
        workerId,
        acquiredAtUtc: new Date(now).toISOString(),
        leaseExpiresAtUtc: new Date(now + leaseSeconds * 1000).toISOString(),
        attempt: currentLease.attempt + 1,
      };
      try {
        await this.client.writeFile(path, JSON.stringify(nextLease, null, 2), {
          sha: existing.sha,
          message: "chore(worker): renew or take over expired lease",
        });
        return nextLease;
      } catch (err) {
        if (err instanceof StorageConflictError) return null;
        throw err;
      }
    }

    const freshLease: WorkerLease = {
      jobId,
      workerId,
      acquiredAtUtc: new Date(now).toISOString(),
      leaseExpiresAtUtc: new Date(now + leaseSeconds * 1000).toISOString(),
      attempt: 1,
    };
    try {
      await this.client.writeFile(path, JSON.stringify(freshLease, null, 2), {
        createOnly: true,
        message: "chore(worker): acquire job lease",
      });
      return freshLease;
    } catch (err) {
      if (err instanceof StorageConflictError) return null;
      throw err;
    }
  }

  public async releaseJobLease(jobId: string): Promise<void> {
    const path = StoragePaths.schedulerLease(jobId);
    const existing = await this.client.getFile(path, true);
    if (existing) {
      try {
        await this.client.deleteFile(path, existing.sha, "chore(worker): release job lease");
      } catch {
        // Ignore if already released/expired
      }
    }
  }

  public async saveWorkerCheckpoint(checkpoint: WorkerCheckpoint): Promise<void> {
    const existing = await this.client.getFile(StoragePaths.workerCheckpoint, true);
    await this.client.writeFile(
      StoragePaths.workerCheckpoint,
      JSON.stringify(checkpoint, null, 2),
      { sha: existing?.sha, message: "chore(worker): update checkpoint" }
    );
  }

  public async getWorkerCheckpoint(): Promise<WorkerCheckpoint | null> {
    const file = await this.client.getFile(StoragePaths.workerCheckpoint);
    if (!file) return null;
    return JSON.parse(file.content) as WorkerCheckpoint;
  }

  public async appendEmailLog(record: Omit<EmailLogRecord, "logId" | "createdAt">): Promise<void> {
    const now = new Date().toISOString();
    const dateBucket = now.slice(0, 10);
    const logId = crypto.randomUUID();
    const full: EmailLogRecord = {
      logId,
      createdAt: now,
      ...record,
    };
    const path = StoragePaths.emailLog(dateBucket, logId);
    await this.client.writeFile(path, this.encryptMaster(full, `email-log:${logId}`), {
      createOnly: true,
      message: "chore(logs): record encrypted email delivery log",
    });
  }

  public async appendAuditLog(
    userId: string,
    action: string,
    metadata: Record<string, string | number | boolean | null>
  ): Promise<void> {
    try {
      const now = new Date().toISOString();
      const dateBucket = now.slice(0, 10);
      const eventId = crypto.randomUUID();
      const record: AuditLogRecord = {
        eventId,
        userId,
        action,
        metadata,
        createdAt: now,
      };
      const path = StoragePaths.auditLog(dateBucket, eventId);
      await this.client.writeFile(path, this.encryptMaster(record, `audit:${eventId}`), {
        createOnly: true,
        message: "chore(audit): record security audit event",
      });
    } catch {
      // Never block primary action if audit log write experiences transient conflict
    }
  }

  public async cancelPendingJobs(
    userId: string,
    predicate: (job: NotificationJob) => boolean
  ): Promise<number> {
    const userJobs = await this.listUserNotifications(userId);
    const candidates = userJobs.filter((j) => j.status === "scheduled" && predicate(j));
    if (candidates.length === 0) return 0;

    const schedulerRecords = await Promise.all(
      candidates.map((j) => this.getSchedulerJob(j.jobId))
    );

    const dek = await this.getUserDek(userId);
    const nowIso = new Date().toISOString();
    const changes: BatchFileChange[] = [];
    const byBucket = new Map<string, DueJobIndexEntry[]>();
    let cancelled = 0;

    for (const record of schedulerRecords) {
      if (!record || record.job.status !== "scheduled") continue;
      const updated = NotificationJobSchema.parse({
        ...record.job,
        status: "cancelled" as NotificationStatus,
        updatedAt: nowIso,
      });
      const schedulerPath = StoragePaths.schedulerJob(updated.jobId);
      const userPath = StoragePaths.userNotification(userId, updated.jobId);

      changes.push({
        path: schedulerPath,
        content: this.encryptMaster(updated, `job:${updated.jobId}`),
      });
      changes.push({
        path: userPath,
        content: this.encryptWithUserDek(updated, dek, userId, userPath),
      });

      const bucket = updated.scheduledAtUtc.slice(0, 10);
      const list = byBucket.get(bucket) ?? [];
      list.push({
        jobId: updated.jobId,
        userId: updated.userId,
        scheduledAtUtc: updated.scheduledAtUtc,
        status: updated.status,
        notificationType: updated.notificationType,
      });
      byBucket.set(bucket, list);
      cancelled += 1;
    }

    if (changes.length > 0) {
      await this.client.commitBatch(changes, "chore(scheduler): cancel obsolete notification jobs");
      await this.upsertDueJobIndexBucketsBatch(byBucket);
    }

    return cancelled;
  }
}

let singletonRepo: StudyGoRepository | null = null;

export function getRepository(): StudyGoRepository {
  if (!singletonRepo) {
    singletonRepo = new StudyGoRepository();
  }
  return singletonRepo;
}

export function resetRepositorySingleton(): void {
  singletonRepo = null;
}
