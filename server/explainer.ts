import type { PaseoApi } from "@getpaseo/client";
import type { PluginHookPayload, PluginSettings } from "@getpaseo/plugin/server";
import { enabledKey, explanationSchema, kind, preferences, supportsExplanations, type Explanation, type Preferences } from "../shared/contracts.ts";
import { buildContext, readTurn, shorten, systemPrompt } from "./context.ts";
import { complete, resolveConnection, type Connection } from "./connection.ts";

type Dependencies = {
  readSettings(): Promise<Preferences>;
  connect(settings: Preferences): Promise<Connection>;
  generate: typeof complete;
};

export function fitCard(data: Explanation): Explanation {
  const copy = { ...data };
  // Paseo limits each plugin row to 64 KiB, measured after JSON serialization.
  while (Buffer.byteLength(JSON.stringify(copy), "utf8") > 60000 && copy.original.length > 1000) {
    copy.original = shorten(copy.original, Math.floor(copy.original.length * 0.7));
    copy.originalTruncated = true;
  }
  if (Buffer.byteLength(JSON.stringify(copy), "utf8") > 60000) throw new Error("解释内容过长，无法保存，请重试。");
  return copy;
}

export async function readPreferences(settings: PluginSettings<typeof preferences.schema>) {
  const state = await settings.read();
  if (state.status !== "ready") throw new Error("插件设置无效，请在设置页恢复默认值。");
  return state.values;
}

export function createExplainer(dependencies: Dependencies) {
  const jobs = new Map<string, { controller: AbortController; promise: Promise<void> }>();
  const starts = new Map<string, Promise<{ turnId: string; status: "started" | "running" | "exists" }>>();
  let disposed = false;

  async function start(paseo: PaseoApi, input: { agentId: string; turnId?: string; force?: boolean }, automatic = false) {
    const requestKey = `${input.agentId}:${input.turnId ?? "latest"}`;
    const alreadyStarting = starts.get(requestKey);
    if (alreadyStarting) return alreadyStarting;
    const promise = prepare(paseo, input, automatic);
    starts.set(requestKey, promise);
    try { return await promise; } finally { starts.delete(requestKey); }
  }

  async function prepare(paseo: PaseoApi, input: { agentId: string; turnId?: string; force?: boolean }, automatic: boolean) {
    if (disposed) throw new Error("插件正在停止，请稍后重试。");
    const settings = await dependencies.readSettings();
    const handle = paseo.agents.ref(input.agentId);
    await handle.refresh();
    const agent = handle.current();
    if (!agent || agent.archivedAt) throw new Error("会话不存在或已归档。");
    if (!supportsExplanations(agent.provider)) throw new Error("请选择 Codex、Pi 或 Claude Code 会话。");
    if (automatic && (!settings.enabled || agent.metadata?.[enabledKey] === false || agent.background)) return { turnId: input.turnId ?? "", status: "exists" as const };
    if (agent.activeTurn && (!input.turnId || input.turnId === agent.activeTurn.turnId)) throw new Error("这一轮还在执行，请等本轮完成后再生成解释。");
    const turn = await readTurn(handle.timeline, input.turnId);
    const rowId = `explain:${turn.epoch}:${turn.turnId}`;
    const key = `${input.agentId}:${rowId}`;
    if (jobs.has(key)) return { turnId: turn.turnId, status: "running" as const };
    const existing = turn.nearby.some(({ item }) => {
      if (item.type !== "plugin" || item.kind !== kind || item.id !== rowId) return false;
      const parsed = explanationSchema.safeParse(item.data);
      return parsed.success && parsed.data.status === "ready";
    });
    if (existing && !input.force) return { turnId: turn.turnId, status: "exists" as const };
    const context = buildContext(turn.entries);
    const data: Explanation = fitCard({
      turnId: turn.turnId, epoch: turn.epoch, status: "pending", original: context.original,
      originalTruncated: false, explanation: "", model: settings.model, error: "",
      startedAt: new Date().toISOString(), completedAt: null, toolCount: context.toolCount, contextTruncated: false,
      sourceAt: turn.entries.findLast((entry) => entry.item.type === "assistant_message")?.timestamp,
    });
    const controller = new AbortController();
    const job = { controller, promise: Promise.resolve() };
    jobs.set(key, job);
    job.promise = (async () => {
      const publish = async () => {
        if (disposed || controller.signal.aborted) return;
        const latest = await handle.refresh();
        if (!latest || latest.agent.archivedAt) { controller.abort(); return; }
        const current = await handle.timeline.refetch({ direction: "tail", limit: 1 });
        if (current.error || current.epoch !== turn.epoch) { controller.abort(); return; }
        await handle.timeline.append({ type: "plugin", id: rowId, kind, version: 1, data: fitCard(data) });
      };
      try {
        await publish();
        if (disposed || controller.signal.aborted) return;
        const connection = await dependencies.connect(settings);
        data.model = connection.label;
        data.explanation = await dependencies.generate(connection, [
          { role: "system", content: `${systemPrompt}\n表达偏好：${settings.stylePrompt}` }, { role: "user", content: context.content },
        ], controller.signal, undefined, usage => { data.usage = usage; });
        data.status = "ready";
        data.completedAt = new Date().toISOString();
        await publish();
      } catch (error) {
        if (disposed || controller.signal.aborted) return;
        data.status = "error";
        data.explanation = "";
        data.error = error instanceof Error ? error.message : "生成解释失败，请重试。";
        data.completedAt = new Date().toISOString();
        try { await publish(); } catch { console.error("[minimax-explain] 无法保存解释卡片；原回复仍可查看。"); }
      } finally { if (jobs.get(key) === job) jobs.delete(key); }
    })();
    return { turnId: turn.turnId, status: "started" as const };
  }

  return {
    start,
    async afterTurn(event: PluginHookPayload<"agent.turn.after">, paseo: PaseoApi) {
      if (disposed || !supportsExplanations(event.agent.provider) || event.agent.background || event.agent.metadata[enabledKey] === false || event.outcome.kind !== "completed" || !event.turnId) return;
      try { await start(paseo, { agentId: event.agent.id, turnId: event.turnId }, true); }
      catch { console.error("[minimax-explain] 未能开始自动解释，可在本轮完成后使用 /explain 重试。"); }
    },
    async drain() { await Promise.allSettled([...jobs.values()].map((job) => job.promise)); },
    dispose() { disposed = true; for (const job of jobs.values()) job.controller.abort(); jobs.clear(); },
  };
}

export const defaultDependencies = { connect: resolveConnection, generate: complete };
