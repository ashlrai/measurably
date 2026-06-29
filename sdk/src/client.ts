/**
 * @measurably/sdk — Core HTTP client with auth, retry, and rate-limit backoff.
 */

import { MeasurablyApiError, MeasurablyClientConfig } from "./types.js";

const DEFAULT_BASE_URL = "https://app.measurably.dev";
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 500;
const DEFAULT_TIMEOUT_MS = 30_000;

/** @internal */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** @internal */
function jitter(base: number): number {
  // ±20 % jitter to spread retries across concurrent clients
  return base * (0.8 + Math.random() * 0.4);
}

/**
 * Resolves a token value — supports static strings and async factories.
 * @internal
 */
async function resolveToken(
  token: string | (() => string | Promise<string>)
): Promise<string> {
  if (typeof token === "function") {
    return token();
  }
  return token;
}

/**
 * Core HTTP client for the Measurably API.
 *
 * Handles:
 * - Bearer token injection (static or dynamic factory)
 * - Exponential backoff with jitter for 429 and 5xx responses
 * - Request timeout via AbortController
 * - Structured error parsing into MeasurablyApiError
 * - Mock mode for offline testing
 *
 * @example
 * ```ts
 * import { MeasurablyHttpClient } from "@measurably/sdk";
 *
 * const http = new MeasurablyHttpClient({
 *   token: "sbp_...",
 *   baseUrl: "https://app.measurably.dev",
 * });
 *
 * const data = await http.post<ScoreResponse>("/api/ai/score", { prompt: "Hello!" });
 * ```
 */
export class MeasurablyHttpClient {
  readonly baseUrl: string;
  readonly maxRetries: number;
  readonly retryBaseDelayMs: number;
  readonly timeoutMs: number;
  readonly mock: boolean;

  private readonly _token: string | (() => string | Promise<string>);

  constructor(config: MeasurablyClientConfig) {
    this._token = config.token;
    this.baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.mock = config.mock ?? false;
  }

  /** Resolves the current access token. */
  async getToken(): Promise<string> {
    return resolveToken(this._token);
  }

  /**
   * Send a GET request.
   *
   * @param path - API path, e.g. `/api/leaderboard`
   * @param query - Query string parameters (stringified automatically)
   */
  async get<T>(
    path: string,
    query?: Record<string, string | number | boolean | undefined>
  ): Promise<T> {
    const url = this._buildUrl(path, query);
    return this._request<T>("GET", url, undefined);
  }

  /**
   * Send a POST request.
   *
   * @param path - API path, e.g. `/api/ai/score`
   * @param body - JSON-serialisable request body
   */
  async post<T>(path: string, body?: unknown): Promise<T> {
    const url = this._buildUrl(path);
    return this._request<T>("POST", url, body);
  }

  /**
   * Send a DELETE request.
   *
   * @param path - API path, e.g. `/api/account/delete`
   * @param body - Optional JSON body
   */
  async delete<T>(path: string, body?: unknown): Promise<T> {
    const url = this._buildUrl(path);
    return this._request<T>("DELETE", url, body);
  }

