import { App, Octokit, RequestError } from "octokit";
import { getEnv, type AppEnv } from "@/lib/env";
import {
  StorageConflictError,
  StorageNotFoundError,
  StorageRateLimitError,
  StorageSecurityError,
} from "./errors";

export interface StorageFileResult {
  path: string;
  sha: string;
  content: string;
}

export interface StorageDirectoryEntry {
  name: string;
  path: string;
  sha: string;
  type: "file" | "dir";
}

export interface BatchFileChange {
  path: string;
  /** String content to create/update; null to delete */
  content: string | null;
}

interface CacheEntry {
  etag?: string;
  sha: string;
  content: string;
  fetchedAt: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRequestError(err: unknown): err is RequestError {
  return (
    err instanceof RequestError ||
    (typeof err === "object" &&
      err !== null &&
      "status" in err &&
      typeof (err as { status: unknown }).status === "number")
  );
}

export class GitHubStorageClient {
  private readonly owner: string;
  private readonly repo: string;
  private readonly branch: string;
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly appId: string;
  private readonly appPrivateKey: string;
  private readonly appInstallationId: string;

  private octokitPromise: Promise<Octokit> | null = null;
  private installationTokenExpiresAt = 0;
  private privateRepoVerifiedAt = 0;
  private readonly fileCache = new Map<string, CacheEntry>();
  private rateLimitRemaining = 5000;
  private rateLimitResetMs = 0;

  constructor(env?: AppEnv) {
    const resolved = env ?? getEnv();
    this.owner = resolved.GITHUB_OWNER;
    this.repo = resolved.GITHUB_STORAGE_REPO;
    this.branch = resolved.GITHUB_STORAGE_BRANCH;
    this.baseUrl = resolved.GITHUB_API_URL.replace(/\/$/, "");
    this.token = resolved.GITHUB_TOKEN;
    this.appId = resolved.GITHUB_APP_ID;
    this.appPrivateKey = resolved.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, "\n");
    this.appInstallationId = resolved.GITHUB_APP_INSTALLATION_ID;
  }

  private async getOctokit(): Promise<Octokit> {
    if (this.appId && this.appPrivateKey && this.appInstallationId) {
      const now = Date.now();
      if (!this.octokitPromise || now >= this.installationTokenExpiresAt - 60_000) {
        this.installationTokenExpiresAt = now + 50 * 60_000;
        const app = new App({
          appId: this.appId,
          privateKey: this.appPrivateKey,
          Octokit: Octokit.defaults({
            baseUrl: this.baseUrl,
            retry: { enabled: false },
            throttle: { enabled: false },
          }),
        });
        this.octokitPromise = app.getInstallationOctokit(Number(this.appInstallationId));
      }
      return this.octokitPromise;
    }

    if (!this.token) {
      throw new StorageSecurityError(
        "GitHub storage credentials are missing. Configure GITHUB_TOKEN or GitHub App credentials."
      );
    }

    if (!this.octokitPromise) {
      this.octokitPromise = Promise.resolve(
        new Octokit({
          auth: this.token,
          baseUrl: this.baseUrl,
          retry: { enabled: false },
          throttle: { enabled: false },
        })
      );
    }
    return this.octokitPromise;
  }

  public getRateLimitStatus(): { remaining: number; resetAtIso: string | null } {
    return {
      remaining: this.rateLimitRemaining,
      resetAtIso: this.rateLimitResetMs ? new Date(this.rateLimitResetMs).toISOString() : null,
    };
  }

  public invalidateCache(path?: string): void {
    if (path) {
      this.fileCache.delete(path);
    } else {
      this.fileCache.clear();
    }
  }

  private updateRateLimits(headers?: Record<string, string | number | undefined>): void {
    if (!headers) return;
    const rem = headers["x-ratelimit-remaining"];
    const reset = headers["x-ratelimit-reset"];
    if (rem !== undefined) {
      const parsed = Number(rem);
      if (!Number.isNaN(parsed)) this.rateLimitRemaining = parsed;
    }
    if (reset !== undefined) {
      const parsed = Number(reset);
      if (!Number.isNaN(parsed)) this.rateLimitResetMs = parsed * 1000;
    }
  }

