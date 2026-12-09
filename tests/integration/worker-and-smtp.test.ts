import crypto from "crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/auth/password";
import { NodemailerSmtpProvider, type EmailProvider } from "@/lib/email/provider";
import { getEnv, type AppEnv } from "@/lib/env";
import { syncNotificationJobsForDates } from "@/lib/notifications/scheduler";
import { runWorkerCycle } from "@/lib/notifications/worker-engine";
import { GitHubStorageClient } from "@/lib/storage/github-client";
import { StudyGoRepository } from "@/lib/storage/repository";
import type { StudySession } from "@/types/domain";
import { MockGitHubServer } from "../helpers/mock-github-server";
import { MockSmtpServer } from "../helpers/mock-smtp-server";

describe("Persistent Worker, Leasing, Retries, and Real SMTP Delivery", () => {
  const githubMock = new MockGitHubServer();
  const smtpMock = new MockSmtpServer();
  let apiUrl = "";
  let smtpPort = 0;

  beforeAll(async () => {
    apiUrl = await githubMock.start();
    smtpPort = await smtpMock.start();
  });

  afterAll(async () => {
    await smtpMock.stop();
    await githubMock.stop();
  });

  beforeEach(() => {
    githubMock.reset();
    smtpMock.clear();
    smtpMock.nextErrorResponse = null;
  });

  function createContext() {
    const env: AppEnv = getEnv({
      GITHUB_OWNER: "studygo-test",
      GITHUB_STORAGE_REPO: "study-planner-storage",
      GITHUB_STORAGE_BRANCH: "main",
      GITHUB_TOKEN: "test-pat-token",
      GITHUB_API_URL: apiUrl,
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(smtpPort),
      SMTP_SECURE: "false",
      SMTP_FROM: "StudyGo <noreply@studygo.local>",
      REMINDER_GRACE_PERIOD_MINUTES: "45",
      NODE_ENV: "test",
    });
    const repo = new StudyGoRepository(env, new GitHubStorageClient(env));
    const provider = new NodemailerSmtpProvider(env);
    return { env, repo, provider };
  }

  async function seedDec10User(repo: StudyGoRepository) {
    await repo.ensureInitialized();
    const userId = crypto.randomUUID();
    const pwHash = await hashPassword("StudyGo123!");
    await repo.createUser({
      userId,
      name: "Ananya",
      email: "ananya@example.com",
      passwordHash: pwHash,
      timezone: "Asia/Kolkata",
      morningReminderTime: "07:00",
      verificationTokenHash: "vhash",
      verificationExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const profile = await repo.updateUserProfile(userId, (curr) => ({
      ...curr,
      emailVerified: true,
    }));

    const planId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const sessions: StudySession[] = [
      {
        sessionId: crypto.randomUUID(),
        planId,
        userId,
        date: "2026-12-10",
        subject: "Mathematics",
        chapter: "Arithmetic",
        topics: [
          { topicId: "t1", title: "Percentages", subtopics: [], completed: false },
          { topicId: "t2", title: "Averages", subtopics: [], completed: false },
          { topicId: "t3", title: "Number System", subtopics: [], completed: false },
        ],
        startTime: "09:00",
        endTime: "10:00",
        notes: "",
        status: "upcoming",
        scheduleRevision: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        sessionId: crypto.randomUUID(),
        planId,
        userId,
        date: "2026-12-10",
        subject: "Physics",
        chapter: "Waves",
        topics: [{ topicId: "t4", title: "Sound and Waves", subtopics: [], completed: false }],
        startTime: "11:00",
        endTime: "12:00",
        notes: "",
        status: "upcoming",
        scheduleRevision: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        sessionId: crypto.randomUUID(),
        planId,
        userId,
        date: "2026-12-10",
        subject: "Chemistry",
        chapter: "Atoms",
        topics: [{ topicId: "t5", title: "Atomic Structure", subtopics: [], completed: false }],
        startTime: "15:00",
        endTime: "16:00",
        notes: "",
        status: "upcoming",
        scheduleRevision: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    await repo.saveStudyPlanAndSessions(
      userId,
      {
        planId,
        userId,
        title: "Dec 10 Schedule",
        sourceType: "csv",
        subjects: ["Mathematics", "Physics", "Chemistry"],
        sessionCount: 3,
        isActive: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      sessions
    );
    const jobs = await syncNotificationJobsForDates(repo, profile, sessions, ["2026-12-10"]);
    return { userId, profile, sessions, jobs };
  }

  it("delivers all 4 Dec 10 IST emails over SMTP and prevents duplicates across concurrent workers", async () => {
    const { env, repo, provider } = createContext();
    await seedDec10User(repo);

    // 07:05 IST -> 01:35 UTC: Morning digest is due; concurrent workers must send only 1 email!
    const t7am = Date.parse("2026-12-10T01:35:00.000Z");
    const [w1, w2] = await Promise.all([
      runWorkerCycle(repo, provider, { workerId: "w-1", env, nowMs: t7am }),
      runWorkerCycle(repo, provider, { workerId: "w-2", env, nowMs: t7am }),
    ]);
    expect(w1.sent + w2.sent).toBe(1);
    expect(smtpMock.messages).toHaveLength(1);
    expect(smtpMock.messages[0].subject).toBe("Your study plan for today — December 10");

    // 09:00 IST -> 03:30 UTC: Mathematics reminder
    await runWorkerCycle(repo, provider, {
      workerId: "w-1",
      env,
      nowMs: Date.parse("2026-12-10T03:31:00.000Z"),
    });
    expect(smtpMock.messages).toHaveLength(2);
    expect(smtpMock.messages[1].subject).toBe("It's time to start Mathematics!");

    // 11:00 IST -> 05:30 UTC: Physics reminder
    await runWorkerCycle(repo, provider, {
      workerId: "w-1",
      env,
      nowMs: Date.parse("2026-12-10T05:31:00.000Z"),
    });
    expect(smtpMock.messages).toHaveLength(3);
    expect(smtpMock.messages[2].subject).toBe("It's time to start Physics!");

    // 15:00 IST -> 09:30 UTC: Chemistry reminder
    await runWorkerCycle(repo, provider, {
      workerId: "w-1",
      env,
      nowMs: Date.parse("2026-12-10T09:31:00.000Z"),
    });
    expect(smtpMock.messages).toHaveLength(4);
    expect(smtpMock.messages[3].subject).toBe("It's time to start Chemistry!");
  });

  it("retries transient SMTP failures with exponential backoff and never retries uncertain outcomes", async () => {
    const { env, repo, provider } = createContext();
    const { jobs } = await seedDec10User(repo);
    const morningJob = jobs.find((j) => j.notificationType === "daily_morning")!;

    // Inject transient 421 SMTP error
    smtpMock.nextErrorResponse = { code: 421, message: "Temporary service unavailable" };
    const t0 = Date.parse("2026-12-10T01:31:00.000Z");
    const first = await runWorkerCycle(repo, provider, { workerId: "w-1", env, nowMs: t0 });
    expect(first.retried).toBe(1);

    const afterFail = await repo.getSchedulerJob(morningJob.jobId);
    expect(afterFail?.job.status).toBe("failed");
    expect(afterFail?.job.retryCount).toBe(1);
    expect(afterFail?.job.nextRetryAtUtc).toBeDefined();

    // Advance past 1-minute backoff -> retry succeeds!
    const tRetry = Date.parse(afterFail!.job.nextRetryAtUtc!) + 1000;
    const second = await runWorkerCycle(repo, provider, { workerId: "w-1", env, nowMs: tRetry });
    expect(second.sent).toBe(1);
    expect(smtpMock.messages).toHaveLength(1);

    // Now test `uncertain` outcome on Physics reminder: worker must NOT retry it!
    const uncertainProvider: EmailProvider = {
      send: async () => ({
        status: "uncertain",
        provider: "smtp",
        error: "Socket closed after DATA command",
      }),
    };
    const tPhysics = Date.parse("2026-12-10T05:31:00.000Z");
    const uCycle = await runWorkerCycle(repo, uncertainProvider, {
      workerId: "w-1",
      env,
      nowMs: tPhysics,
    });
    expect(uCycle.uncertain).toBe(1);

    // Subsequent cycle with healthy provider must NOT re-send uncertain job
    const followUp = await runWorkerCycle(repo, provider, {
      workerId: "w-1",
      env,
      nowMs: tPhysics + 120_000,
    });
    expect(followUp.sent).toBe(0);
    expect(smtpMock.messages).toHaveLength(1);
  });

  it("marks expired reminders past grace period as missed and cancels jobs when sessions are deleted", async () => {
    const { env, repo, provider } = createContext();
    const { userId, profile, sessions, jobs } = await seedDec10User(repo);

    // Delete Physics session and re-sync -> Physics job must be cancelled
    const physics = sessions.find((s) => s.subject === "Physics")!;
    await repo.deleteUserSession(userId, physics.sessionId);
    await syncNotificationJobsForDates(
      repo,
      profile,
      sessions.filter((s) => s.sessionId !== physics.sessionId),
      ["2026-12-10"]
    );

    const physicsJob = jobs.find((j) => j.subjectLabel === "Physics")!;
    const loadedPhysics = await repo.getSchedulerJob(physicsJob.jobId);
    expect(loadedPhysics?.job.status).toBe("cancelled");

    // Simulate worker booting 3 hours late (past 45m grace period)
    const lateCycle = await runWorkerCycle(repo, provider, {
      workerId: "w-late",
      env,
      nowMs: Date.parse("2026-12-10T04:45:00.000Z"), // 10:15 IST -> 7 AM & 9 AM are >45m late
    });
    expect(lateCycle.missed).toBe(2);
    expect(smtpMock.messages).toHaveLength(0);
  });

  it("recovers jobs stuck in processing after a worker crash/restart", async () => {
    const { env, repo, provider } = createContext();
    const { jobs } = await seedDec10User(repo);
    const mathJob = jobs.find((j) => j.subjectLabel === "Mathematics")!;

    // Simulate crashed worker leaving job in `processing`
    await repo.updateSchedulerJob(mathJob.jobId, (curr) => ({
      ...curr,
      status: "processing",
    }));

    await runWorkerCycle(repo, provider, {
      workerId: "w-recovered",
      env,
      nowMs: Date.parse("2026-12-10T03:35:00.000Z"),
      reconcile: true,
    });

    const recovered = await repo.getSchedulerJob(mathJob.jobId);
    expect(recovered?.job.status).toBe("uncertain");
  });

  it("cancels pending notifications when a plan is paused and reschedules when resumed", async () => {
    const { repo } = createContext();
    const { userId, profile, sessions, jobs } = await seedDec10User(repo);

    // Pause the plan -> all 4 scheduled jobs must be cancelled
    const plans = await repo.listUserStudyPlans(userId);
    await repo.saveStudyPlanAndSessions(
      userId,
      { ...plans[0], isActive: false, pausedAt: "2026-12-09" },
      sessions
    );
    await syncNotificationJobsForDates(repo, profile, sessions, ["2026-12-10"]);

    for (const j of jobs) {
      const loaded = await repo.getSchedulerJob(j.jobId);
      expect(loaded?.job.status).toBe("cancelled");
    }

    // Resume the plan -> new active jobs created
    await repo.saveStudyPlanAndSessions(
      userId,
      { ...plans[0], isActive: true, pausedAt: undefined, resumedFromDate: "2026-12-10" },
      sessions
    );
    const resumedJobs = await syncNotificationJobsForDates(repo, profile, sessions, ["2026-12-10"]);
    expect(resumedJobs).toHaveLength(4);
    expect(resumedJobs.every((j) => j.status === "scheduled")).toBe(true);
  });
});
