import fs from "fs";
import http from "http";
import path from "path";
import { spawn } from "child_process";
import { MockGitHubServer } from "../tests/helpers/mock-github-server";
import { MockSmtpServer } from "../tests/helpers/mock-smtp-server";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function main() {
  const githubMock = new MockGitHubServer();
  const smtpMock = new MockSmtpServer();

  const githubUrl = await githubMock.start();
  const smtpPort = await smtpMock.start();

  // Lightweight local email inbox viewer on http://127.0.0.1:1080
  const inboxServer = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    const items = [...smtpMock.messages].reverse();
    const cards =
      items.length === 0
        ? "<p>No emails captured yet. Register an account or send a test email from StudyGo.</p>"
        : items
            .map((m) => {
              const linkMatch = /https?:\/\/[^\s"<]+/g.exec(m.raw);
              const firstLink = linkMatch ? linkMatch[0] : "";
              return `<div style="border:1px solid #e4e4e7;border-radius:10px;padding:16px;margin-bottom:14px;background:#fff;">
                <div style="font-size:12px;color:#71717a;">${escapeHtml(m.receivedAt)} · To: <strong>${escapeHtml(m.to.join(", "))}</strong></div>
                <h3 style="margin:6px 0;font-size:16px;">${escapeHtml(m.subject)}</h3>
                ${firstLink ? `<p style="margin:6px 0;"><a href="${escapeHtml(firstLink)}" target="_blank" style="color:#4f46e5;">Open Link (${escapeHtml(firstLink)})</a></p>` : ""}
                <details style="margin-top:8px;"><summary style="cursor:pointer;font-size:12px;color:#52525b;">Raw MIME</summary><pre style="white-space:pre-wrap;font-size:12px;background:#f4f4f5;padding:10px;border-radius:6px;">${escapeHtml(m.raw)}</pre></details>
              </div>`;
            })
            .join("");

    res.end(`<!doctype html><html><head><title>StudyGo Local SMTP Inbox</title><meta http-equiv="refresh" content="5"></head><body style="font-family:system-ui,sans-serif;max-width:860px;margin:32px auto;padding:0 16px;background:#fafafa;color:#09090b;"><h1>StudyGo Local SMTP Inbox (127.0.0.1:${smtpPort})</h1><p style="color:#71717a;font-size:14px;">Auto-refreshes every 5 seconds. Captured ${items.length} email(s).</p>${cards}</body></html>`);
  });

  await new Promise<void>((resolve) => inboxServer.listen(1080, "127.0.0.1", resolve));

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: "3000",
    APP_URL: "http://localhost:3000",
    NODE_ENV: "development",
    SESSION_SECRET: "local-dev-session-secret-0123456789abcdef0123456789abcdef",
    DATA_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    EMAIL_INDEX_SECRET: "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
    GITHUB_OWNER: "local-dev",
    GITHUB_STORAGE_REPO: "study-planner-storage",
    GITHUB_STORAGE_BRANCH: "main",
    GITHUB_TOKEN: "local-dev-token",
    GITHUB_API_URL: githubUrl,
    EMAIL_PROVIDER: "smtp",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtpPort),
    SMTP_SECURE: "false",
    SMTP_FROM: "StudyGo Local <noreply@studygo.local>",
    DEFAULT_TIMEZONE: "Asia/Kolkata",
    DEFAULT_DAILY_REMINDER: "07:00",
    WORKER_HEALTH_PORT: "3001",
    WORKER_POLL_INTERVAL_MS: "10000",
  };

  const hasBuild = fs.existsSync(path.resolve(process.cwd(), ".next/BUILD_ID"));
  const nextBin = path.resolve(process.cwd(), "node_modules/next/dist/bin/next");
  const mode = hasBuild ? "start" : "dev";

  console.log(`[StudyGo] Mock GitHub Storage API: ${githubUrl}`);
  console.log(`[StudyGo] Local SMTP Server:       127.0.0.1:${smtpPort}`);
  console.log(`[StudyGo] Local Email Inbox UI:    http://localhost:1080`);
  console.log(`[StudyGo] Web Application (${mode}): http://localhost:3000`);
  console.log(`[StudyGo] Worker Health Endpoint:  http://localhost:3001/health`);

  const webProc = spawn(process.execPath, [nextBin, mode, "-p", "3000", "-H", "127.0.0.1"], {
    stdio: "inherit",
    env,
  });

  const workerProc = spawn(process.execPath, ["scripts/run-worker.mjs"], {
    stdio: "inherit",
    env,
  });

  const shutdown = async () => {
    webProc.kill();
    workerProc.kill();
    inboxServer.close();
    await smtpMock.stop();
    await githubMock.stop();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[StudyGo] Local runner failed:", err);
  process.exit(1);
});