  private async withRetry<T>(fn: () => Promise<T>, maxAttempts = 4): Promise<T> {
    let attempt = 0;
    while (true) {
      attempt += 1;
      try {
        if (this.rateLimitRemaining <= 2 && this.rateLimitResetMs > Date.now()) {
          const waitMs = Math.min(this.rateLimitResetMs - Date.now() + 250, 10_000);
          if (waitMs > 0) await sleep(waitMs);
        }
        return await fn();
      } catch (err) {
        if (!isRequestError(err)) throw err;
        const status = err.status;
        const headers = err.response?.headers as Record<string, string | number | undefined> | undefined;
        this.updateRateLimits(headers);

        if (status === 401) {
          throw new StorageSecurityError("GitHub storage authentication failed (401).", 401);
        }

        const retryAfterRaw = headers?.["retry-after"];
        const isRateLimit =
          status === 429 ||
          (status === 403 &&
            (this.rateLimitRemaining === 0 ||
              retryAfterRaw !== undefined ||
              String(err.message).toLowerCase().includes("rate limit")));

        const isTransientServer = status >= 500 && status < 600;

        if ((isRateLimit || isTransientServer) && attempt < maxAttempts) {
          const retryAfterMs = retryAfterRaw ? Number(retryAfterRaw) * 1000 : 0;
          const backoffMs = Math.max(retryAfterMs, Math.min(250 * 2 ** (attempt - 1), 8000));
          const jitter = Math.floor(Math.random() * 150);
          await sleep(backoffMs + jitter);
          continue;
        }

        if (isRateLimit) {
          throw new StorageRateLimitError(
            "GitHub API rate limit exhausted after retries.",
            this.rateLimitResetMs || Date.now() + 60_000
          );
        }

        throw err;
      }
    }
  }

  /**
   * Verifies that the configured GitHub storage repository exists, is accessible,
   * and has `private: true`. Fails securely if public or inaccessible.
   */
  public async verifyPrivateRepository(force = false): Promise<{
    owner: string;
    repo: string;
    private: true;
    defaultBranch: string;
  }> {
    if (!this.owner || !this.repo) {
      throw new StorageSecurityError("GITHUB_OWNER and GITHUB_STORAGE_REPO must be configured.");
    }

    const now = Date.now();
    if (!force && now - this.privateRepoVerifiedAt < 30_000) {
      return {
        owner: this.owner,
        repo: this.repo,
        private: true,
        defaultBranch: this.branch,
      };
    }

    const octokit = await this.getOctokit();
    try {
      const response = await this.withRetry(() =>
        octokit.rest.repos.get({
          owner: this.owner,
          repo: this.repo,
        })
      );
      this.updateRateLimits(response.headers);

      if (response.data.private !== true) {
        this.privateRepoVerifiedAt = 0;
        throw new StorageSecurityError(
          `Refusing storage operation: repository ${this.owner}/${this.repo} is NOT private.`,
          403
        );
      }

      this.privateRepoVerifiedAt = now;
      return {
        owner: this.owner,
        repo: this.repo,
        private: true,
        defaultBranch: response.data.default_branch || this.branch,
      };
    } catch (err) {
      this.privateRepoVerifiedAt = 0;
      if (err instanceof StorageSecurityError) throw err;
      if (isRequestError(err)) {
        throw new StorageSecurityError(
          `Cannot verify private storage repository ${this.owner}/${this.repo} (HTTP ${err.status}).`,
          err.status
        );
      }
      throw err;
    }
  }

  public async getFile(path: string, bypassCache = false): Promise<StorageFileResult | null> {
    await this.verifyPrivateRepository();
    const octokit = await this.getOctokit();
    const cached = !bypassCache ? this.fileCache.get(path) : undefined;

    try {
      const response = await this.withRetry(() =>
        octokit.rest.repos.getContent({
          owner: this.owner,
          repo: this.repo,
          path,
          ref: this.branch,
          headers: cached?.etag ? { "if-none-match": cached.etag } : undefined,
        })
      );
      this.updateRateLimits(response.headers);

      const data = response.data;
      if (Array.isArray(data) || data.type !== "file" || !("content" in data)) {
        return null;
      }

      const decoded = Buffer.from(data.content, "base64").toString("utf8");
      const etag = response.headers.etag;
      this.fileCache.set(path, {
        etag: typeof etag === "string" ? etag : undefined,
        sha: data.sha,
        content: decoded,
        fetchedAt: Date.now(),
      });

      return {
        path,
        sha: data.sha,
        content: decoded,
      };
    } catch (err) {
      if (isRequestError(err)) {
        if (err.status === 304 && cached) {
          return {
            path,
            sha: cached.sha,
            content: cached.content,
          };
        }
        if (err.status === 404) {
          this.fileCache.delete(path);
          return null;
        }
      }
      throw err;
    }
  }

