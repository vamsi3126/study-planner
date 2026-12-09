import { Octokit } from "octokit";
import { getEnv } from "../src/lib/env";
import { StudyGoRepository } from "../src/lib/storage/repository";

try {
  process.loadEnvFile?.();
} catch {
  // .env optional if variables are already exported
}

/**
 * Initializes the private `study-planner-storage` GitHub repository with the required
 * directory structure and metadata files.
 *
 * Usage:
 *   Ensure .env has GITHUB_OWNER, GITHUB_STORAGE_REPO, GITHUB_TOKEN (or App creds),
 *   then run: npm run init:storage
 */
async function main() {
  const env = getEnv();
  if (!env.GITHUB_OWNER || !env.GITHUB_STORAGE_REPO) {
    throw new Error("GITHUB_OWNER and GITHUB_STORAGE_REPO must be set in environment.");
  }
  if (!env.GITHUB_TOKEN) {
    throw new Error("GITHUB_TOKEN is required to initialize the storage repository.");
  }

  const octokit = new Octokit({
    auth: env.GITHUB_TOKEN,
    baseUrl: env.GITHUB_API_URL,
  });

  // Verify or create private repository
  try {
    const existing = await octokit.rest.repos.get({
      owner: env.GITHUB_OWNER,
      repo: env.GITHUB_STORAGE_REPO,
    });
    if (!existing.data.private) {
      throw new Error(
        `Refusing initialization: ${env.GITHUB_OWNER}/${env.GITHUB_STORAGE_REPO} is PUBLIC. Make it private first.`
      );
    }
    console.log(`Verified private repository ${env.GITHUB_OWNER}/${env.GITHUB_STORAGE_REPO}.`);
  } catch (err: unknown) {
    const status =
      typeof err === "object" && err !== null && "status" in err
        ? Number((err as { status: unknown }).status)
        : 0;
    if (status !== 404) throw err;
    console.log(`Creating private repository ${env.GITHUB_OWNER}/${env.GITHUB_STORAGE_REPO}...`);
    await octokit.rest.repos.createForAuthenticatedUser({
      name: env.GITHUB_STORAGE_REPO,
      private: true,
      auto_init: true,
      description: "Encrypted private JSON storage repository for StudyGo Study Planner",
    });
  }

  const repo = new StudyGoRepository(env);
  const schema = await repo.ensureInitialized();

  // Seed directory placeholders (.gitkeep) so the full repository layout is visible immediately
  const keepPaths = [
    "indexes/email-index/.gitkeep",
    "indexes/notification-index/.gitkeep",
    "users/.gitkeep",
    "scheduler/jobs/.gitkeep",
    "scheduler/leases/.gitkeep",
    "scheduler/checkpoints/.gitkeep",
    "email-logs/.gitkeep",
    "audit-logs/.gitkeep",
  ];

  for (const path of keepPaths) {
    const existing = await repo.client.getFile(path);
    if (!existing) {
      await repo.client.writeFile(path, "", {
        createOnly: true,
        message: "chore(storage): initialize directory layout",
      });
    }
  }

  console.log("Private storage repository initialized successfully:", schema);
}

main().catch((err) => {
  console.error("Initialization failed:", err);
  process.exit(1);
});
