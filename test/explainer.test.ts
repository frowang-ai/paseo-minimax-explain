import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { PaseoApi, PaseoAgentTimelineHandle } from "@getpaseo/client";
import type { PluginHookPayload } from "@getpaseo/plugin/server";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { preferences, type Explanation } from "../shared/contracts.ts";
import { buildContext, readTurn, type Entry } from "../server/context.ts";
import { complete, type Connection } from "../server/connection.ts";
import { createExplainer, fitCard } from "../server/explainer.ts";

const connection: Connection = { api: "openai-completions", endpoint: "http://localhost/test", apiKey: "secret-value", model: "test-minimax", label: "MiniMax test", maxTokens: 32768 };
const settings = preferences.schema.parse({});
const entry = (item: AgentTimelineItem, seq: number, turnId = "turn-1"): Entry => ({
  item, turnId, provider: "codex", timestamp: "2026-12-04T00:00:00Z", seqStart: seq, seqEnd: seq,
  sourceSeqRanges: [{ startSeq: seq, endSeq: seq }], collapsed: [],
});
const entries: Entry[] = [
  entry({ type: "user_message", text: "修好导出错误，说明验证情况。" }, 1),
  entry({ type: "reasoning", text: "PRIVATE_REASONING_MUST_NOT_BE_SENT" }, 2),
  entry({ type: "assistant_message", text: "正在检查导出逻辑。" }, 3),
  entry({ type: "tool_call", callId: "tool-1", name: "test", status: "completed", error: null,
    detail: { type: "unknown", input: { api_key: "do-not-send-this", command: "npm test" }, output: "1 test passed" } }, 4),
  entry({ type: "assistant_message", text: "导出修复完成，1 项测试通过；尚未部署。" }, 5),
];

function page(items = entries, hasOlder = false) {
  return { entries: items, epoch: "epoch-1", error: null, staleCursor: false, hasOlder, startCursor: { epoch: "epoch-1", seq: items[0]?.seqStart ?? 1 } };
}

function setup(generate: typeof complete = async () => "导出已修好，测试通过，还没有部署。", prefs = settings) {
  const rows: { id: string; data: Explanation; kind: string; type: "plugin" }[] = [];
  const snapshot = { id: "agent-1", provider: "codex", archivedAt: null, activeTurn: null, metadata: {}, background: false };
  const handle = {
    refresh: async () => ({ agent: snapshot }), current: () => snapshot,
    timeline: {
      refetch: async () => page([...entries, ...rows.map((row, index) => entry({ ...row, version: 1, pluginId: "paseo-minimax-explain" }, 6 + index, ""))]),
      append: async (row: (typeof rows)[number]) => { rows.push(structuredClone(row)); },
    },
  };
  const paseo = { agents: { ref: () => handle } } as unknown as PaseoApi;
  const explainer = createExplainer({ readSettings: async () => prefs, connect: async () => connection, generate });
  return { rows, snapshot, paseo, explainer };
}

test("输入保留执行证据和最终回复，排除 reasoning、插件内容及常见密钥", () => {
  const context = buildContext(entries);
  assert.equal(context.original, "导出修复完成，1 项测试通过；尚未部署。");
  assert.equal(context.toolCount, 1);
  assert.match(context.content, /1 test passed/);
  assert.match(context.content, /尚未部署/);
  assert.doesNotMatch(context.content, /PRIVATE_REASONING|do-not-send-this/);
});

test("完整发送长用户要求、执行记录及最终回复", () => {
  const request = "要求".repeat(3000), log = "日志".repeat(30000), final = "结果".repeat(11000);
  const context = buildContext([entry({ type: "user_message", text: request }, 1),
    entry({ type: "assistant_message", text: log }, 2), entry({ type: "assistant_message", text: final }, 3)]);
  assert.deepEqual(JSON.parse(context.content), { 用户要求: request, 执行记录: "助手进展：" + log, 最终回复: final });
});

test("新一轮已开始时按 turnId 向前读取，不混入新一轮内容", async () => {
  const calls: unknown[] = [];
  const pages = [page([entry({ type: "assistant_message", text: "属于新一轮" }, 30, "turn-2")], true), page(entries)];
  const timeline = { refetch: async (options: unknown) => { calls.push(options); return pages.shift(); } } as unknown as PaseoAgentTimelineHandle;
  const result = await readTurn(timeline, "turn-1");
  assert.equal(result.turnId, "turn-1");
  assert.equal(result.entries.length, entries.length);
  assert.ok(result.entries.every((item) => item.turnId === "turn-1"));
  assert.equal((calls[1] as { direction: string }).direction, "before");
});

test("同轮并发触发只调用一次 MiniMax，先保存等待态，再保存合并结果", async () => {
  let calls = 0;
  const testbed = setup(async () => { calls++; return "已修好，测试通过，还没部署。"; });
  await Promise.all([testbed.explainer.start(testbed.paseo, { agentId: "agent-1" }), testbed.explainer.start(testbed.paseo, { agentId: "agent-1" })]);
  await testbed.explainer.drain();
  assert.equal(calls, 1);
  assert.deepEqual(testbed.rows.map((row) => row.data.status), ["pending", "ready"]);
  assert.equal(testbed.rows[0].id, testbed.rows[1].id);
  assert.equal(testbed.rows[1].data.original, "导出修复完成，1 项测试通过；尚未部署。");
  assert.equal((await testbed.explainer.start(testbed.paseo, { agentId: "agent-1" })).status, "exists");
  assert.equal(calls, 1);
});

