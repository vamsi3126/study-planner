import { z } from "zod";

const EnvSchema = z.object({
  APP_URL: z.string().url().default("http://localhost:3000"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  SESSION_SECRET: z.string().min(32).default("dev-only-session-secret-replace-in-prod-32chars!!"),
  DATA_ENCRYPTION_KEY: z
    .string()
    .min(32)
    .default("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
  DATA_ENCRYPTION_PREVIOUS_KEYS: z.string().optional().default(""),
  EMAIL_INDEX_SECRET: z
    .string()
    .min(32)
    .default("fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"),

  GITHUB_OWNER: z.string().default(""),
  GITHUB_STORAGE_REPO: z.string().default("study-planner-storage"),
  GITHUB_STORAGE_BRANCH: z.string().default("main"),
  GITHUB_TOKEN: z.string().default(""),
  GITHUB_APP_ID: z.string().default(""),
  GITHUB_APP_PRIVATE_KEY: z.string().default(""),
  GITHUB_APP_INSTALLATION_ID: z.string().default(""),
  GITHUB_API_URL: z.string().url().default("https://api.github.com"),

  EMAIL_PROVIDER: z.enum(["smtp", "resend"]).default("smtp"),
  SMTP_HOST: z.string().default("localhost"),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  SMTP_SECURE: z
    .string()
    .optional()
    .default("false")
    .transform((v) => v === "true" || v === "1"),
  SMTP_USER: z.string().default(""),
  SMTP_PASS: z.string().default(""),
  SMTP_FROM: z.string().default("StudyGo Planner <noreply@studygo.local>"),
  RESEND_API_KEY: z.string().default(""),
  EMAIL_WEBHOOK_SECRET: z.string().default(""),

  DEFAULT_TIMEZONE: z.string().default("Asia/Kolkata"),
  DEFAULT_DAILY_REMINDER: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default("07:00"),
  REMINDER_GRACE_PERIOD_MINUTES: z.coerce.number().int().min(1).max(1440).default(45),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).default(15000),
  WORKER_LEASE_SECONDS: z.coerce.number().int().min(15).default(90),
  WORKER_RECONCILE_INTERVAL_MS: z.coerce.number().int().min(10000).default(300000),
  WORKER_HEALTH_PORT: z.coerce.number().int().positive().default(3001),
});

export type AppEnv = z.infer<typeof EnvSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(overrides?: Partial<Record<string, string | undefined>>): AppEnv {
  if (overrides) {
    return EnvSchema.parse({ ...process.env, ...overrides });
  }
  if (!cachedEnv) {
    cachedEnv = EnvSchema.parse(process.env);
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}

export function validateProductionSecrets(env: AppEnv): void {
  if (env.NODE_ENV !== "production") return;
  const insecureDefaults = [
    "dev-only-session-secret-replace-in-prod-32chars!!",
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
  ];
  if (
    insecureDefaults.includes(env.SESSION_SECRET) ||
    insecureDefaults.includes(env.DATA_ENCRYPTION_KEY) ||
    insecureDefaults.includes(env.EMAIL_INDEX_SECRET)
  ) {
    throw new Error("Refusing to start in production with default cryptographic secrets.");
  }
  if (!env.GITHUB_OWNER || !env.GITHUB_STORAGE_REPO) {
    throw new Error("GITHUB_OWNER and GITHUB_STORAGE_REPO must be configured in production.");
  }
  const hasToken = Boolean(env.GITHUB_TOKEN);
  const hasApp = Boolean(
    env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY && env.GITHUB_APP_INSTALLATION_ID
  );
  if (!hasToken && !hasApp) {
    throw new Error("GitHub storage credentials (GITHUB_TOKEN or GitHub App) are required.");
  }
}
