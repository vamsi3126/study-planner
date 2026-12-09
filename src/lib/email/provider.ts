import nodemailer from "nodemailer";
import { getEnv, type AppEnv } from "@/lib/env";

export interface SendEmailRequest {
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey?: string;
}

export type SendEmailOutcome =
  | {
      status: "provider_accepted";
      provider: string;
      messageId: string;
    }
  | {
      status: "uncertain";
      provider: string;
      error: string;
    }
  | {
      status: "failed";
      provider: string;
      error: string;
      retryable: boolean;
    };

export interface EmailProvider {
  send(request: SendEmailRequest): Promise<SendEmailOutcome>;
}

function classifySmtpError(err: unknown): { retryable: boolean; uncertain: boolean; message: string } {
  const message = err instanceof Error ? err.message : String(err);
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code ?? "")
      : "";
  const responseCode =
    typeof err === "object" && err !== null && "responseCode" in err
      ? Number((err as { responseCode?: unknown }).responseCode ?? 0)
      : 0;
  const command =
    typeof err === "object" && err !== null && "command" in err
      ? String((err as { command?: unknown }).command ?? "")
      : "";

  // If socket drops or times out after DATA transmission, outcome is uncertain — do NOT blindly retry!
  if (
    command.toUpperCase() === "DATA" &&
    (code === "ETIMEDOUT" || code === "ECONNRESET" || code === "ESOCKET")
  ) {
    return { retryable: false, uncertain: true, message };
  }

  // Permanent auth or invalid recipient errors (5xx)
  if (responseCode >= 500 && responseCode < 600) {
    return { retryable: false, uncertain: false, message };
  }
  if (code === "EAUTH") {
    return { retryable: false, uncertain: false, message };
  }

  // Transient 4xx SMTP or pre-DATA connection errors
  return { retryable: true, uncertain: false, message };
}

export class NodemailerSmtpProvider implements EmailProvider {
  private readonly env: AppEnv;

  constructor(env?: AppEnv) {
    this.env = env ?? getEnv();
  }

  public async send(request: SendEmailRequest): Promise<SendEmailOutcome> {
    const transporter = nodemailer.createTransport({
      host: this.env.SMTP_HOST,
      port: this.env.SMTP_PORT,
      secure: this.env.SMTP_SECURE,
      ...(this.env.SMTP_USER && this.env.SMTP_PASS
        ? {
            auth: {
              user: this.env.SMTP_USER,
              pass: this.env.SMTP_PASS,
            },
          }
        : {}),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });

    try {
      const info = await transporter.sendMail({
        from: this.env.SMTP_FROM,
        to: request.to,
        subject: request.subject,
        text: request.text,
        html: request.html,
        headers: request.idempotencyKey
          ? { "X-StudyGo-Idempotency-Key": request.idempotencyKey }
          : undefined,
      });

      return {
        status: "provider_accepted",
        provider: "smtp",
        messageId: info.messageId || `smtp-${Date.now()}`,
      };
    } catch (err) {
      const classified = classifySmtpError(err);
      if (classified.uncertain) {
        return {
          status: "uncertain",
          provider: "smtp",
          error: classified.message,
        };
      }
      return {
        status: "failed",
        provider: "smtp",
        error: classified.message,
        retryable: classified.retryable,
      };
    } finally {
      transporter.close();
    }
  }
}

export class ResendEmailProvider implements EmailProvider {
  private readonly env: AppEnv;

  constructor(env?: AppEnv) {
    this.env = env ?? getEnv();
  }

  public async send(request: SendEmailRequest): Promise<SendEmailOutcome> {
    if (!this.env.RESEND_API_KEY) {
      return {
        status: "failed",
        provider: "resend",
        error: "RESEND_API_KEY is not configured",
        retryable: false,
      };
    }

    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
          ...(request.idempotencyKey ? { "Idempotency-Key": request.idempotencyKey } : {}),
        },
        body: JSON.stringify({
          from: this.env.SMTP_FROM,
          to: [request.to],
          subject: request.subject,
          html: request.html,
          text: request.text,
        }),
      });

      if (response.ok) {
        const json = (await response.json()) as { id?: string };
        return {
          status: "provider_accepted",
          provider: "resend",
          messageId: json.id ?? `resend-${Date.now()}`,
        };
      }

      const errorText = await response.text();
      const retryable = response.status === 429 || response.status >= 500;
      return {
        status: "failed",
        provider: "resend",
        error: `Resend HTTP ${response.status}: ${errorText}`,
        retryable,
      };
    } catch (err) {
      return {
        status: "uncertain",
        provider: "resend",
        error: err instanceof Error ? err.message : "Network error during Resend request",
      };
    }
  }
}

export function createEmailProvider(env?: AppEnv): EmailProvider {
  const resolved = env ?? getEnv();
  if (resolved.EMAIL_PROVIDER === "resend") {
    return new ResendEmailProvider(resolved);
  }
  return new NodemailerSmtpProvider(resolved);
}