test("使用已保存的解释风格，并在同次请求记录缓存用量", async () => {
  const prefs = { ...settings, stylePrompt: "先讲测试结果。" };
  const { explainer, paseo, rows } = setup(async (_connection, messages, _signal, _timeout, onUsage) => {
    assert.ok(messages[0].role === "system" && messages[0].content.includes(prefs.stylePrompt));
    onUsage?.({ input: 200, cached: 150 });
    return "测试已通过。";
  }, prefs);
  await explainer.start(paseo, { agentId: "agent-1" });
  await explainer.drain();
  assert.equal(rows.at(-1)?.data.status, "ready");
  assert.deepEqual(rows.at(-1)?.data.usage, { input: 200, cached: 150 });
});

test("模型失败保留原文，重试更新同一张卡片", async () => {
  let calls = 0;
  const testbed = setup(async () => { if (++calls === 1) throw new Error("服务暂时不可用"); return "修复通过测试，尚未部署。"; });
  await testbed.explainer.start(testbed.paseo, { agentId: "agent-1" });
  await testbed.explainer.drain();
  assert.equal(testbed.rows.at(-1)?.data.status, "error");
  assert.match(testbed.rows.at(-1)!.data.original, /尚未部署/);
  await testbed.explainer.start(testbed.paseo, { agentId: "agent-1", turnId: "turn-1", force: true });
  await testbed.explainer.drain();
  assert.equal(testbed.rows.at(-1)?.data.status, "ready");
  assert.equal(new Set(testbed.rows.map((row) => row.id)).size, 1);
});

test("失败、取消及其他 provider 不自动生成；会话开关也有效", async () => {
  let calls = 0;
  const testbed = setup(async () => { calls++; return "结果"; });
  const base: PluginHookPayload<"agent.turn.after"> = {
    agent: { id: "agent-1", provider: "codex", background: false, metadata: {}, workspaceId: null, parentAgentId: null, cwd: "/tmp", title: null },
    turnId: "turn-1", outcome: { kind: "completed" },
  };
  await testbed.explainer.afterTurn({ ...base, outcome: { kind: "failed", error: { message: "error" } } }, testbed.paseo);
  await testbed.explainer.afterTurn({ ...base, outcome: { kind: "canceled", reason: "stop" } }, testbed.paseo);
  await testbed.explainer.afterTurn({ ...base, agent: { ...base.agent, provider: "opencode" } }, testbed.paseo);
  await testbed.explainer.afterTurn({ ...base, agent: { ...base.agent, metadata: { "minimax-explain.enabled": false } } }, testbed.paseo);
  assert.equal(calls, 0);
  assert.equal(testbed.rows.length, 0);
  await testbed.explainer.afterTurn(base, testbed.paseo);
  await testbed.explainer.drain();
  assert.equal(calls, 1);
});

for (const provider of ["pi", "claude", "claude-tokenhub", "claude-magpie"]) {
  test(`${provider} 正常结束后生成解释，也能手动解释最近一轮`, async () => {
    const { explainer, paseo, snapshot, rows } = setup();
    snapshot.provider = provider;
    await explainer.afterTurn({
      agent: { ...snapshot, workspaceId: null, parentAgentId: null, cwd: "/tmp", title: null },
      turnId: "turn-1", outcome: { kind: "completed" },
    }, paseo);
    await explainer.drain();
    assert.equal(rows.at(-1)?.data.status, "ready");
    const manual = await explainer.start(paseo, { agentId: snapshot.id, force: true });
    assert.equal(manual.status, "started");
    await explainer.drain();
    assert.equal(rows.at(-1)?.data.status, "ready");
    assert.equal(rows[0].id, rows.at(-1)?.id);
  });
}

test("卸载后不再写入已返回的模型结果", async () => {
  let finish!: (text: string) => void;
  let started!: () => void;
  const running = new Promise<void>((resolve) => { started = resolve; });
  const testbed = setup(async () => { started(); return new Promise<string>((resolve) => { finish = resolve; }); });
  await testbed.explainer.start(testbed.paseo, { agentId: "agent-1" });
  await running;
  const done = testbed.explainer.drain();
  testbed.explainer.dispose();
  finish("迟到的结果");
  await done;
  assert.deepEqual(testbed.rows.map((row) => row.data.status), ["pending"]);
});

test("超长中文原文不会突破 Paseo 卡片的 64 KiB 限制", () => {
  const data: Explanation = { turnId: "t", epoch: "e", status: "ready", original: "长原文\n".repeat(40000), originalTruncated: false, explanation: "简短解释", model: "MiniMax", error: "", startedAt: "now", completedAt: null, toolCount: 1, contextTruncated: true };
  const result = fitCard(data);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 65536);
  assert.equal(result.originalTruncated, true);
  assert.equal(result.explanation, "简短解释");
});

test("真实 HTTP 路径能读回复；HTTP 错误不向 UI 泄露响应内容", async () => {
  let mode = "ok";
  const server = createServer(async (request, response) => {
    assert.equal(request.headers.authorization, "Bearer secret-value");
    let body = "";
    for await (const chunk of request) body += chunk;
    assert.equal(Object.hasOwn(JSON.parse(body), "max_tokens"), false);
    response.setHeader("Content-Type", "application/json");
    if (mode === "error") { response.writeHead(401); response.end('{"error":"SECRET_MUST_NOT_LEAK"}'); }
    else response.end(JSON.stringify({ choices: [{ message: { content: "<think>internal</think>连接成功" }, finish_reason: "stop" }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address() as { port: number };
    const target = { ...connection, endpoint: `http://127.0.0.1:${address.port}/chat/completions` };
    assert.equal(await complete(target, [{ role: "user", content: "test" }], new AbortController().signal, 1000), "连接成功");
    mode = "error";
    await assert.rejects(complete(target, [], new AbortController().signal, 1000), (error: Error) => /HTTP 401/.test(error.message) && !/SECRET/.test(error.message));
  } finally { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
});
