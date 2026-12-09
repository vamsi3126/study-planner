export type ThemePreference = "light" | "dark" | "system";

export type SessionStatus = "upcoming" | "ongoing" | "completed" | "missed";

export type NotificationJobType = "daily_morning" | "subject_reminder";

export type NotificationStatus =
  | "scheduled"
  | "processing"
  | "provider_accepted"
  | "delivered"
  | "failed"
  | "missed"
  | "cancelled"
  | "uncertain";

export interface EmailPreferences {
  dailyMorningEnabled: boolean;
  subjectRemindersEnabled: boolean;
  missedSessionAlerts: boolean;
}

export interface UserProfile {
  userId: string;
  name: string;
  email: string;
  emailVerified: boolean;
  timezone: string;
  morningReminderTime: string; // HH:mm in user's IANA timezone
  subjectRemindersEnabled: boolean;
  emailPreferences: EmailPreferences;
  theme: ThemePreference;
  createdAt: string;
  updatedAt: string;
}

export interface SessionTokenRecord {
  sessionId: string;
  createdAt: string;
  expiresAt: string;
  userAgentHash?: string;
}

export interface UserAuthRecord {
  userId: string;
  emailHash: string;
  passwordHash: string;
  dekWrapped: string; // User DEK encrypted with server KEK
  emailVerificationTokenHash?: string;
  emailVerificationExpiresAt?: string;
  passwordResetTokenHash?: string;
  passwordResetExpiresAt?: string;
  activeSessions: SessionTokenRecord[];
  failedLoginAttempts: number;
  lockedUntil?: string;
  deletedAt?: string;
  updatedAt: string;
}

export interface TopicItem {
  topicId: string;
  title: string;
  subtopics: string[];
  completed: boolean;
  completedAt?: string;
}

export interface StudySession {
  sessionId: string;
  planId: string;
  userId: string;
  date: string; // YYYY-MM-DD in user's timezone
  subject: string;
  chapter: string;
  topics: TopicItem[];
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  notes: string;
  status: SessionStatus;
  scheduleRevision: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface StudyPlan {
  planId: string;
  userId: string;
  title: string;
  sourceType: "pdf" | "xlsx" | "csv" | "manual";
  fileName?: string;
  subjects: string[];
  sessionCount: number;
  isActive: boolean;
  pausedAt?: string; // YYYY-MM-DD
  resumedFromDate?: string; // YYYY-MM-DD
  createdAt: string;
  updatedAt: string;
}

export interface ProgressSnapshot {
  date: string; // YYYY-MM-DD
  totalTopics: number;
  completedTopics: number;
  totalSessions: number;
  completedSessions: number;
  scheduledMinutes: number;
  completedMinutes: number;
  updatedAt: string;
}

export interface NotificationJob {
  jobId: string;
  userId: string;
  sessionId?: string;
  date: string; // YYYY-MM-DD local date
  notificationType: NotificationJobType;
  scheduledAtUtc: string;
  timezone: string;
  scheduleRevision: number;
  idempotencyKey: string;
  status: NotificationStatus;
  retryCount: number;
  nextRetryAtUtc?: string;
  providerMessageId?: string;
  lastError?: string;
  sentAtUtc?: string;
  deliveredAtUtc?: string;
  subjectLabel?: string;
  emailSubjectSnapshot?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkerLease {
  jobId: string;
  workerId: string;
  acquiredAtUtc: string;
  leaseExpiresAtUtc: string;
  attempt: number;
}

export interface WorkerCheckpoint {
  workerId: string;
  lastPollAtUtc: string;
  lastReconcileAtUtc: string;
  processedCount: number;
  failedCount: number;
  uncertainCount: number;
  status: "healthy" | "degraded";
  lastError?: string;
}

export interface DueJobIndexEntry {
  jobId: string;
  userId: string;
  scheduledAtUtc: string;
  status: NotificationStatus;
  notificationType: NotificationJobType;
}

export interface DueJobIndexBucket {
  dateBucket: string; // YYYY-MM-DD (UTC)
  updatedAt: string;
  jobs: DueJobIndexEntry[];
}

export interface EmailIndexEntry {
  emailHash: string;
  userId: string;
  createdAt: string;
}

export interface EmailLogRecord {
  logId: string;
  jobId: string;
  userId: string;
  notificationType: NotificationJobType | "verification" | "password_reset" | "test_email";
  subject: string;
  status: NotificationStatus;
  provider: string;
  providerMessageId?: string;
  error?: string;
  createdAt: string;
}

export interface AuditLogRecord {
  eventId: string;
  userId: string;
  action: string;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface SchemaMetadata {
  schemaVersion: number;
  appliedMigrations: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SystemConfiguration {
  schemaVersion: number;
  storageVerifiedPrivate: boolean;
  lastVerifiedAt: string;
  maxSessionsPerUser: number;
  maxUploadBytes: number;
  rateLimitNote: string;
}

export interface ParsedSessionDraft {
  tempId: string;
  date: string; // YYYY-MM-DD or raw if invalid
  subject: string;
  chapter: string;
  topics: string[];
  subtopics: string[];
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  notes: string;
  issues: string[];
}

export interface ExtractionResult {
  sourceType: "pdf" | "xlsx" | "csv";
  fileName: string;
  scannedPdfDetected: boolean;
  warnings: string[];
  drafts: ParsedSessionDraft[];
}
