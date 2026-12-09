import { SMTPServer } from "smtp-server";

export interface CapturedSmtpEmail {
  from: string;
  to: string[];
  raw: string;
  subject: string;
  receivedAt: string;
}

export class MockSmtpServer {
  private server: SMTPServer | null = null;
  public port = 0;
  public messages: CapturedSmtpEmail[] = [];
  public nextErrorResponse: { code: number; message: string } | null = null;

  public async start(): Promise<number> {
    if (this.server) return this.port;

    this.server = new SMTPServer({
      authOptional: true,
      disabledCommands: ["STARTTLS"],
      onData: (stream, session, callback) => {
        const chunks: Buffer[] = [];
        stream.on("data", (chunk) => chunks.push(chunk));
        stream.on("end", () => {
          if (this.nextErrorResponse) {
            const err = new Error(this.nextErrorResponse.message) as Error & {
              responseCode?: number;
            };
            err.responseCode = this.nextErrorResponse.code;
            this.nextErrorResponse = null;
            callback(err);
            return;
          }

          const raw = Buffer.concat(chunks).toString("utf8");
          // Unfold RFC 5322 header lines and extract Subject
          const unfolded = raw.replace(/\r?\n[ \t]+/g, " ");
          const subjectMatch = /^Subject:\s*(.+)$/im.exec(unfolded);
          let subject = subjectMatch ? subjectMatch[1].trim() : "";
          // Decode RFC 2047 UTF-8 Q-encoded words if Nodemailer encoded em-dash
          subject = subject
            .replace(/\?=\s+=\?UTF-8\?Q\?/gi, "")
            .replace(/=\?UTF-8\?Q\?([^?]+)\?=/gi, (_, encoded: string) => {
              const bytes: number[] = [];
              const s = encoded.replace(/_/g, " ");
              for (let i = 0; i < s.length; i += 1) {
                if (s[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) {
                  bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
                  i += 2;
                } else {
                  bytes.push(s.charCodeAt(i));
                }
              }
              return Buffer.from(bytes).toString("utf8");
            });

          this.messages.push({
            from: session.envelope.mailFrom ? session.envelope.mailFrom.address : "",
            to: session.envelope.rcptTo.map((r) => r.address),
            raw,
            subject,
            receivedAt: new Date().toISOString(),
          });
          callback();
        });
      },
    });

    await new Promise<void>((resolve) => {
      this.server!.listen(0, "127.0.0.1", () => {
        const addr = this.server!.server.address();
        if (addr && typeof addr === "object") {
          this.port = addr.port;
        }
        resolve();
      });
    });

    return this.port;
  }

  public clear(): void {
    this.messages = [];
  }

  public async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => {
      this.server!.close(() => resolve());
    });
    this.server = null;
    this.port = 0;
  }
}
