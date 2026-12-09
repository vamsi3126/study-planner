# Architecture Overview

## High-Level System Diagram

```text
Browser / Client (Next.js App Router + React Query + FullCalendar + Recharts)
        │  HTTPS + HttpOnly Signed Session Cookie + CSRF Origin Check
        ▼
Next.js Server APIs (/api/auth/*, /api/upload, /api/sessions, /api/notifications, /api/settings)
        │
        ├──► Encryption Layer (AES-256-GCM + Per-User DEK + Keyed HMAC-SHA256 Indexes)
        │
        ▼
GitHubStorageClient (Octokit REST API + ETag Cache + SHA OCC + Git Data API Batch Commits)
        │  HTTPS (Fine-grained PAT or GitHub App Installation Token)
        ▼
Private GitHub Repository (study-planner-storage)
        ▲
        │  Durable Leases + Due-Job Index + Reconciliation
Persistent Notification Worker (src/worker/index.ts)
        │
        ▼
Email Provider (Nodemailer SMTP / Resend API + Delivery Webhooks)
```

## Private Storage Repository Layout

```text
study-planner-storage/
├── metadata/schema.json
├── system/configuration.json
├── indexes/
│   ├── email-index/{hmacSha256}.json
│   └── notification-index/{YYYY-MM-DD}.json
├── users/{user-uuid}/
│   ├── auth.json               (KEK-encrypted: Argon2id hash, wrapped DEK, token hashes, active sessions)
│   ├── profile.json            (DEK-encrypted)
│   ├── preferences.json        (DEK-encrypted)
│   ├── study-plans/{planId}.json
│   ├── sessions/{sessionId}.json
│   ├── progress/{date}.json
│   └── notifications/{jobId}.json
├── scheduler/
│   ├── jobs/{jobId}.json       (KEK-encrypted)
│   ├── leases/{jobId}.json     (Expiring worker leases)
│   └── checkpoints/worker.json
├── email-logs/{YYYY-MM-DD}/{logId}.json
└── audit-logs/{YYYY-MM-DD}/{eventId}.json
```

## Concurrency & Reliability Guarantees

- **Private Repository Enforcement**: `verifyPrivateRepository()` verifies `private === true` via `GET /repos/{owner}/{repo}` before accepting user writes.
- **Exclusive Email Index Reservation**: Registration reserves `indexes/email-index/{hmac}.json` without a `sha` parameter, causing GitHub to reject concurrent duplicate registrations with HTTP 422 (`StorageConflictError`).
- **Atomic Batch Commits**: Related multi-file mutations use the Git Data API (`createBlob` → `createTree` → `createCommit` → `updateRef` with `force: false`).
- **Expiring Worker Leases**: Workers acquire `scheduler/leases/{jobId}.json` via SHA optimistic concurrency before sending.
- **Uncertain SMTP Outcomes**: Socket drops or timeouts after SMTP `DATA` transition jobs to `uncertain` instead of blindly retrying, preventing duplicate emails.
- **Known Scalability Limits**: GitHub REST API enforces primary (~5,000 req/hr per installation/user) and secondary rate limits, and large sequential commit histories grow repository size over time. This storage engine is designed for personal or small-cohort workloads (recommended under 2,000 sessions per user and tens of active users per storage repo).
