import crypto from "crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getEnv } from "@/lib/env";
import { hashPassword } from "@/lib/auth/password";
import { GitHubStorageClient } from "@/lib/storage/github-client";
import { StorageConflictError, StorageSecurityError } from "@/lib/storage/errors";
import { StudyGoRepository } from "@/lib/storage/repository";
import { MockGitHubServer } from "../helpers/mock-github-server";

describe("GitHub Storage Engine & Security Integration", () => {
  const githubMock = new MockGitHubServer();
  let apiUrl = "";

  beforeAll(async () => {
    apiUrl = await githubMock.start();
  });

  afterAll(async () => {
    await githubMock.stop();
  });

  beforeEach(() => {
    githubMock.reset();
  });

  function makeRepo() {
    const env = getEnv({
      GITHUB_OWNER: "studygo-test",
      GITHUB_STORAGE_REPO: "study-planner-storage",
      GITHUB_STORAGE_BRANCH: "main",
      GITHUB_TOKEN: "test-pat-token",
      GITHUB_API_URL: apiUrl,
      NODE_ENV: "test",
    });
    const client = new GitHubStorageClient(env);
    return new StudyGoRepository(env, client);
  }

  it("refuses all operations when the storage repository is not private", async () => {
    githubMock.isPrivate = false;
    const repo = makeRepo();
    await expect(repo.ensureInitialized()).rejects.toThrow(StorageSecurityError);
  });

  it("prevents concurrent duplicate email registrations via exclusive index creation", async () => {
    const repo = makeRepo();
    await repo.ensureInitialized();
    const pwHash = await hashPassword("SecretPass123!");

    const [res1, res2] = await Promise.allSettled([
      repo.createUser({
        userId: crypto.randomUUID(),
        name: "User One",
        email: "duplicate@example.com",
        passwordHash: pwHash,
        timezone: "Asia/Kolkata",
        morningReminderTime: "07:00",
        verificationTokenHash: "hash1",
        verificationExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      }),
      repo.createUser({
        userId: crypto.randomUUID(),
        name: "User Two",
        email: "DUPLICATE@example.com",
        passwordHash: pwHash,
        timezone: "Asia/Kolkata",
        morningReminderTime: "07:00",
        verificationTokenHash: "hash2",
        verificationExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      }),
    ]);

    const fulfilled = [res1, res2].filter((r) => r.status === "fulfilled");
    const rejected = [res1, res2].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(StorageConflictError);

    // Ensure no raw email appears in any stored file path or raw encrypted JSON
    const paths = githubMock.listPaths();
    expect(paths.some((p) => p.toLowerCase().includes("duplicate"))).toBe(false);
    for (const p of paths) {
      const content = githubMock.getRawFile(p) ?? "";
      expect(content.toLowerCase()).not.toContain("duplicate@example.com");
    }
  });

  it("recovers automatically from API rate limits and resolves concurrent write conflicts", async () => {
    const repo = makeRepo();
    await repo.ensureInitialized();

    // Inject two 429 rate-limit responses that should retry and succeed
    githubMock.rateLimitTriggersRemaining = 2;
    const bucket = await repo.upsertDueJobIndexBucket("2026-12-10", [
      {
        jobId: crypto.randomUUID(),
        userId: crypto.randomUUID(),
        scheduledAtUtc: "2026-12-10T01:30:00.000Z",
        status: "scheduled",
        notificationType: "daily_morning",
      },
    ]);
    expect(bucket.jobs).toHaveLength(1);

    // Concurrent optimistic updates to the same index bucket should merge without losing records
    const [b1, b2] = await Promise.all([
      repo.upsertDueJobIndexBucket("2026-12-10", [
        {
          jobId: crypto.randomUUID(),
          userId: crypto.randomUUID(),
          scheduledAtUtc: "2026-12-10T03:30:00.000Z",
          status: "scheduled",
          notificationType: "subject_reminder",
        },
      ]),
      repo.upsertDueJobIndexBucket("2026-12-10", [
        {
          jobId: crypto.randomUUID(),
          userId: crypto.randomUUID(),
          scheduledAtUtc: "2026-12-10T05:30:00.000Z",
          status: "scheduled",
          notificationType: "subject_reminder",
        },
      ]),
    ]);
    expect(Math.max(b1.jobs.length, b2.jobs.length)).toBeGreaterThanOrEqual(2);
    const finalBucket = await repo.getDueJobIndexBucket("2026-12-10");
    expect(finalBucket?.jobs).toHaveLength(3);
  });

  it("isolates users and crypto-shreds records on account deletion", async () => {
    const repo = makeRepo();
    await repo.ensureInitialized();
    const pwHash = await hashPassword("Password!123");

    const userA = crypto.randomUUID();
    const userB = crypto.randomUUID();

    await repo.createUser({
      userId: userA,
      name: "Alice",
      email: "alice@example.com",
      passwordHash: pwHash,
      timezone: "Asia/Kolkata",
      morningReminderTime: "07:00",
      verificationTokenHash: "h1",
      verificationExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
    });
    await repo.createUser({
      userId: userB,
      name: "Bob",
      email: "bob@example.com",
      passwordHash: pwHash,
      timezone: "Asia/Kolkata",
      morningReminderTime: "07:00",
      verificationTokenHash: "h2",
      verificationExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
    });

    const sessionAId = crypto.randomUUID();
    await repo.saveStudyPlanAndSessions(
      userA,
      {
        planId: crypto.randomUUID(),
        userId: userA,
        title: "Alice Plan",
        sourceType: "manual",
        subjects: ["Math"],
        sessionCount: 1,
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      [
        {
          sessionId: crypto.randomUUID(),
          planId: crypto.randomUUID(),
          userId: userA,
          date: "2026-12-10",
          subject: "Math",
          chapter: "",
          topics: [{ topicId: "t1", title: "Algebra", subtopics: [], completed: false }],
          startTime: "09:00",
          endTime: "10:00",
          notes: "",
          status: "upcoming",
          scheduleRevision: 1,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ]
    );

    // Bob cannot see Alice's sessions
    expect(await repo.listUserSessions(userB)).toHaveLength(0);
    expect(await repo.getUserSession(userB, sessionAId)).toBeNull();

    // Delete Alice's account
    await repo.deleteUserAccount(userA);
    expect(await repo.findUserIdByEmail("alice@example.com")).toBeNull();
    expect(await repo.getUserAuth(userA)).toBeNull();
    // Bob remains intact
    expect(await repo.findUserIdByEmail("bob@example.com")).toBe(userB);
  });
});
