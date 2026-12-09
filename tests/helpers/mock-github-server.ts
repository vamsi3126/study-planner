import crypto from "crypto";
import http from "http";

interface StoredBlob {
  contentBase64: string;
  sha: string;
}

interface StoredCommit {
  sha: string;
  treeSha: string;
  parents: string[];
  message: string;
}

export class MockGitHubServer {
  private server: http.Server | null = null;
  public port = 0;
  public isPrivate = true;
  public rateLimitTriggersRemaining = 0;

  // branch -> head commit sha
  private refs = new Map<string, string>();
  private commits = new Map<string, StoredCommit>();
  // treeSha -> Map<path, blobSha>
  private trees = new Map<string, Map<string, string>>();
  private blobs = new Map<string, StoredBlob>();
  // current working tree on default branch "main"
  private files = new Map<string, { content: string; sha: string; etag: string }>();

  constructor() {
    this.reset();
  }

  public reset(): void {
    this.isPrivate = true;
    this.rateLimitTriggersRemaining = 0;
    this.files.clear();
    this.blobs.clear();
    this.trees.clear();
    this.commits.clear();
    this.refs.clear();

    const emptyTreeSha = this.hash("tree-root");
    this.trees.set(emptyTreeSha, new Map());
    const initCommitSha = this.hash("init-commit");
    this.commits.set(initCommitSha, {
      sha: initCommitSha,
      treeSha: emptyTreeSha,
      parents: [],
      message: "Initial commit",
    });
    this.refs.set("heads/main", initCommitSha);
  }

  private hash(input: string): string {
    return crypto.createHash("sha1").update(input).digest("hex");
  }

  public listPaths(): string[] {
    return Array.from(this.files.keys()).sort();
  }

  public getRawFile(path: string): string | undefined {
    return this.files.get(path)?.content;
  }

  public async start(): Promise<string> {
    if (this.server) return `http://127.0.0.1:${this.port}`;

    this.server = http.createServer(async (req, res) => {
      try {
        await this.handleRequest(req, res);
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({ message: err instanceof Error ? err.message : "Mock server error" })
        );
      }
    });

    await new Promise<void>((resolve) => {
      this.server!.listen(0, "127.0.0.1", () => {
        const addr = this.server!.address();
        if (addr && typeof addr === "object") {
          this.port = addr.port;
        }
        resolve();
      });
    });

