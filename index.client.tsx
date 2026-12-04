import { useComposer, useSettings, type PluginClientContext } from "@getpaseo/plugin/client";
import { Toggle } from "@getpaseo/plugin/client/ui";
import { ExplanationCard } from "./client/explanation-card.tsx";
import { ExplanationSettings } from "./client/settings.tsx";
import { AssistantMessage } from "./client/assistant-message.tsx";
import { assistantMessageKind, assistantMessageSchema, enabledKey, explainRpc, explanationSchema, kind, messageResultSchema, preferences, savedMessageKind, supportsExplanations } from "./shared/contracts.ts";

function ExplanationToggle() {
  const composer = useComposer();
  const settings = useSettings(preferences);
  if (!supportsExplanations(composer.agent.provider)) return null;
  return <Toggle title="显示解释按钮" icon="MessageSquareText"
    disabled={settings.status !== "ready" || !settings.values.enabled}
    value={settings.status === "ready" && settings.values.enabled && composer.agent.metadata[enabledKey] !== false}
    onValueChange={({ value }) => composer.setMetadata({ [enabledKey]: value })} />;
}

export default function contribute(client: PluginClientContext) {
  client.addTimelineTransformer({ id: "message-button", query: { itemType: "assistant_message" },
    transform({ item, phase }) {
      if (phase !== "complete" || !item.text.trim()) return;
      const data: Record<string, string> = { text: item.text };
      if (item.messageId) data.messageId = item.messageId;
      return { items: [{ type: "plugin", kind: assistantMessageKind, version: 1, data }] };
    },
  });
  client.addTimelineRenderer({ kind: assistantMessageKind, version: 1, schema: assistantMessageSchema, Component: AssistantMessage });
  client.addTimelineRenderer({ kind: savedMessageKind, version: 1, schema: messageResultSchema, Component: () => null });
  client.addTimelineRenderer({ kind, version: 1, schema: explanationSchema, Component: ExplanationCard });
  client.addSettingsScreen({ id: "explanation", title: "对于GPT模型的通俗解释", icon: "MessageSquareText", Component: ExplanationSettings });
  client.addComposerItem({ id: "enabled", Component: ExplanationToggle });
  client.addSlashCommand({ name: "explain", description: "用通俗中文解释上一轮的执行结果", argumentHint: "", context: "agent",
    async onSubmit(context) { await context.rpc(explainRpc, { agentId: context.agent.id }); },
  });
  client.addCommandCenterItem({ id: "settings", title: "配置对于GPT模型的通俗解释", icon: "Settings", context: "global",
    onSelect({ openSettings }) { openSettings("explanation"); },
  });
  return () => {};
}
