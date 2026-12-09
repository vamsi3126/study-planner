import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { MockGitHubServer } from "../tests/helpers/mock-github-server";
import { MockSmtpServer } from "../tests/helpers/mock-smtp-server";

async function main() {
  const githubMock = new MockGitHubServer();
  const smtpMock = new MockSmtpServer();

  const githubUrl = await githubMock.start();
  const smtpPort = await smtpMock.start();

  console.log(`[E2E] Mock GitHub API listening at ${githubUrl}`);
  console.log(`[E2E] Mock SMTP Server listening at 127.0.0.1:${smtpPort}`);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: "3100",
    APP_URL: "http://127.0.0.1:3100",
    NODE_ENV: "development",
    GITHUB_OWNER: "e2e-owner",
    GITHUB_STORAGE_REPO: "study-planner-storage",
    GITHUB_STORAGE_BRANCH: "main",
    GITHUB_TOKEN: "e2e-mock-token",
    GITHUB_API_URL: githubUrl,
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtpPort),
    SMTP_SECURE: "false",
    SMTP_FROM: "StudyGo E2E <noreply@studygo.local>",
  };

  const hasBuild = fs.existsSync(path.resolve(process.cwd(), ".next/BUILD_ID"));
  const nextBin = path.resolve(process.cwd(), "node_modules/next/dist/bin/next");
  const mode = hasBuild ? "start" : "dev";

  const nextProc = spawn(process.execPath, [nextBin, mode, "-p", "3100", "-H", "127.0.0.1"], {
    stdio: "inherit",
    env,
  });

  const cleanup = async () => {
    nextProc.kill();
    await smtpMock.stop();
    await githubMock.stop();
    process.exit(0);
  };

  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);
}

main().catch((err) => {
  console.error("[E2E] Failed to start test servers:", err);
  process.exit(1);
});
