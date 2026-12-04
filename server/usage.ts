import type { InputUsage } from "../shared/contracts.ts";

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function readInputUsage(response: unknown): InputUsage {
  const body = object(response);
  const usage = object(body.usage);
  if (body.usageMetadata) {
    const gemini = object(body.usageMetadata);
    return { input: count(gemini.promptTokenCount), cached: count(gemini.cachedContentTokenCount) };
  }
  if (body.type === "message") {
    const fresh = count(usage.input_tokens);
    const cached = count(usage.cache_read_input_tokens);
    const written = count(usage.cache_creation_input_tokens);
    return { input: fresh === undefined ? undefined : fresh + (cached ?? 0) + (written ?? 0), cached, written };
  }
  const details = object(usage.prompt_tokens_details);
  return {
    input: count(usage.prompt_tokens),
    cached: count(details.cached_tokens) ?? count(usage.prompt_cache_hit_tokens),
    written: count(details.cache_write_tokens),
  };
}
