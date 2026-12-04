import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useMutation } from "@tanstack/react-query";
import { useAgent, useSettings, useSubscription, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { copyText, Icon, Markdown } from "@getpaseo/plugin/client/ui";
import { enabledKey, explainMessage, preferences, supportsExplanations, type MessageResult } from "../shared/contracts.ts";

type Props = PluginTimelineItemProps<{ messageId?: string; text: string }>;

function MessageExplanation({ props, force, retry }: { props: Props; force: boolean; retry(): void }) {
  const { agentId, timestamp, item: { data }, theme: { colors } } = props;
  const [result, setResult] = useState<MessageResult | null>(null);
  const state = useSubscription(explainMessage, { agentId, ...data, sourceAt: timestamp.toISOString(), force }, setResult);
  const copy = useMutation({ mutationFn: (text: string) => copyText(text) });
  if (!result && state.status !== "error" && state.status !== "closed") {
    return <Text style={{ color: colors.foregroundMuted }}>正在解释…</Text>;
  }
  return <View style={{ gap: 8, borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: 12 }}>
    {result ? <Markdown>{result.explanation}</Markdown> : <Text accessibilityRole="alert" style={{ color: colors.foreground }}>
      {state.status === "error" ? state.error.message : "没有收到解释，请重试。"}
    </Text>}
    {result && <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{[
      result.model,
      result.usage?.input !== undefined && `输入 ${result.usage.input.toLocaleString()} token`,
      result.usage?.cached !== undefined && `缓存命中 ${result.usage.cached.toLocaleString()} token`,
      result.usage?.written !== undefined && `缓存写入 ${result.usage.written.toLocaleString()} token`,
    ].filter(Boolean).join(" · ")}</Text>}
    <View style={{ flexDirection: "row", gap: 16 }}>
      <Pressable accessibilityRole="button" onPress={retry} style={{ paddingVertical: 5 }}>
        <Text style={{ color: colors.accent }}>{result ? "重新生成" : "重试解释"}</Text>
      </Pressable>
      {result && <Pressable accessibilityRole="button" onPress={() => copy.mutate(result.explanation)} style={{ paddingVertical: 5 }}>
        <Text style={{ color: colors.accent }}>{copy.isSuccess ? "已复制" : "复制解释"}</Text>
      </Pressable>}
    </View>
    {copy.error && <Text accessibilityRole="alert" style={{ color: colors.foreground }}>{copy.error.message}</Text>}
  </View>;
}

function MessageButton({ props }: { props: Props }) {
  const [expanded, setExpanded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const color = props.theme.colors.foregroundMuted;
  return <View style={{ gap: 6 }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
      onPress={() => { setAttempt(0); setExpanded(!expanded); }}
      style={{ flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 5, paddingVertical: 5 }}>
      <Icon name="MessageSquareText" size={14} color={color} />
      <Text style={{ color, fontSize: 13 }}>{expanded ? "收起解释" : "通俗解释"}</Text>
    </Pressable>
    {expanded && <MessageExplanation key={attempt} props={props} force={attempt > 0} retry={() => setAttempt(value => value + 1)} />}
  </View>;
}

export function AssistantMessage(props: Props) {
  const settings = useSettings(preferences);
  const enabled = useAgent(props.agentId, agent => supportsExplanations(agent.provider) && agent.metadata[enabledKey] !== false);
  return <View style={{ gap: 4 }}>
    <Markdown>{props.item.data.text}</Markdown>
    {enabled && settings.status === "ready" && settings.values.enabled &&
      <MessageButton key={JSON.stringify([props.agentId, props.timestamp, props.item.data.messageId, props.item.data.text])} props={props} />}
  </View>;
}
