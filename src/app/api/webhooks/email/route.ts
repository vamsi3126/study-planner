import crypto from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getEnv } from "@/lib/env";
import { handleApiError } from "@/lib/api/http";
import { getRepository } from "@/lib/storage/repository";

const WebhookPayloadSchema = z.object({
  jobId: z.string().uuid().optional(),
  providerMessageId: z.string().optional(),
  event: z.enum(["delivered", "bounced", "failed"]),
  reason: z.string().optional(),
  occurredAt: z.string().optional(),
});

function verifyWebhookSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!secret || !signature) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(signature.replace(/^sha256=/, ""), "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  try {
    const env = getEnv();
    if (!env.EMAIL_WEBHOOK_SECRET) {
      return NextResponse.json(
        { error: "Webhook secret is not configured" },
        { status: 503 }
      );
    }

    const rawBody = await req.text();
    const sig = req.headers.get("x-studygo-signature") ?? req.headers.get("svix-signature");
    if (!verifyWebhookSignature(rawBody, sig, env.EMAIL_WEBHOOK_SECRET)) {
      return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
    }

    const payload = WebhookPayloadSchema.parse(JSON.parse(rawBody));
    const repo = getRepository();

    let targetJobId = payload.jobId;
    if (!targetJobId && payload.providerMessageId) {
      const ids = await repo.listAllSchedulerJobIds();
      for (const id of ids) {
        const loaded = await repo.getSchedulerJob(id);
        if (loaded?.job.providerMessageId === payload.providerMessageId) {
          targetJobId = id;
          break;
        }
      }
    }

    if (!targetJobId) {
      return NextResponse.json({ error: "Matching notification job not found" }, { status: 404 });
    }

    const updated = await repo.updateSchedulerJob(targetJobId, (curr) => {
      if (payload.event === "delivered") {
        return {
          ...curr,
          status: "delivered",
          deliveredAtUtc: payload.occurredAt ?? new Date().toISOString(),
          lastError: undefined,
        };
      }
      return {
        ...curr,
        status: "failed",
        lastError: payload.reason ?? `Provider webhook reported: ${payload.event}`,
      };
    });

    return NextResponse.json({ ok: true, status: updated.status });
  } catch (err) {
    return handleApiError(err);
  }
}
