import { invoke } from "@tauri-apps/api/core";

import type { PromptAction } from "./prompt-coach";

export type LocalModelRuntime = "ollama" | "openai_compatible";

export type LocalModelConfig = {
  enabled: boolean;
  runtime: LocalModelRuntime;
  endpoint: string;
  model: string;
};

export type LocalModelJob =
  | { kind: "rewrite"; action: PromptAction; prompt: string }
  | { kind: "suggest_next"; prompt: string; assistant_response: string };

export type LocalModelResult = {
  requestId: string;
  runtime: LocalModelRuntime;
  model: string;
  text: string;
};

export type LocalModelAttempt =
  | { kind: "local_model"; result: LocalModelResult }
  | { kind: "rules_fallback"; message: string }
  | { kind: "cancelled"; message: string };

export type LocalModelResolution =
  | LocalModelAttempt
  | { kind: "stale" };

export const defaultLocalModelConfig: LocalModelConfig = {
  enabled: false,
  runtime: "ollama",
  endpoint: "http://127.0.0.1:11434",
  model: "llama3.2:3b",
};

const KNOWN_ERROR_CODES = new Set([
  "local_model_disabled",
  "local_model_invalid_request_id",
  "local_model_duplicate_request",
  "local_model_invalid_endpoint",
  "local_model_non_loopback_endpoint",
  "local_model_invalid_model",
  "local_model_invalid_input",
  "local_model_input_too_large",
  "local_model_unsafe_text",
  "local_model_cancelled",
  "local_model_timed_out",
  "local_model_unavailable",
  "local_model_redirect_blocked",
  "local_model_upstream_rejected",
  "local_model_invalid_content_type",
  "local_model_response_too_large",
  "local_model_malformed_response",
  "local_model_empty_response",
]);

export function localModelErrorCode(error: unknown): string {
  return typeof error === "string" && KNOWN_ERROR_CODES.has(error)
    ? error
    : "local_model_unavailable";
}

export function localModelErrorMessage(code: string): string {
  if (code === "local_model_cancelled") return "Local model request canceled.";
  if (code === "local_model_timed_out") return "The local model timed out.";
  if (code === "local_model_invalid_endpoint" || code === "local_model_non_loopback_endpoint") {
    return "Use an explicit numeric loopback endpoint, such as http://127.0.0.1:11434.";
  }
  if (code === "local_model_invalid_model") return "Enter a valid local model identifier.";
  if (code === "local_model_input_too_large") return "The local model input limit was exceeded.";
  if (code === "local_model_unsafe_text") return "The local model returned unsupported control characters.";
  if (code === "local_model_redirect_blocked") return "The local runtime attempted a blocked redirect.";
  if (code === "local_model_response_too_large") return "The local model response exceeded the safety limit.";
  if (code === "local_model_malformed_response" || code === "local_model_invalid_content_type") {
    return "The local runtime returned an unsupported response.";
  }
  return "The selected local runtime is unavailable.";
}

export function localModelStatusLabel(
  state: "rules" | "working" | "local_model" | "fallback",
  enabled: boolean,
): string {
  if (state === "working") return "Local model · Working";
  if (state === "local_model") return "Local model · Active";
  if (state === "fallback") return "Rules · Fallback";
  return enabled ? "Local model · Opted in" : "Rules · Offline";
}

export function rulesEngineState(fallbackMessage?: string): "rules" | "fallback" {
  return fallbackMessage ? "fallback" : "rules";
}

export function newLocalModelRequestId(): string {
  return crypto.randomUUID();
}

export function runLocalModel(
  config: LocalModelConfig,
  requestId: string,
  job: LocalModelJob,
): Promise<LocalModelResult> {
  return invoke<LocalModelResult>("local_model_rewrite", {
    request: {
      enabled: config.enabled,
      requestId,
      runtime: config.runtime,
      endpoint: config.endpoint,
      model: config.model,
      job,
    },
  });
}

export function cancelLocalModel(requestId: string): Promise<boolean> {
  return invoke<boolean>("local_model_cancel", { requestId });
}

export async function attemptLocalModel(
  config: LocalModelConfig,
  requestId: string,
  job: LocalModelJob,
  runner: typeof runLocalModel = runLocalModel,
): Promise<LocalModelAttempt> {
  try {
    return { kind: "local_model", result: await runner(config, requestId, job) };
  } catch (error) {
    const code = localModelErrorCode(error);
    const message = localModelErrorMessage(code);
    return code === "local_model_cancelled"
      ? { kind: "cancelled", message }
      : { kind: "rules_fallback", message };
  }
}

export function resolveLocalModelAttempt(
  attempt: LocalModelAttempt,
  revisionMatches: boolean,
): LocalModelResolution {
  if (!revisionMatches && attempt.kind !== "cancelled") return { kind: "stale" };
  return attempt;
}

export function createLocalModelRequestLifecycle(
  cancel: (requestId: string) => Promise<boolean> = cancelLocalModel,
) {
  let activeRequestId: string | null = null;
  return {
    start(requestId: string) {
      if (activeRequestId && activeRequestId !== requestId) void cancel(activeRequestId);
      activeRequestId = requestId;
    },
    finish(requestId: string) {
      if (activeRequestId === requestId) activeRequestId = null;
    },
    cancelActive() {
      if (!activeRequestId) return false;
      void cancel(activeRequestId);
      return true;
    },
    current() {
      return activeRequestId;
    },
  };
}
