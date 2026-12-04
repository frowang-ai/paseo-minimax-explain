import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const kind = "minimax-explanation";
export const assistantMessageKind = "minimax-explain-message";
export const savedMessageKind = "minimax-message-result";
export const enabledKey = "minimax-explain.enabled";

export const apiSchema = z.enum(["openai-completions", "anthropic-messages", "google-generative-ai"]);
export type ModelApi = z.output<typeof apiSchema>;
export const apiLabels: Record<ModelApi, string> = {
  "openai-completions": "OpenAI Chat Completions",
  "anthropic-messages": "Anthropic Messages",
  "google-generative-ai": "Gemini GenerateContent",
};

export function supportsExplanations(provider: string | null) {
  return provider !== null && ["codex", "pi", "claude", "claude-tokenhub", "claude-magpie"].includes(provider);
}

export const preferences = defineSettings({
  id: "explanation",
  scope: "host",
  version: 1,
  schema: z.object({
    enabled: z.boolean().default(true),
    source: z.enum(["pi", "custom"]).default("pi"),
    api: apiSchema.default("openai-completions"),
    anthropicMaxTokens: z.number().int().positive().default(32768),
    piProvider: z.string().trim().min(1).default("magpie"),
    model: z.string().trim().min(1).default("minimax-code/MiniMax-M4"),
    stylePrompt: z.string().trim().default("像跟朋友聊天一样，用简短自然的中文直接回答用户最关心的事。先说结果，需要时再说对用户有什么影响、还有什么没好。不要写工程汇报，不列文件、命令、日志或测试数量；把必要的技术细节换成用户能看到或能做的事。能用一句话说清就只说一句，不加标题、套话或原文。"),
    baseUrl: z.string().trim().url().default("https://api.minimax.io/v1"),
    apiKeyEnv: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).default("MINIMAX_API_KEY"),
  }),
});
export type Preferences = z.output<typeof preferences.schema>;

const count = z.number().int().nonnegative().optional();
const usageSchema = z.object({ input: count, cached: count, written: count });
export type InputUsage = z.output<typeof usageSchema>;

export const explanationSchema = z.object({
  turnId: z.string(),
  epoch: z.string(),
  status: z.enum(["pending", "ready", "error"]),
  original: z.string(),
  originalTruncated: z.boolean(),
  explanation: z.string(),
  model: z.string(),
  error: z.string(),
  startedAt: z.string(),
  sourceAt: z.string().optional(),
  completedAt: z.string().nullable(),
  toolCount: z.number(),
  contextTruncated: z.boolean(),
  usage: usageSchema.optional(),
});
export type Explanation = z.output<typeof explanationSchema>;

export const assistantMessageSchema = z.object({
  text: z.string().min(1),
  messageId: z.string().optional(),
});

export const messageResultSchema = z.object({ explanation: z.string(), model: z.string(), usage: usageSchema.optional() });
export type MessageResult = z.output<typeof messageResultSchema>;
export const explainMessage = defineSubscription({
  name: "explanation.message",
  input: assistantMessageSchema.extend({ agentId: z.string(), sourceAt: z.string().datetime(), force: z.boolean().default(false) }),
  event: messageResultSchema,
});

export const explainRpc = defineRpc({
  name: "explanation.run",
  input: z.object({ agentId: z.string(), turnId: z.string().optional(), force: z.boolean().default(false) }),
  output: z.object({ turnId: z.string(), status: z.enum(["started", "running", "exists"]) }),
});
export const connectionRpc = defineRpc({
  name: "connection.inspect",
  input: z.object({}),
  output: z.object({ configured: z.boolean(), endpoint: z.string(), model: z.string(), api: apiSchema.nullable(), error: z.string() }),
});
export const testConnectionRpc = defineRpc({
  name: "connection.test",
  input: z.object({}),
  output: z.object({ message: z.string(), model: z.string() }),
});
