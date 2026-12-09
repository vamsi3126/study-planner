# Privacy, Encryption, and Data Retention Strategy

## Authenticated Encryption & User Isolation

- **Server Key Encryption Key (KEK)**: Configured via `DATA_ENCRYPTION_KEY` (with optional `DATA_ENCRYPTION_PREVIOUS_KEYS` for zero-downtime key rotation).
- **Per-User Data Encryption Key (DEK)**: Each registered user receives a randomly generated 256-bit AES key wrapped with the KEK and stored in `users/{userId}/auth.json`.
- **Cipher & AAD Binding**: All user records (`profile.json`, `preferences.json`, `study-plans/*`, `sessions/*`, `progress/*`, `notifications/*`) are encrypted using **AES-256-GCM** with Additional Authenticated Data (`${userId}:${filePath}`) to prevent tampering or cross-user record relocation.
- **No PII in Paths or Commits**: User directories use random UUIDs, email lookup indexes use keyed HMAC-SHA256 digests (`EMAIL_INDEX_SECRET`), and Git commit messages use generic operational labels.

## Git History & Account Deletion (Crypto-Shredding)

Because Git is an append-only content-addressed store, deleting a JSON file in a new commit removes it from the current `HEAD` tree but leaves encrypted blobs in prior commits.

StudyGo addresses this honestly and defensively:
1. We **do not** claim that deleting a JSON file erases Git commit history.
2. Upon account deletion (`DELETE /api/settings/account`), StudyGo:
   - Deletes `users/{userId}/auth.json` (which permanently destroys the user's wrapped DEK — **crypto-shredding**),
   - Removes `indexes/email-index/{hash}.json`,
   - Deletes all live user files and pending scheduler jobs in an atomic commit.
3. Without the user's DEK, historical AES-256-GCM blobs encrypted under that DEK remain computationally infeasible to decrypt even if someone later reads historical Git commits.
4. For complete compliance erasure of KEK-encrypted metadata (such as `auth.json` history or logs), administrators should periodically squash/prune repository history or rotate `DATA_ENCRYPTION_KEY` and re-encrypt active records.
