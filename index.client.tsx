import { useComposer, useSettings, type PluginClientContext } from "@getpaseo/plugin/client";
import { Toggle } from "@getpaseo/plugin/client/ui";
import { ExplanationCard } from "./client/explanation-card.tsx";
import { ExplanationSettings } from "./client/settings.tsx";
import { enabledKey, explainRpc, explanationSchema, kind, preferences, supportsExplanations } from "./shared/contracts.ts";

function ExplanationToggle() {
  const composer = useComposer();
  const settings = useSettings(preferences);
  if (!supportsExplanations(composer.agent.provider)) return null;
  return <Toggle title="通俗解释" icon="MessageSquareText"
    disabled={settings.status !== "ready" || !settings.values.enabled}
    value={settings.status === "ready" && settings.values.enabled && composer.agent.metadata[enabledKey] !== false}
    onValueChange={({ value }) => composer.setMetadata({ [enabledKey]: value })} />;
}

export default function contribute(client: PluginClientContext) {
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