    return `http://127.0.0.1:${this.port}`;
  }

  public async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => {
      this.server!.close(() => resolve());
    });
    this.server = null;
    this.port = 0;
  }

  private readBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
  }

  private sendJson(
    res: http.ServerResponse,
    status: number,
    payload: unknown,
    extraHeaders?: Record<string, string>
  ): void {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "x-ratelimit-remaining": "4999",
      "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 3600),
      ...extraHeaders,
    });
    res.end(JSON.stringify(payload));
  }

  private syncFilesFromTree(treeMap: Map<string, string>): void {
    this.files.clear();
    for (const [path, blobSha] of treeMap.entries()) {
      const blob = this.blobs.get(blobSha);
      if (!blob) continue;
      const content = Buffer.from(blob.contentBase64, "base64").toString("utf8");
      this.files.set(path, {
        content,
        sha: blobSha,
        etag: `"${blobSha}"`,
      });
    }
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (this.rateLimitTriggersRemaining > 0) {
      this.rateLimitTriggersRemaining -= 1;
      res.writeHead(429, {
        "Content-Type": "application/json",
        "retry-after": "0",
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(Math.floor(Date.now() / 1000)),
      });
      res.end(JSON.stringify({ message: "API rate limit exceeded" }));
      return;
    }

    const url = new URL(req.url || "/", `http://127.0.0.1:${this.port}`);
    const pathname = url.pathname;
    const method = (req.method || "GET").toUpperCase();

    // GET /repos/:owner/:repo
    const repoMatch = /^\/repos\/([^/]+)\/([^/]+)$/.exec(pathname);
    if (repoMatch && method === "GET") {
      this.sendJson(res, 200, {
        name: repoMatch[2],
        full_name: `${repoMatch[1]}/${repoMatch[2]}`,
        private: this.isPrivate,
        default_branch: "main",
      });
      return;
    }

    // Contents API: /repos/:owner/:repo/contents/:path
    const contentsMatch = /^\/repos\/[^/]+\/[^/]+\/contents(?:\/(.*))?$/.exec(pathname);
    if (contentsMatch) {
      const targetPath = decodeURIComponent(contentsMatch[1] || "").replace(/^\/+|\/+$/g, "");

      if (method === "GET") {
        const exact = this.files.get(targetPath);
        if (exact) {
          if (req.headers["if-none-match"] === exact.etag) {
            res.writeHead(304, {
              etag: exact.etag,
              "x-ratelimit-remaining": "4999",
            });
            res.end();
            return;
          }
          this.sendJson(
            res,
            200,
            {
              type: "file",
              name: targetPath.split("/").pop(),
              path: targetPath,
              sha: exact.sha,
              content: Buffer.from(exact.content, "utf8").toString("base64"),
              encoding: "base64",
            },
            { etag: exact.etag }
          );
          return;
        }

        // Check directory listing
        const prefix = targetPath ? `${targetPath}/` : "";
        const children = new Map<string, { name: string; path: string; sha: string; type: "file" | "dir" }>();
        for (const [p, file] of this.files.entries()) {
          if (!p.startsWith(prefix)) continue;
          const rest = p.slice(prefix.length);
          const slashIdx = rest.indexOf("/");
          if (slashIdx === -1) {
            children.set(p, { name: rest, path: p, sha: file.sha, type: "file" });
          } else {
            const dirName = rest.slice(0, slashIdx);
            const dirPath = `${prefix}${dirName}`;
            if (!children.has(dirPath)) {
              children.set(dirPath, {
                name: dirName,
                path: dirPath,
                sha: this.hash(dirPath),
                type: "dir",
              });
            }
          }
        }

        if (children.size > 0) {
          this.sendJson(res, 200, Array.from(children.values()));
          return;
        }

        this.sendJson(res, 404, { message: "Not Found" });
        return;
      }

      if (method === "PUT") {
        const body = JSON.parse(await this.readBody(req)) as {
          message: string;
          content: string;
          sha?: string;
        };
        const existing = this.files.get(targetPath);

        if (existing && !body.sha) {
          this.sendJson(res, 422, { message: "Invalid request. \"sha\" wasn't supplied." });
          return;
        }
        if (existing && body.sha && existing.sha !== body.sha) {
          this.sendJson(res, 409, { message: `${targetPath} does not match ${body.sha}` });
          return;
        }
        if (!existing && body.sha) {
          this.sendJson(res, 409, { message: `${targetPath} no longer exists` });
          return;
        }

        const content = Buffer.from(body.content, "base64").toString("utf8");
        const blobSha = this.hash(`${targetPath}:${content}:${Date.now()}:${Math.random()}`);
        this.blobs.set(blobSha, { contentBase64: body.content, sha: blobSha });
        this.files.set(targetPath, { content, sha: blobSha, etag: `"${blobSha}"` });

        // Advance head tree/commit so subsequent Git Data API calls stay in sync
        const headSha = this.refs.get("heads/main")!;
        const headCommit = this.commits.get(headSha)!;
        const nextTree = new Map(this.trees.get(headCommit.treeSha)!);
        nextTree.set(targetPath, blobSha);
        const nextTreeSha = this.hash(`tree:${Date.now()}:${Math.random()}`);
        this.trees.set(nextTreeSha, nextTree);
        const nextCommitSha = this.hash(`commit:${Date.now()}:${Math.random()}`);
        this.commits.set(nextCommitSha, {
          sha: nextCommitSha,
          treeSha: nextTreeSha,
          parents: [headSha],
          message: body.message,
        });
        this.refs.set("heads/main", nextCommitSha);

        this.sendJson(res, existing ? 200 : 201, {
          content: { path: targetPath, sha: blobSha },
          commit: { sha: nextCommitSha },
        });
        return;
      }

      if (method === "DELETE") {
        const body = JSON.parse(await this.readBody(req)) as { sha: string; message: string };
        const existing = this.files.get(targetPath);
        if (!existing) {
          this.sendJson(res, 404, { message: "Not Found" });
          return;
        }
        if (existing.sha !== body.sha) {
          this.sendJson(res, 409, { message: "SHA conflict on delete" });
          return;
        }
        this.files.delete(targetPath);

        const headSha = this.refs.get("heads/main")!;
        const headCommit = this.commits.get(headSha)!;
        const nextTree = new Map(this.trees.get(headCommit.treeSha)!);
        nextTree.delete(targetPath);
        const nextTreeSha = this.hash(`tree:${Date.now()}:${Math.random()}`);
        this.trees.set(nextTreeSha, nextTree);
        const nextCommitSha = this.hash(`commit:${Date.now()}:${Math.random()}`);
        this.commits.set(nextCommitSha, {
          sha: nextCommitSha,
          treeSha: nextTreeSha,
          parents: [headSha],
          message: body.message,
        });
        this.refs.set("heads/main", nextCommitSha);

        this.sendJson(res, 200, { commit: { sha: nextCommitSha } });
        return;
      }
    }

    // Git Data API
    const refMatch = /^\/repos\/[^/]+\/[^/]+\/git\/ref\/(.+)$/.exec(pathname);
    if (refMatch && method === "GET") {
      const refKey = decodeURIComponent(refMatch[1]);
      const sha = this.refs.get(refKey);
      if (!sha) {
        this.sendJson(res, 404, { message: "Ref not found" });
        return;
      }
      this.sendJson(res, 200, { ref: `refs/${refKey}`, object: { sha, type: "commit" } });
      return;
    }

    const patchRefMatch = /^\/repos\/[^/]+\/[^/]+\/git\/refs\/(.+)$/.exec(pathname);
    if (patchRefMatch && method === "PATCH") {
      const refKey = decodeURIComponent(patchRefMatch[1]);
      const body = JSON.parse(await this.readBody(req)) as { sha: string; force?: boolean };
      const currentHead = this.refs.get(refKey);
      const targetCommit = this.commits.get(body.sha);
      if (!targetCommit) {
        this.sendJson(res, 422, { message: "Commit not found" });
        return;
      }
      if (!body.force && currentHead && !targetCommit.parents.includes(currentHead)) {
        this.sendJson(res, 422, { message: "Update is not a fast forward" });
        return;
      }
      this.refs.set(refKey, body.sha);
      this.syncFilesFromTree(this.trees.get(targetCommit.treeSha)!);
      this.sendJson(res, 200, { ref: `refs/${refKey}`, object: { sha: body.sha } });
      return;
    }

    const commitGetMatch = /^\/repos\/[^/]+\/[^/]+\/git\/commits\/([^/]+)$/.exec(pathname);
    if (commitGetMatch && method === "GET") {
      const commit = this.commits.get(commitGetMatch[1]);
      if (!commit) {
        this.sendJson(res, 404, { message: "Commit not found" });
        return;
      }
      this.sendJson(res, 200, { sha: commit.sha, tree: { sha: commit.treeSha } });
      return;
    }

    if (/^\/repos\/[^/]+\/[^/]+\/git\/blobs$/.test(pathname) && method === "POST") {
      const body = JSON.parse(await this.readBody(req)) as { content: string; encoding: string };
      const b64 =
        body.encoding === "base64"
          ? body.content
          : Buffer.from(body.content, "utf8").toString("base64");
      const sha = this.hash(`blob:${b64}:${Math.random()}`);
      this.blobs.set(sha, { contentBase64: b64, sha });
      this.sendJson(res, 201, { sha });
      return;
    }

    if (/^\/repos\/[^/]+\/[^/]+\/git\/trees$/.test(pathname) && method === "POST") {
      const body = JSON.parse(await this.readBody(req)) as {
        base_tree?: string;
        tree: Array<{ path: string; sha?: string | null; content?: string }>;
      };
      const base = body.base_tree ? new Map(this.trees.get(body.base_tree) ?? []) : new Map();
      for (const entry of body.tree) {
        if (entry.sha === null) {
          base.delete(entry.path);
        } else if (typeof entry.content === "string") {
          const b64 = Buffer.from(entry.content, "utf8").toString("base64");
          const sha = this.hash(`blob:${b64}:${Math.random()}`);
          this.blobs.set(sha, { contentBase64: b64, sha });
          base.set(entry.path, sha);
        } else if (entry.sha) {
          base.set(entry.path, entry.sha);
        }
      }
      const treeSha = this.hash(`tree:${Date.now()}:${Math.random()}`);
      this.trees.set(treeSha, base);
      this.sendJson(res, 201, { sha: treeSha });
      return;
    }

    if (/^\/repos\/[^/]+\/[^/]+\/git\/commits$/.test(pathname) && method === "POST") {
      const body = JSON.parse(await this.readBody(req)) as {
        message: string;
        tree: string;
        parents: string[];
      };
      const commitSha = this.hash(`commit:${body.tree}:${Date.now()}:${Math.random()}`);
      this.commits.set(commitSha, {
        sha: commitSha,
        treeSha: body.tree,
        parents: body.parents,
        message: body.message,
      });
      this.sendJson(res, 201, { sha: commitSha });
      return;
    }

    this.sendJson(res, 404, { message: `Unhandled mock GitHub route: ${method} ${pathname}` });
  }
}
