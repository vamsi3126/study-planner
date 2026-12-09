# Deployment & Configuration Guide

## 1. Create the Two GitHub Repositories

1. **Public application repository (`study-planner`)**:
   Push this codebase to a public GitHub repository. Verify `.env` is ignored and zero credentials are committed.
2. **Private storage repository (`study-planner-storage`)**:
   Create a **Private** GitHub repository (never make it public).

## 2. GitHub Credentials Setup

### Option A: GitHub App (Recommended for Production)
1. Create a GitHub App in your account/organization settings.
2. Grant **Repository permissions**:
   - `Contents`: **Read and write**
   - `Metadata`: **Read-only**
3. Install the App **exclusively** on `study-planner-storage`.
4. Generate a private key (`.pem`) and set `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, and `GITHUB_APP_INSTALLATION_ID`.

### Option B: Fine-Grained Personal Access Token
1. Create a fine-grained PAT scoped **only** to `study-planner-storage`.
2. Grant **Contents: Read and write** and **Metadata: Read-only**.
3. Set `GITHUB_TOKEN`.

Initialize the private storage layout:
```bash
npm run init:storage
```

## 3. Email Provider Setup

### Gmail SMTP
- Enable 2FA on your Google account and generate an **App Password**.
- Configure:
  ```env
  EMAIL_PROVIDER=smtp
  SMTP_HOST=smtp.gmail.com
  SMTP_PORT=465
  SMTP_SECURE=true
  SMTP_USER=your-account@gmail.com
  SMTP_PASS=your-16-char-app-password
  SMTP_FROM="StudyGo Planner <your-account@gmail.com>"
  ```

### Outlook / Office 365 SMTP
- Configure `SMTP_HOST=smtp.office365.com`, `SMTP_PORT=587`, `SMTP_SECURE=false` (STARTTLS), with authorized credentials / OAuth.

### Resend (Recommended for Delivery Webhooks)
- Configure `EMAIL_PROVIDER=resend`, `RESEND_API_KEY=re_...`, and `EMAIL_WEBHOOK_SECRET=...`.
- Point Resend delivery webhooks to `https://your-domain.com/api/webhooks/email`.

## 4. Continuously Running Infrastructure

Both the Next.js web server (`npm run start`) and the persistent background worker (`npm run worker`) must run on continuously active infrastructure (Docker Compose on a VPS, Fly.io, Railway, Render background worker, or ECS). **Do not deploy the notification worker to serverless or sleeping free-tier instances**, as reminders require continuous polling.

```bash
docker compose up -d --build
```

Monitor health:
- Web + GitHub storage check: `GET /api/health`
- Worker health check: `GET http://worker-host:3001/health`
