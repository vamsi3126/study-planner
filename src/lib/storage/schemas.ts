import { z } from "zod";

export const CURRENT_SCHEMA_VERSION = 1;

export const SchemaMetadataSchema = z.object({
  schemaVersion: z.number().int().min(1),
  appliedMigrations: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const SystemConfigurationSchema = z.object({
  schemaVersion: z.number().int().min(1),
  storageVerifiedPrivate: z.boolean(),
  lastVerifiedAt: z.string(),
  maxSessionsPerUser: z.number().int().positive(),
  maxUploadBytes: z.number().int().positive(),
  rateLimitNote: z.string(),
});

export const EmailIndexEntrySchema = z.object({
  emailHash: z.string().min(32),
  userId: z.string().uuid(),
  createdAt: z.string(),
});

export const UserProfileSchema = z.object({
  userId: z.string().uuid(),
  name: z.string().min(1).max(120),
  email: z.string().email(),
  emailVerified: z.boolean(),
  timezone: z.string().min(1),
  morningReminderTime: z.string().regex(/^\d{2}:\d{2}$/),
  subjectRemindersEnabled: z.boolean(),
  emailPreferences: z.object({
    dailyMorningEnabled: z.boolean(),
    subjectRemindersEnabled: z.boolean(),
    missedSessionAlerts: z.boolean(),
  }),
  theme: z.enum(["light", "dark", "system"]),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const UserAuthRecordSchema = z.object({
  userId: z.string().uuid(),
  emailHash: z.string().min(32),
  passwordHash: z.string().min(1),
  dekWrapped: z.string().min(1),
  emailVerificationTokenHash: z.string().optional(),
  emailVerificationExpiresAt: z.string().optional(),
  passwordResetTokenHash: z.string().optional(),
  passwordResetExpiresAt: z.string().optional(),
  activeSessions: z.array(
    z.object({
      sessionId: z.string(),
      createdAt: z.string(),
      expiresAt: z.string(),
      userAgentHash: z.string().optional(),
    })
  ),
  failedLoginAttempts: z.number().int().min(0),
  lockedUntil: z.string().optional(),
  deletedAt: z.string().optional(),
  updatedAt: z.string(),
});

export const TopicItemSchema = z.object({
  topicId: z.string().min(1),
  title: z.string().min(1),
  subtopics: z.array(z.string()),
  completed: z.boolean(),
  completedAt: z.string().optional(),
});

export const StudySessionSchema = z.object({
  sessionId: z.string().uuid(),
  planId: z.string().uuid(),
  userId: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  subject: z.string().min(1),
  chapter: z.string(),
  topics: z.array(TopicItemSchema),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  notes: z.string(),
  status: z.enum(["upcoming", "ongoing", "completed", "missed"]),
  scheduleRevision: z.number().int().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().optional(),
});

export const StudyPlanSchema = z.object({
  planId: z.string().uuid(),
  userId: z.string().uuid(),
  title: z.string().min(1),
  sourceType: z.enum(["pdf", "xlsx", "csv", "manual"]),
  fileName: z.string().optional(),
  subjects: z.array(z.string()),
  sessionCount: z.number().int().min(0),
  isActive: z.boolean().optional().default(true),
  pausedAt: z.string().optional(),
  resumedFromDate: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const NotificationJobSchema = z.object({
  jobId: z.string().uuid(),
  userId: z.string().uuid(),
  sessionId: z.string().uuid().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notificationType: z.enum(["daily_morning", "subject_reminder"]),
  scheduledAtUtc: z.string(),
  timezone: z.string(),
  scheduleRevision: z.number().int().min(1),
  idempotencyKey: z.string().min(1),
  status: z.enum([
    "scheduled",
    "processing",
    "provider_accepted",
    "delivered",
    "failed",
    "missed",
    "cancelled",
    "uncertain",
  ]),
  retryCount: z.number().int().min(0),
  nextRetryAtUtc: z.string().optional(),
  providerMessageId: z.string().optional(),
  lastError: z.string().optional(),
  sentAtUtc: z.string().optional(),
  deliveredAtUtc: z.string().optional(),
  subjectLabel: z.string().optional(),
  emailSubjectSnapshot: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const WorkerLeaseSchema = z.object({
  jobId: z.string().uuid(),
  workerId: z.string().min(1),
  acquiredAtUtc: z.string(),
  leaseExpiresAtUtc: z.string(),
  attempt: z.number().int().min(1),
});

export const DueJobIndexBucketSchema = z.object({
  dateBucket: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  updatedAt: z.string(),
  jobs: z.array(
    z.object({
      jobId: z.string().uuid(),
      userId: z.string().uuid(),
      scheduledAtUtc: z.string(),
      status: z.enum([
        "scheduled",
        "processing",
        "provider_accepted",
        "delivered",
        "failed",
        "missed",
        "cancelled",
        "uncertain",
      ]),
      notificationType: z.enum(["daily_morning", "subject_reminder"]),
    })
  ),
});