  public async listDirectory(path: string): Promise<StorageDirectoryEntry[]> {
    await this.verifyPrivateRepository();
    const octokit = await this.getOctokit();
    try {
      const response = await this.withRetry(() =>
        octokit.rest.repos.getContent({
          owner: this.owner,
          repo: this.repo,
          path,
          ref: this.branch,
        })
      );
      this.updateRateLimits(response.headers);
      if (!Array.isArray(response.data)) {
        return [];
      }
      return response.data.map((item) => ({
        name: item.name,
        path: item.path,
        sha: item.sha,
        type: item.type === "dir" ? "dir" : "file",
      }));
    } catch (err) {
      if (isRequestError(err) && err.status === 404) {
        return [];
      }
      throw err;
    }
  }

  public async writeFile(
    path: string,
    content: string,
    options?: {
      sha?: string;
      createOnly?: boolean;
      message?: string;
    }
  ): Promise<{ sha: string; commitSha?: string }> {
    await this.verifyPrivateRepository();
    const octokit = await this.getOctokit();

    if (options?.createOnly && options.sha) {
      throw new StorageConflictError("Cannot specify sha when createOnly is true");
    }

    const message = options?.message ?? "chore(storage): persist encrypted record";
    const encoded = Buffer.from(content, "utf8").toString("base64");

    try {
      const response = await this.withRetry(() =>
        octokit.rest.repos.createOrUpdateFileContents({
          owner: this.owner,
          repo: this.repo,
          path,
          branch: this.branch,
          message,
          content: encoded,
          ...(options?.sha ? { sha: options.sha } : {}),
        })
      );
      this.updateRateLimits(response.headers);

      const newSha = response.data.content?.sha;
      if (!newSha) {
        throw new Error(`GitHub did not confirm file SHA for ${path}`);
      }

      this.fileCache.set(path, {
        sha: newSha,
        content,
        fetchedAt: Date.now(),
      });

      return {
        sha: newSha,
        commitSha: response.data.commit?.sha,
      };
    } catch (err) {
      this.fileCache.delete(path);
      if (isRequestError(err) && (err.status === 409 || err.status === 422)) {
        throw new StorageConflictError(
          `Write conflict on ${path} (HTTP ${err.status}): record changed concurrently or already exists.`
        );
      }
      throw err;
    }
  }

  public async deleteFile(
    path: string,
    sha: string,
    message = "chore(storage): remove record"
  ): Promise<void> {
    await this.verifyPrivateRepository();
    const octokit = await this.getOctokit();
    try {
      const response = await this.withRetry(() =>
        octokit.rest.repos.deleteFile({
          owner: this.owner,
          repo: this.repo,
          path,
          branch: this.branch,
          message,
          sha,
        })
      );
      this.updateRateLimits(response.headers);
      this.fileCache.delete(path);
    } catch (err) {
      this.fileCache.delete(path);
      if (isRequestError(err)) {
        if (err.status === 404) throw new StorageNotFoundError(path);
        if (err.status === 409 || err.status === 422) {
          throw new StorageConflictError(`Delete conflict on ${path}`);
        }
      }
      throw err;
    }
  }

