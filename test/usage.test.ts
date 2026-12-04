import assert from "node:assert/strict";
import { test } from "node:test";
import { readInputUsage } from "../server/usage.ts";

test("区分未报告与零命中，读取 Magpie 的读写计数", () => {
  assert.equal(readInputUsage({ usage: { prompt_tokens: 20 } }).cached, undefined);
  assert.deepEqual(readInputUsage({ usage: { prompt_tokens: 20, prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 10 } } }),
    { input: 20, cached: 0, written: 10 });
});

test("Anthropic 输入包含缓存读写，Gemini 的总输入已包含缓存", () => {
  assert.deepEqual(readInputUsage({ type: "message", usage: { input_tokens: 2, cache_read_input_tokens: 15, cache_creation_input_tokens: 3 } }),
    { input: 20, cached: 15, written: 3 });
  assert.deepEqual(readInputUsage({ usageMetadata: { promptTokenCount: 20, cachedContentTokenCount: 15 } }), { input: 20, cached: 15 });
});
