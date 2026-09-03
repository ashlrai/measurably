/**
 * xAI (Grok) API client — OpenAI-compatible chat completions.
 *
 * Thin fetch wrapper with configurable timeout via AbortController.
 * Env var: XAI_API_KEY
 */

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface ChatCompletionOptions {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
  /** Per-call timeout in ms. Default 30s (reasoning models need more time). */
  timeoutMs?: number;
}

interface ChatCompletionResponse {
  id: string;
  choices: {
    index: number;
    message: { role: string; content: string };
    finish_reason: string;
  }[];
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

const XAI_BASE_URL = "https://api.x.ai/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 30_000;

export class AiProviderError extends Error {
  readonly status: number;

  constructor(status: number) {
    super("provider_request_failed");
    this.name = "AiProviderError";
    this.status = status;
  }
}

export async function chatCompletion(
  options: ChatCompletionOptions
): Promise<ChatCompletionResponse> {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) {
    throw new Error("XAI_API_KEY is not configured");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  try {
    const response = await fetch(XAI_BASE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: options.model,
        messages: options.messages,
        temperature: options.temperature ?? 0.7,
        max_tokens: options.max_tokens ?? 2048,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      // Provider/proxy error bodies are untrusted and may reflect prompt text.
      // Never read or attach them to an exception that a route could log.
      throw new AiProviderError(response.status);
    }

    return (await response.json()) as ChatCompletionResponse;
  } finally {
    clearTimeout(timer);
  }
}

/** Extract the text content from the first choice */
export function extractContent(response: ChatCompletionResponse): string {
  return response.choices?.[0]?.message?.content?.trim() ?? "";
}
