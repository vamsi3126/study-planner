import { DateTime } from "luxon";
import type { StudySession } from "@/types/domain";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatTime12h(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function formatMonthDay(isoDate: string, timezone: string): string {
  const dt = DateTime.fromISO(isoDate, { zone: timezone });
  if (!dt.isValid) return isoDate;
  return dt.toFormat("LLLL d");
}

function wrapEmailLayout(title: string, bodyHtml: string, ctaLabel?: string, ctaUrl?: string): string {
  const ctaBlock =
    ctaLabel && ctaUrl
      ? `<div style="margin-top:28px;">
          <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;font-size:14px;">${escapeHtml(ctaLabel)}</a>
        </div>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="padding:20px 28px;border-bottom:1px solid #e2e8f0;background:#0f172a;color:#ffffff;">
              <span style="font-weight:700;font-size:16px;letter-spacing:-0.02em;">StudyGo</span>
              <span style="font-size:12px;color:#94a3b8;margin-left:8px;">Intelligent Study Planner</span>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              ${bodyHtml}
              ${ctaBlock}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
              Automated reminder from StudyGo. Manage notification preferences or timezone in Settings.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function renderDailyMorningEmail(input: {
  userName: string;
  date: string;
  timezone: string;
  sessions: StudySession[];
  appUrl: string;
}): RenderedEmail {
  const monthDay = formatMonthDay(input.date, input.timezone);
  const subject = `Your study plan for today — ${monthDay}`;
  const sorted = [...input.sessions].sort((a, b) => a.startTime.localeCompare(b.startTime));

  const textBlocks = sorted.map((s) => {
    const topicNames = s.topics.map((t) => t.title).join(", ") || "General review";
    return `${formatTime12h(s.startTime)} – ${formatTime12h(s.endTime)}\n${s.subject}: ${topicNames}`;
  });

  const text = [
    `Good morning, ${input.userName}!`,
    "",
    "Here is your study schedule for today:",
    "",
    ...textBlocks.flatMap((block) => [block, ""]),
    "Stay focused and complete your targets for today!",
    `Open Study Planner: ${input.appUrl}/dashboard`,
  ].join("\n");

  const htmlRows = sorted
    .map((s) => {
      const topicNames = s.topics.map((t) => t.title).join(", ") || "General review";
      return `<div style="padding:14px 16px;margin-bottom:10px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;">
        <div style="font-size:12px;font-weight:600;color:#475569;">${escapeHtml(formatTime12h(s.startTime))} – ${escapeHtml(formatTime12h(s.endTime))}</div>
        <div style="font-size:15px;font-weight:600;color:#0f172a;margin-top:4px;">${escapeHtml(s.subject)}: ${escapeHtml(topicNames)}</div>
        ${s.chapter ? `<div style="font-size:13px;color:#64748b;margin-top:2px;">Chapter: ${escapeHtml(s.chapter)}</div>` : ""}
      </div>`;
    })
    .join("");

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#0f172a;">Good morning, ${escapeHtml(input.userName)}!</h1>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#334155;">Here is your study schedule for today (${escapeHtml(monthDay)}):</p>
    ${htmlRows}
    <p style="margin:18px 0 0;font-size:14px;line-height:1.5;color:#334155;">Stay focused and complete your targets for today!</p>
  `;

  return {
    subject,
    text,
    html: wrapEmailLayout(subject, bodyHtml, "Open Study Planner", `${input.appUrl}/dashboard`),
  };
}

export function renderSubjectReminderEmail(input: {
  userName: string;
  session: StudySession;
  appUrl: string;
}): RenderedEmail {
  const subject = `It's time to start ${input.session.subject}!`;
  const timeRange = `${formatTime12h(input.session.startTime)} – ${formatTime12h(input.session.endTime)}`;
  const topicTitles =
    input.session.topics.length > 0
      ? input.session.topics.map((t) => t.title)
      : ["Review session notes"];

  const text = [
    `Hello, ${input.userName}!`,
    "",
    `Your ${input.session.subject} study session is starting now.`,
    "",
    `Time: ${timeRange}`,
    "",
    "Topics to complete:",
    ...topicTitles.map((t) => `- ${t}`),
    "",
    "Open your study planner and start preparing.",
    `${input.appUrl}/calendar?date=${input.session.date}`,
  ].join("\n");

  const topicHtml = topicTitles
    .map((t) => `<li style="margin:4px 0;color:#1e293b;">${escapeHtml(t)}</li>`)
    .join("");

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#0f172a;">Hello, ${escapeHtml(input.userName)}!</h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#334155;">Your <strong>${escapeHtml(input.session.subject)}</strong> study session is starting now.</p>
    <div style="padding:14px 16px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;margin-bottom:16px;">
      <div style="font-size:13px;color:#475569;"><strong>Time:</strong> ${escapeHtml(timeRange)}</div>
      ${input.session.chapter ? `<div style="font-size:13px;color:#475569;margin-top:4px;"><strong>Chapter:</strong> ${escapeHtml(input.session.chapter)}</div>` : ""}
    </div>
    <p style="margin:0 0 8px;font-size:14px;font-weight:600;color:#0f172a;">Topics to complete:</p>
    <ul style="margin:0 0 18px;padding-left:20px;font-size:14px;line-height:1.5;">
      ${topicHtml}
    </ul>
    <p style="margin:0;font-size:14px;color:#334155;">Open your study planner and start preparing.</p>
  `;

  return {
    subject,
    text,
    html: wrapEmailLayout(
      subject,
      bodyHtml,
      "Open Study Planner",
      `${input.appUrl}/calendar?date=${input.session.date}`
    ),
  };
}

export function renderVerificationEmail(input: {
  userName: string;
  verifyUrl: string;
}): RenderedEmail {
  const subject = "Verify your email address for StudyGo";
  const text = [
    `Hello ${input.userName},`,
    "",
    "Verify your email address to activate automated study plan reminders:",
    input.verifyUrl,
    "",
    "This link expires in 24 hours.",
  ].join("\n");

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;">Verify your email address</h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#334155;">Hello ${escapeHtml(input.userName)}, please confirm your email address so StudyGo can deliver your morning schedules and session reminders.</p>
    <p style="margin:0;font-size:13px;color:#64748b;">This verification link expires in 24 hours.</p>
  `;

  return {
    subject,
    text,
    html: wrapEmailLayout(subject, bodyHtml, "Verify Email Address", input.verifyUrl),
  };
}

export function renderPasswordResetEmail(input: {
  userName: string;
  resetUrl: string;
}): RenderedEmail {
  const subject = "Reset your StudyGo password";
  const text = [
    `Hello ${input.userName},`,
    "",
    "We received a request to reset your StudyGo password. Open the link below to choose a new password:",
    input.resetUrl,
    "",
    "This link expires in 1 hour. If you did not request this, you can safely ignore this email.",
  ].join("\n");

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;">Reset your password</h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#334155;">Hello ${escapeHtml(input.userName)}, click below to set a new password for your StudyGo account.</p>
    <p style="margin:0;font-size:13px;color:#64748b;">This link expires in 1 hour. If you didn't request this, no action is needed.</p>
  `;

  return {
    subject,
    text,
    html: wrapEmailLayout(subject, bodyHtml, "Reset Password", input.resetUrl),
  };
}

export function renderTestEmail(input: {
  userName: string;
  timezone: string;
  appUrl: string;
}): RenderedEmail {
  const subject = "StudyGo — Test Email Delivery Confirmation";
  const text = [
    `Hello ${input.userName},`,
    "",
    "Your StudyGo email notification pipeline is configured and reachable.",
    `Configured timezone: ${input.timezone}`,
    "",
    `Open Study Planner: ${input.appUrl}/settings`,
  ].join("\n");

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;">Email delivery check succeeded</h1>
    <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#334155;">Hello ${escapeHtml(input.userName)}, your StudyGo account successfully received this test reminder email.</p>
    <p style="margin:0;font-size:13px;color:#475569;"><strong>Configured timezone:</strong> ${escapeHtml(input.timezone)}</p>
  `;

  return {
    subject,
    text,
    html: wrapEmailLayout(subject, bodyHtml, "Open Settings", `${input.appUrl}/settings`),
  };
}