  /**
   * Executes an atomic multi-file commit on the configured branch using the Git Data API
   * and non-forced reference update (`force: false`).
   */
  public async commitBatch(
    changes: BatchFileChange[],
    message = "chore(storage): atomic batch commit"
  ): Promise<{ commitSha: string }> {
    if (changes.length === 0) {
      throw new Error("commitBatch requires at least one change");
    }
    await this.verifyPrivateRepository();
    const octokit = await this.getOctokit();

    const treeItems: Array<{
      path: string;
      mode: "100644";
      type: "blob";
      sha: string | null;
    }> = [];

    for (const change of changes) {
      if (change.content === null) {
        treeItems.push({
          path: change.path,
          mode: "100644",
          type: "blob",
          sha: null,
        });
      } else {
        const textContent = change.content;
        const blobRes = await this.withRetry(() =>
          octokit.rest.git.createBlob({
            owner: this.owner,
            repo: this.repo,
            content: Buffer.from(textContent, "utf8").toString("base64"),
            encoding: "base64",
          })
        );
        treeItems.push({
          path: change.path,
          mode: "100644",
          type: "blob",
          sha: blobRes.data.sha,
        });
      }
    }

    const refName = `heads/${this.branch}`;
    const maxAttempts = 5;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let baseCommitSha: string;
      try {
        const refRes = await this.withRetry(() =>
          octokit.rest.git.getRef({
            owner: this.owner,
            repo: this.repo,
            ref: refName,
          })
        );
        this.updateRateLimits(refRes.headers);
        baseCommitSha = refRes.data.object.sha;
      } catch (err) {
        if (isRequestError(err) && err.status === 404) {
          throw new StorageNotFoundError(`refs/${refName}`);
        }
        throw err;
      }

      const commitRes = await this.withRetry(() =>
        octokit.rest.git.getCommit({
          owner: this.owner,
          repo: this.repo,
          commit_sha: baseCommitSha,
        })
      );
      const baseTreeSha = commitRes.data.tree.sha;

      const treeRes = await this.withRetry(() =>
        octokit.rest.git.createTree({
          owner: this.owner,
          repo: this.repo,
          base_tree: baseTreeSha,
          tree: treeItems,
        })
      );

      const newCommitRes = await this.withRetry(() =>
        octokit.rest.git.createCommit({
          owner: this.owner,
          repo: this.repo,
          message,
          tree: treeRes.data.sha,
          parents: [baseCommitSha],
        })
      );

      try {
        const updateRes = await this.withRetry(() =>
          octokit.rest.git.updateRef({
            owner: this.owner,
            repo: this.repo,
            ref: refName,
            sha: newCommitRes.data.sha,
            force: false,
          })
        );
        this.updateRateLimits(updateRes.headers);

        for (const change of changes) {
          this.fileCache.delete(change.path);
        }
        return { commitSha: newCommitRes.data.sha };
      } catch (err) {
        if (isRequestError(err) && (err.status === 409 || err.status === 422)) {
          if (attempt < maxAttempts) {
            await sleep(50 * attempt + Math.floor(Math.random() * 80));
            continue;
          }
          throw new StorageConflictError(
            "Atomic batch commit failed fast-forward check due to concurrent branch update."
          );
        }
        throw err;
      }
    }

    throw new StorageConflictError(
      "Atomic batch commit failed fast-forward check due to concurrent branch update."
    );
  }

  /**
   * Reads, transforms, and persists a JSON file with optimistic concurrency retry.
   */
  public async updateJsonWithRetry<T>(
    path: string,
    parse: (raw: string) => T,
    serialize: (val: T) => string,
    mutator: (current: T | null) => T,
    options?: {
      maxRetries?: number;
      message?: string;
    }
  ): Promise<{ value: T; sha: string }> {
    const maxRetries = options?.maxRetries ?? 5;
    let lastErr: unknown;

    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      const existing = await this.getFile(path, attempt > 1);
      const currentVal = existing ? parse(existing.content) : null;
      const nextVal = mutator(currentVal);
      const nextRaw = serialize(nextVal);

      try {
        const res = await this.writeFile(path, nextRaw, {
          sha: existing?.sha,
          message: options?.message ?? "chore(storage): optimistic update",
        });
        return { value: nextVal, sha: res.sha };
      } catch (err) {
        if (err instanceof StorageConflictError && attempt < maxRetries) {
          lastErr = err;
          await sleep(50 * attempt + Math.floor(Math.random() * 80));
          continue;
        }
        throw err;
      }
    }

    throw lastErr instanceof Error
      ? lastErr
      : new StorageConflictError(`Failed optimistic update for ${path}`);
  }
}
