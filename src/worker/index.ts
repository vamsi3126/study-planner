import http from "http";
import { getEnv, validateProductionSecrets } from "@/lib/env";
import { createEmailProvider } from "@/lib/email/provider";
import { getRepository } from "@/lib/storage/repository";
import { runWorkerCycle } from "@/lib/notifications/worker-engine";

async function main() {
  try {
    process.loadEnvFile?.();
  } catch {
    // .env is optional when environment variables are provided by the host/container
  }
  const env = getEnv();
  validateProductionSecrets(env);

  const workerId = `worker-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  const repo = getRepository();
  const emailProvider = createEmailProvider(env);

  let lastCycleAt = 0;
  let lastError: string | null = null;
  let running = true;

  // Health check HTTP server for continuous hosting monitors
  const healthServer = http.createServer((req, res) => {
    if (req.url === "/health") {
      const ok = !lastError || Date.now() - lastCycleAt < env.WORKER_POLL_INTERVAL_MS * 3;
      res.writeHead(ok ? 200 : 503, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: ok ? "ok" : "degraded",
          workerId,
          lastCycleAt: lastCycleAt ? new Date(lastCycleAt).toISOString() : null,
          lastError,
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  healthServer.listen(env.WORKER_HEALTH_PORT, () => {
    console.log(
      JSON.stringify({
        level: "info",
        msg: "Notification worker started",
        workerId,
        healthPort: env.WORKER_HEALTH_PORT,
        pollIntervalMs: env.WORKER_POLL_INTERVAL_MS,
      })
    );
  });

  let lastReconcileAt = 0;

  const loop = async () => {
    while (running) {
      const now = Date.now();
      const shouldReconcile = now - lastReconcileAt >= env.WORKER_RECONCILE_INTERVAL_MS;
      try {
        const stats = await runWorkerCycle(repo, emailProvider, {
          workerId,
          env,
          nowMs: now,
          reconcile: shouldReconcile,
        });
        lastCycleAt = Date.now();
        if (shouldReconcile) lastReconcileAt = lastCycleAt;
        lastError = null;
        if (stats.claimed > 0) {
          console.log(JSON.stringify({ level: "info", msg: "Worker cycle processed jobs", stats }));
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        console.error(JSON.stringify({ level: "error", msg: "Worker cycle error", error: lastError }));
      }

      await new Promise((resolve) => setTimeout(resolve, env.WORKER_POLL_INTERVAL_MS));
    }
  };

  const shutdown = () => {
    running = false;
    healthServer.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await loop();
}

main().catch((err) => {
  console.error("Fatal worker startup error:", err);
  process.exit(1);
});
