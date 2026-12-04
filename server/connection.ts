import { readFile } from "node:fs/promises";
import { readInputUsage } from "./usage.ts";
import type { InputUsage } from "../shared/contracts.ts";
import { homedir } from "node:os";
import { join } from "node:path";
import { apiSchema, type Preferences } from "../shared/contracts.ts";
import { buildEndpoint, buildRequest, parseReply, ModelError, type Connection, type Message } from "./protocols.ts";

export type { Connection } from "./protocols.ts";
export { ModelError } from "./protocols.ts";

export async function resolveConnection(settings: Preferences, modelsFile = join(homedir(), ".pi", "agent", "models.json")): Promise<Connection> {
  let baseUrl = settings.baseUrl;
  let apiKey = process.env[settings.apiKeyEnv] ?? "";
  let label = settings.model;
  let api: unknown = settings.api;
  let maxTokens = settings.anthropicMaxTokens;
  if (settings.source === "pi") {
    let document;
    try {
      document = JSON.parse(await readFile(modelsFile, "utf8"));
    } catch {
      throw new Error("无法读取 Pi 的 models.json，请在插件设置中配置连接。 ");
    }
    const provider = document.providers?.[settings.piProvider];
    if (!provider) throw new Error(`Pi 中没有名为 ${settings.piProvider} 的服务。`);
    const model = provider.models?.find((entry: { id: string }) => entry.id === settings.model);
    // A gateway may expose more models than Pi's optional local model list.
    const useGateway = model?.api != null && !apiSchema.safeParse(model.api).success && apiSchema.safeParse(provider.api).success;
    api = useGateway ? provider.api : model?.api ?? provider.api ?? settings.api;
    baseUrl = useGateway ? provider.baseUrl : model?.baseUrl ?? provider.baseUrl;
    if (Number.isSafeInteger(model?.maxTokens) && model.maxTokens > 0) maxTokens = model.maxTokens;
    const value = useGateway ? provider.apiKey : model?.apiKey ?? provider.apiKey;
    if (typeof value !== "string" || value.startsWith("!")) {
      throw new Error("Pi 密钥未配置或使用了命令引用；请改用环境变量或自定义连接。 ");
    }
    apiKey = process.env[value] ?? value;
    label = model?.name ?? settings.model;
  }
  if (!apiKey.trim()) throw new Error(`未找到 API 密钥，请配置 ${settings.apiKeyEnv}。`);
  const parsed = apiSchema.safeParse(api);
  if (!parsed.success) throw new Error("暂不支持此连接协议。请选择 OpenAI Chat Completions、Anthropic Messages 或 Gemini GenerateContent。");
  return { api: parsed.data, endpoint: buildEndpoint(baseUrl, parsed.data, settings.model), apiKey, model: settings.model, label, maxTokens };
}

export async function complete(
  connection: Connection,
  messages: Message[],
  signal: AbortSignal,
  timeoutMs = 120000,
  onUsage?: (usage: InputUsage) => void,
): Promise<string> {
  const request = new AbortController();
  const abort = () => request.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  const timer = setTimeout(abort, timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(connection.endpoint, {
        method: "POST",
        ...buildRequest(connection, messages),
        signal: request.signal,
        redirect: "error",
      });
    } catch {
      throw new ModelError(request.signal.aborted ? "解释模型请求已超时或中断，可以重试。" : "无法连接解释模型服务，请检查连接设置。");
    }
    if (!response.ok) throw new ModelError(`解释模型请求失败（HTTP ${response.status}），请检查连接或稍后重试。`);
    let body: unknown;
    try { body = await response.json(); } catch { throw new ModelError("解释模型返回了无法解析的响应。"); }
    onUsage?.(readInputUsage(body));
    return parseReply(connection.api, body);
  } finally { clearTimeout(timer); signal.removeEventListener("abort", abort); }
}
