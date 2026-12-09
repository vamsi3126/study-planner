# StudyGo — Intelligent Study Planner & Automated Email Reminder Platform

StudyGo is a full-stack study planning platform built with Next.js App Router, TypeScript, Tailwind CSS, FullCalendar, Recharts, Nodemailer/Resend, and an encrypted private GitHub repository storage engine.

## Repository Architecture

This platform uses a mandatory two-repository separation:

1. **`study-planner` (Public)** — This repository. Contains the full frontend, Next.js API routes, authentication, encryption layer, file parsers, notification worker, automated tests, Dockerfiles, and CI/CD workflows. Never stores real user information or credentials.
2. **`study-planner-storage` (Private)** — Dedicated private GitHub repository used as the live JSON database. All sensitive records are encrypted with AES-256-GCM before committing, email lookup indexes use keyed HMAC-SHA256 hashes, and concurrent writes are protected with SHA optimistic concurrency and non-forced Git reference updates.

## Features

- **Public Landing Page**: Product overview, interactive workspace preview, email reminder templates, FAQ, and auth entry points.
- **Authentication & Security**: Argon2id password hashing, HttpOnly HMAC-signed sessions backed by revocable server session records, email verification, password reset, CSRF origin checks, rate limiting, account lockout, and account enumeration protection.
- **Study Plan Upload (PDF, XLSX, CSV)**: Drag-and-drop parser with editable extraction preview, duplicate/overlap/missing-data detection, scanned PDF detection, and downloadable sample templates.
- **Interactive Calendar**: FullCalendar Month, Week, and Day views, subject filters, drag-and-drop rescheduling, and date-click syllabus popups with topic checkboxes and edit/delete controls.
- **Automated Email Reminders & Persistent Worker**: Continuously running background worker (`src/worker/index.ts`) that delivers daily morning digests (default 7:00 AM `Asia/Kolkata`) and exact start-time subject reminders even when browsers/devices are closed.
- **Progress Tracking & Notification History**: Dynamic statistics, weekly charts, subject breakdown, streak tracking, missed-session rescheduling, and delivery status auditing with safe manual retries for confirmed failed jobs.

## Quick Start (Local Development)

1. **Install dependencies**:
   ```bash
   npm install --legacy-peer-deps
   ```

2. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Fill in strong 32+ byte random secrets for `SESSION_SECRET`, `DATA_ENCRYPTION_KEY`, and `EMAIL_INDEX_SECRET`, plus your private `GITHUB_OWNER`, `GITHUB_STORAGE_REPO`, `GITHUB_TOKEN` (or GitHub App credentials), and SMTP/Resend settings.

3. **Initialize the private storage repository**:
   ```bash
   npm run init:storage
   ```

4. **Run the Next.js server and persistent notification worker**:
   ```bash
   npm run dev:all
   ```
   - Web app: `http://localhost:3000`
   - Worker health endpoint: `http://localhost:3001/health`

## Testing

- **Unit & integration tests** (uses an in-process HTTP GitHub REST API simulator and a real local TCP `smtp-server`):
  ```bash
  npm test
  ```
- **Typecheck & lint**:
  ```bash
  npm run typecheck
  npm run lint
  ```
- **End-to-end tests** (Playwright):
  ```bash
  npx playwright install chromium
  npm run test:e2e
  ```

## Documentation

- [Architecture & Storage Engine](docs/ARCHITECTURE.md)
- [Deployment, GitHub App & Email Setup](docs/DEPLOYMENT.md)
- [Privacy, Encryption & Data Retention](docs/PRIVACY_AND_RETENTION.md)
