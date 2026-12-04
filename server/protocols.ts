import type { ModelApi } from "../shared/contracts.ts";

export type Connection = {
  api: ModelApi;
  endpoint: string;
  apiKey: string;
  model: string;
  label: string;
  maxTokens: number;
};
export type Message = { role: "system" | "user"; content: string };
export class ModelError extends Error {}

export function buildEndpoint(baseUrl: string, api: ModelApi, model: string): string {
  let url: URL;
  try { url = new URL(baseUrl); } catch { throw new Error("API 基础地址不是有效的 URL。"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("API 地址需要是无账号、查询参数和片段的 HTTP(S) 地址。");
  }
  let path = url.pathname.replace(/\/+$/, "");
  if (api === "openai-completions") {
    if (!path.endsWith("/chat/completions")) path = (path || "/v1") + "/chat/completions";
  } else if (api === "anthropic-messages") {
    if (!path.endsWith("/messages")) path += path.endsWith("/v1") ? "/messages" : "/v1/messages";
  } else {
    // Accept the API root, a versioned base, or a full endpoint. Preserve gateway prefixes.
    path = path.replace(/\/models(?:\/.+:(?:streamGenerateContent|generateContent))?$/, "");
    if (!/\/v\d+(?:beta\d*|alpha\d*)?$/.test(path)) path += "/v1beta";
    const modelPath = model.replace(/^models\//, "").split("/").map(encodeURIComponent).join("/");
    path += `/models/${modelPath}:generateContent`;
  }
  url.pathname = path;
  return url.toString();
}

export function buildRequest(connection: Connection, messages: Message[]) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const system = messages.filter((message) => message.role === "system").map((message) => message.content).join("\n\n");
  const users = messages.filter((message) => message.role === "user");
  let body: Record<string, unknown>;
  switch (connection.api) {
    case "openai-completions":
      headers.Authorization = `Bearer ${connection.apiKey}`;
      body = { model: connection.model, messages, stream: false };
      break;
    case "anthropic-messages":
      headers["x-api-key"] = connection.apiKey;
      headers["anthropic-version"] = "2023-06-01";
      body = { model: connection.model, messages: users, max_tokens: connection.maxTokens, stream: false, ...(system ? { system } : {}) };
      break;
    case "google-generative-ai":
      headers["x-goog-api-key"] = connection.apiKey;
      body = {
        contents: users.map((message) => ({ role: "user", parts: [{ text: message.content }] })),
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      };
      break;
  }
  return { headers, body: JSON.stringify(body) };
}

type Part = { type?: string; text?: unknown; thought?: boolean };
type Reply = {
  error?: unknown;
  type?: string;
  choices?: { finish_reason?: string; message?: { content?: string | Part[] } }[];
  stop_reason?: string;
  content?: Part[];
  promptFeedback?: { blockReason?: string };
  candidates?: { finishReason?: string; content?: { parts?: Part[] } }[];
};

export function parseReply(api: ModelApi, body: unknown): string {
  const reply = body as Reply | null;
  const invalid = () => new ModelError("解释模型没有返回可展示的解释，请重试。");
  if (!reply || typeof reply !== "object" || reply.error || reply.type === "error") throw invalid();
  let text: string;
  switch (api) {
    case "openai-completions": {
      const choice = reply.choices?.[0];
      if (choice?.finish_reason === "length") throw new ModelError("解释模型的回复被服务端截断，请调整模型或输出设置后重试。");
      const content = choice?.message?.content;
      text = typeof content === "string" ? content : Array.isArray(content)
        ? content.filter((part) => part.type === "text" && typeof part.text === "string").map((part) => part.text).join("\n") : "";
      break;
    }
    case "anthropic-messages":
      if (reply.stop_reason === "max_tokens") throw new ModelError("解释模型的回复被截断，请调高 Anthropic 输出上限后重试。");
      if (reply.stop_reason === "tool_use") throw invalid();
      text = Array.isArray(reply.content) ? reply.content.filter((part) => part.type === "text" && typeof part.text === "string").map((part) => part.text).join("\n") : "";
      break;
    case "google-generative-ai": {
      if (reply.promptFeedback?.blockReason) throw new ModelError("Gemini 拦截了本次输入，没有返回解释。");
      const candidate = reply.candidates?.[0];
      if (candidate?.finishReason === "MAX_TOKENS") throw new ModelError("解释模型的回复被服务端截断，请调整模型后重试。");
      if (candidate?.finishReason && candidate.finishReason !== "STOP") throw new ModelError("Gemini 未正常完成回复，请检查模型或输入后重试。");
      const parts = candidate?.content?.parts;
      text = Array.isArray(parts) ? parts.filter((part) => part.thought !== true && typeof part.text === "string").map((part) => part.text).join("\n") : "";
      break;
    }
  }
  const answer = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  if (!answer || /<think>/i.test(answer)) throw invalid();
  return answer;
}
