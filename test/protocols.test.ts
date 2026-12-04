import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { preferences } from "../shared/contracts.ts";
import { complete, resolveConnection } from "../server/connection.ts";
import { buildEndpoint, parseReply, type Connection } from "../server/protocols.ts";

test("Anthropic 模型级 api、baseUrl、密钥和 maxTokens 覆盖 provider 默认配置", async () => {
  const directory = await mkdtemp(join(tmpdir(), "explain-protocol-"));
  const file = join(directory, "models.json");
  try {
    await writeFile(file, JSON.stringify({ providers: { magpie: {
      api: "openai-completions", baseUrl: "http://127.0.0.1:3425/v1", apiKey: "provider-key",
      models: [
        { id: "minimax-code/MiniMax-M4", api: "anthropic-messages", baseUrl: "http://127.0.0.1:3425", apiKey: "model-key", maxTokens: 128000 },
        { id: "gateway-model", api: "openai-responses", baseUrl: "https://model.example", apiKey: "model-key" },
      ],
    } } }));
    const resolved = await resolveConnection(preferences.schema.parse({}), file);
    assert.equal(resolved.api, "anthropic-messages");
    assert.equal(resolved.endpoint, "http://127.0.0.1:3425/v1/messages");
    assert.equal(resolved.apiKey, "model-key");
    assert.equal(resolved.maxTokens, 128000);
    const inherited = await resolveConnection(preferences.schema.parse({ model: "other-model" }), file);
    assert.equal(inherited.api, "openai-completions");
    assert.equal(inherited.endpoint, "http://127.0.0.1:3425/v1/chat/completions");
    const fallback = await resolveConnection(preferences.schema.parse({ model: "gateway-model" }), file);
    assert.equal(fallback.api, "openai-completions");
    assert.equal(fallback.endpoint, inherited.endpoint);
    assert.equal(fallback.apiKey, "provider-key");
    assert.equal(fallback.model, "gateway-model");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("Gemini 可从 Pi provider 继承协议，并使用模型独立的基础地址", async () => {
  const directory = await mkdtemp(join(tmpdir(), "explain-gemini-"));
  const file = join(directory, "models.json");
  try {
    await writeFile(file, JSON.stringify({ providers: { google: {
      api: "google-generative-ai", baseUrl: "https://unused.example", apiKey: "test-key",
      models: [{ id: "gemini-test", baseUrl: "http://localhost/proxy/v1beta" }],
    } } }));
    const resolved = await resolveConnection(preferences.schema.parse({ piProvider: "google", model: "gemini-test" }), file);
    assert.equal(resolved.api, "google-generative-ai");
    assert.equal(resolved.endpoint, "http://localhost/proxy/v1beta/models/gemini-test:generateContent");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("不同基础地址不会重复拼接版本或接口路径", () => {
  for (const base of ["https://test.example", "https://test.example/v1/", "https://test.example/v1/messages"]) {
    assert.equal(buildEndpoint(base, "anthropic-messages", "m"), "https://test.example/v1/messages");
  }
  for (const base of ["https://test.example", "https://test.example/v1beta/", "https://test.example/v1beta/models", "https://test.example/v1beta/models/old:generateContent"]) {
    assert.equal(buildEndpoint(base, "google-generative-ai", "models/gemini-test"), "https://test.example/v1beta/models/gemini-test:generateContent");
  }
  assert.equal(buildEndpoint("http://localhost/v1beta", "google-generative-ai", "provider/model name"), "http://localhost/v1beta/models/provider/model%20name:generateContent");
  assert.equal(buildEndpoint("https://test.example/proxy/v1", "anthropic-messages", "m"), "https://test.example/proxy/v1/messages");
  assert.equal(buildEndpoint("https://test.example/v1/chat/completions", "openai-completions", "m"), "https://test.example/v1/chat/completions");
});

async function serve(assertRequest: (request: IncomingMessage, body: Record<string, unknown>) => void, reply: unknown, run: (url: string) => Promise<void>) {
  let assertionError: unknown;
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    try { assertRequest(request, JSON.parse(raw)); } catch (error) { assertionError = error; }
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(reply));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
    if (assertionError) throw assertionError;
  } finally { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
}

const baseConnection = { apiKey: "test-key", model: "provider/test-model", label: "Test", maxTokens: 128000 };
const messages = [{ role: "system" as const, content: "解释材料" }, { role: "user" as const, content: "用户要求和执行记录" }];

test("Anthropic 实际 HTTP 请求采用独立 system、必填 max_tokens 和对应响应格式", async () => {
  await serve((request, body) => {
    assert.equal(request.url, "/v1/messages");
    assert.equal(request.headers["x-api-key"], "test-key");
    assert.equal(request.headers["anthropic-version"], "2023-06-01");
    assert.equal(body.system, "解释材料");
    assert.equal(body.max_tokens, 128000);
    assert.equal(body.model, baseConnection.model);
    assert.deepEqual(body.messages, [messages[1]]);
  }, { content: [{ type: "thinking", thinking: "PRIVATE" }, { type: "text", text: "已修复。" }], stop_reason: "end_turn" }, async (url) => {
    const connection: Connection = { ...baseConnection, api: "anthropic-messages", endpoint: buildEndpoint(url, "anthropic-messages", baseConnection.model) };
    assert.equal(await complete(connection, messages, new AbortController().signal, 1000), "已修复。");
  });
});

test("Gemini 实际 HTTP 请求采用 contents / systemInstruction，输出排除 thought", async () => {
  await serve((request, body) => {
    assert.equal(request.url, "/v1beta/models/provider/test-model:generateContent");
    assert.equal(request.headers["x-goog-api-key"], "test-key");
    assert.equal(request.headers.authorization, undefined);
    assert.deepEqual(body.systemInstruction, { parts: [{ text: "解释材料" }] });
    assert.deepEqual(body.contents, [{ role: "user", parts: [{ text: "用户要求和执行记录" }] }]);
    assert.equal(Object.hasOwn(body, "generationConfig"), false);
  }, { candidates: [{ content: { parts: [{ thought: true, text: "PRIVATE" }, { text: "已验证。" }] }, finishReason: "STOP" }] }, async (url) => {
    const connection: Connection = { ...baseConnection, api: "google-generative-ai", endpoint: buildEndpoint(url, "google-generative-ai", baseConnection.model) };
    assert.equal(await complete(connection, messages, new AbortController().signal, 1000), "已验证。");
  });
});

test("截断、拦截和仅含思考的响应不会被当作成功解释", () => {
  assert.throws(() => parseReply("anthropic-messages", { stop_reason: "max_tokens", content: [{ type: "text", text: "不完整" }] }), /截断/);
  assert.throws(() => parseReply("anthropic-messages", { content: [{ type: "thinking", thinking: "PRIVATE" }] }), /没有返回/);
  assert.throws(() => parseReply("google-generative-ai", { promptFeedback: { blockReason: "SAFETY" } }), /拦截/);
  assert.throws(() => parseReply("google-generative-ai", { candidates: [{ finishReason: "MAX_TOKENS" }] }), /截断/);
  assert.throws(() => parseReply("google-generative-ai", { candidates: [{ content: { parts: [{ thought: true, text: "PRIVATE" }] }, finishReason: "STOP" }] }), /没有返回/);
  assert.throws(() => parseReply("google-generative-ai", { error: { message: "SECRET_MUST_NOT_LEAK" } }), (error: Error) => !error.message.includes("SECRET"));
});

test("已有设置自动补齐协议默认值，自定义配置可选择三种协议", () => {
  assert.equal(preferences.schema.parse({}).api, "openai-completions");
  assert.equal(preferences.schema.parse({ source: "custom", api: "anthropic-messages" }).api, "anthropic-messages");
  assert.equal(preferences.schema.parse({ source: "custom", api: "google-generative-ai" }).api, "google-generative-ai");
});