  /**
   * Open a Server-Sent Events stream.
   *
   * Returns an async generator that yields parsed SSE events.
   * Each yielded value is `{ type: string; data: unknown }`.
   *
   * @param path - API path, e.g. `/api/ai/dimension-insights-stream`
   * @param body - JSON body sent with the POST request that opens the stream
   *
   * @example
   * ```ts
   * for await (const event of client.stream("/api/ai/dimension-insights-stream", { prompt, dimension })) {
   *   if (event.type === "delta") console.log(event.data.token);
   *   if (event.type === "done") break;
   * }
   * ```
   */
  async *stream<TEvent extends { type: string; data: unknown }>(
    path: string,
    body?: unknown
  ): AsyncGenerator<TEvent, void, unknown> {
    if (this.mock) {
      // Mock mode: yield a synthetic done event immediately
      yield { type: "done", data: { isAiGenerated: false, totalChunks: 0 } } as unknown as TEvent;
      return;
    }

    const token = await this.getToken();
    const url = this._buildUrl(path);

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (this.timeoutMs > 0) {
      timer = setTimeout(() => controller.abort(), this.timeoutMs);
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      if (timer !== undefined) clearTimeout(timer);
      throw this._wrapFetchError(err);
    }

    if (timer !== undefined) clearTimeout(timer);

    if (!response.ok) {
      await this._throwFromResponse(response);
    }

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";

        for (const part of parts) {
          const lines = part.split("\n");
          let eventType = "message";
          let dataLine = "";

          for (const line of lines) {
            if (line.startsWith("event: ")) {
              eventType = line.slice(7).trim();
            } else if (line.startsWith("data: ")) {
              dataLine = line.slice(6).trim();
            }
          }

          if (!dataLine) continue;

          let parsed: unknown;
          try {
            parsed = JSON.parse(dataLine);
          } catch {
            continue;
          }

          yield { type: eventType, data: parsed } as unknown as TEvent;
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  // ---------------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------------

  private _buildUrl(
    path: string,
    query?: Record<string, string | number | boolean | undefined>
  ): string {
    const base = `${this.baseUrl}${path}`;
    if (!query) return base;

    const params = new URLSearchParams();
    for (const [key, val] of Object.entries(query)) {
      if (val !== undefined) {
        params.set(key, String(val));
      }
    }
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  }

  private async _request<T>(
    method: "GET" | "POST" | "DELETE",
    url: string,
    body: unknown
  ): Promise<T> {
    if (this.mock) {
      return {} as T;
    }

    let attempt = 0;

    while (true) {
      const token = await this.getToken();

      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      if (this.timeoutMs > 0) {
        timer = setTimeout(() => controller.abort(), this.timeoutMs);
      }

      let response: Response;
      try {
        response = await fetch(url, {
          method,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
      } catch (err) {
        if (timer !== undefined) clearTimeout(timer);
        // Network error or abort — retryable
        if (attempt < this.maxRetries) {
          attempt++;
          await sleep(jitter(this.retryBaseDelayMs * 2 ** (attempt - 1)));
          continue;
        }
        throw this._wrapFetchError(err);
      }

      if (timer !== undefined) clearTimeout(timer);

      // Rate-limit: read Retry-After header and back off
      if (response.status === 429) {
        if (attempt < this.maxRetries) {
          attempt++;
          const retryAfter = response.headers.get("Retry-After");
          const delay = retryAfter
            ? parseFloat(retryAfter) * 1000
            : jitter(this.retryBaseDelayMs * 2 ** attempt);
          await sleep(delay);
          continue;
        }
        throw new MeasurablyApiError(429, "rate_limited", "Rate limit exceeded", true);
      }

      // Server errors — retryable
      if (response.status >= 500) {
        if (attempt < this.maxRetries) {
          attempt++;
          await sleep(jitter(this.retryBaseDelayMs * 2 ** attempt));
          continue;
        }
        await this._throwFromResponse(response);
      }

      // Client errors — not retryable
      if (!response.ok) {
        await this._throwFromResponse(response);
      }

      // Success
      const text = await response.text();
      if (!text) return undefined as unknown as T;

      try {
        return JSON.parse(text) as T;
      } catch {
        throw new MeasurablyApiError(
          502,
          "parse_error",
          `Failed to parse JSON response: ${text.slice(0, 200)}`
        );
      }
    }
  }

  private async _throwFromResponse(response: Response): Promise<never> {
    let body: Record<string, unknown> = {};
    try {
      body = (await response.json()) as Record<string, unknown>;
    } catch {
      // ignore parse errors
    }

    const code =
      typeof body.error === "string" ? body.error : `http_${response.status}`;
    const message =
      typeof body.message === "string"
        ? body.message
        : typeof body.error === "string"
        ? body.error
        : `HTTP ${response.status}`;

    const retryable = response.status === 429 || response.status >= 500;
    throw new MeasurablyApiError(response.status, code, message, retryable);
  }

  private _wrapFetchError(err: unknown): Error {
    if (err instanceof Error) {
      if (err.name === "AbortError") {
        return new MeasurablyApiError(504, "timeout", "Request timed out");
      }
      return new MeasurablyApiError(0, "network_error", err.message);
    }
    return new MeasurablyApiError(0, "network_error", String(err));
  }
}
