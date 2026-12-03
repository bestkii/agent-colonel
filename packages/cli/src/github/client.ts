import { limitConcurrency } from "../runtime.js";
import type { SnapshotError } from "../../../shared/src/model.js";

const origin = "https://api.github.com";
const limit = limitConcurrency(4);

type GitHubErrorCode = Extract<SnapshotError["code"], `GITHUB_${string}`>;
export class GitHubError extends Error {
  constructor(readonly code: GitHubErrorCode, readonly resetAt: string | null = null, readonly status?: number) {
    super({
      GITHUB_RATE_LIMITED: "GitHub API rate limit reached.",
      GITHUB_PERMISSION_DENIED: "GitHub API permission denied.",
      GITHUB_FETCH_ERROR: "GitHub API request failed.",
    }[code]);
  }
}

type Cache = { etag: string; data: unknown };
type Method = "GET" | "HEAD";

export class GitHubClient {
  private readonly cache = new Map<string, Cache>();
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(private readonly token: string | undefined, private readonly transport: typeof fetch = fetch) {}

  request(path: string, method: string = "GET"): Promise<unknown> {
    if (method !== "GET" && method !== "HEAD") return Promise.reject(new Error("GitHub client accepts GET and HEAD only."));
    if (!path.startsWith("/repos/")) return Promise.reject(new Error("GitHub repository endpoint required."));
    const url = new URL(path, origin);
    if (url.origin !== origin || !url.pathname.startsWith("/repos/")) {
      return Promise.reject(new Error("GitHub repository endpoint required."));
    }
    const key = method + " " + url.href;
    const pending = this.inFlight.get(key);
    if (pending) return pending;
    const request = limit(() => this.read(url, method, key)).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, request);
    return request;
  }

  private async read(url: URL, method: Method, key: string): Promise<unknown> {
    try {
      const headers = new Headers({
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "agent-colonel",
      });
      const cached = this.cache.get(key);
      if (this.token) headers.set("Authorization", "Bearer " + this.token);
      if (cached) headers.set("If-None-Match", cached.etag);
      const response = await this.transport(url, { method, headers, redirect: "error", signal: AbortSignal.timeout(8000) });
      if (response.status === 304 && cached) return cached.data;
      if (response.status === 429 || (response.status === 403 &&
          (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after")))) {
        await response.body?.cancel();
        throw new GitHubError("GITHUB_RATE_LIMITED", resetTime(response.headers));
      }
      if (response.status === 401 || response.status === 403) {
        await response.body?.cancel();
        throw new GitHubError("GITHUB_PERMISSION_DENIED");
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new GitHubError("GITHUB_FETCH_ERROR", null, response.status);
      }
      const body = method === "HEAD" ? null : await response.text();
      const token = this.token && JSON.stringify(this.token).slice(1, -1);
      const data: unknown = body === null ? null : JSON.parse(token ? body.replaceAll(token, "[redacted]") : body);
      const etag = response.headers.get("etag");
      this.cache.delete(key);
      if (etag) {
        if (this.cache.size >= 2048) this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(key, { etag, data });
      }
      return data;
    } catch (error) {
      if (error instanceof GitHubError) throw error;
      throw new GitHubError("GITHUB_FETCH_ERROR");
    }
  }
}

function resetTime(headers: Headers): string | null {
  const retry = headers.get("retry-after");
  const reset = headers.get("x-ratelimit-reset");
  const time = retry && /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 :
    retry && Number.isFinite(Date.parse(retry)) ? Date.parse(retry) : reset ? Number(reset) * 1000 : NaN;
  return Number.isFinite(new Date(time).getTime()) ? new Date(time).toISOString() : null;
}
