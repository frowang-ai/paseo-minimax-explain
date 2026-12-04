import { readInputUsage } from "./usage.ts";
import type { InputUsage } from "../shared/contracts.ts";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Preferences } from "../shared/contracts.ts";

export type Connection = { endpoint: string; apiKey: string; model: string; label: string };

export async function resolveConnection(settings: Preferences): Promise<Connection> {
  let baseUrl = settings.baseUrl;
  let apiKey = process.env[settings.apiKeyEnv] ?? "";
  let label = settings.model;
  if (settings.source === "pi") {
    let document;
    try {
      document = JSON.parse(await readFile(join(homedir(), ".pi", "agent", "models.json"), "utf8"));
    } catch {
      throw new Error("无法读取 Pi 的 models.json，请在插件设置中配置连接。 ");
    }
    const provider = document.providers?.[settings.piProvider];
    if (!provider) throw new Error(`Pi 中没有名为 ${settings.piProvider} 的服务。`);
    const model = provider.models?.find((entry: { id: string }) => entry.id === settings.model);
    // A gateway may expose more models than Pi's optional local model list.
    if ((model?.api ?? provider.api) !== "openai-completions") {
      throw new Error("此连接需要支持 OpenAI 格式的 chat/completions 接口。 ");
    }
    baseUrl = provider.baseUrl;
    const value = model?.apiKey ?? provider.apiKey;
    if (typeof value !== "string" || value.startsWith("!")) {
      throw new Error("Pi 密钥未配置或使用了命令引用；请改用环境变量或自定义连接。 ");
    }
    apiKey = process.env[value] ?? value;
    label = model?.name ?? settings.model;
  }
  if (!apiKey.trim()) throw new Error(`未找到 API 密钥，请配置 ${settings.apiKeyEnv}。`);
  const url = new URL(baseUrl);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("API 地址需要是无账号、查询参数和片段的 HTTP(S) 地址。 ");
  }
  return { endpoint: url.toString().replace(/\/$/, "") + "/chat/completions", apiKey, model: settings.model, label };
}

export class ModelError extends Error {}

export async function complete(
  connection: Connection,
  messages: { role: "system" | "user"; content: string }[],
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
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${connection.apiKey}` },
      body: JSON.stringify({ model: connection.model, messages, stream: false }),
      signal: request.signal,
      redirect: "error",
    });
  } catch {
    throw new ModelError(request.signal.aborted ? "解释模型请求已超时或中断，可以重试。" : "无法连接 解释模型服务，请检查连接设置。");
  }
  if (!response.ok) throw new ModelError(`解释模型请求失败（HTTP ${response.status}），请检查连接或稍后重试。`);
  let body;
  try { body = await response.json(); } catch { throw new ModelError("解释模型返回了无法解析的响应。 "); }
  onUsage?.(readInputUsage(body));
  const choice = body?.choices?.[0];
  if (choice?.finish_reason === "length") throw new ModelError("解释模型的回复超过长度限制，请重试。 ");
  const content = choice?.message?.content;
  const text = typeof content === "string" ? content : Array.isArray(content)
    ? content.filter((part) => part.type === "text").map((part) => part.text).join("\n") : "";
  const answer = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  if (!answer || /<think>/i.test(answer) || body?.error) throw new ModelError("解释模型没有返回可展示的解释，请重试。 ");
  return answer;
  } finally { clearTimeout(timer); signal.removeEventListener("abort", abort); }
}
