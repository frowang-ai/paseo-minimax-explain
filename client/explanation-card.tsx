import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useMutation } from "@tanstack/react-query";
import { useRpc, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon, Markdown, copyText } from "@getpaseo/plugin/client/ui";
import { explainRpc, type Explanation } from "../shared/contracts.ts";

export function ExplanationCard({ agentId, item: { data }, theme, layout }: PluginTimelineItemProps<Explanation>) {
  const [collapsed, setCollapsed] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const run = useRpc(explainRpc);
  const retry = useMutation({ mutationFn: () => run({ agentId, turnId: data.turnId, force: true }) });
  const copy = useMutation({ mutationFn: () => copyText(data.explanation) });
  const color = theme.colors;
  const textStyle = { color: color.foreground, lineHeight: 22 };
  const muted = { color: color.foregroundMuted, fontSize: 12 };
  return (
    <View style={{ backgroundColor: color.surface1, borderColor: color.border, borderWidth: 1, borderRadius: 12, padding: layout.compact ? 12 : 18, gap: 12 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={collapsed ? "展开解释卡片" : "收起解释卡片"}
        accessibilityState={{ expanded: !collapsed }} onPress={() => setCollapsed(value => !value)}
        style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 32 }}>
        <Text style={{ ...textStyle, fontWeight: "600", fontSize: 16 }}>通俗解释</Text>
        <Icon name={collapsed ? "ChevronDown" : "ChevronUp"} size={18} color={color.foregroundMuted} />
      </Pressable>
      {!collapsed && <>
        {data.sourceAt && <Text style={muted}>对应回复：{new Date(data.sourceAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</Text>}
        {data.status === "ready" ? <Markdown>{data.explanation}</Markdown> : (
          <Text accessibilityRole={data.status === "error" ? "alert" : undefined} style={textStyle}>
            {data.status === "pending" ? "正在根据本轮执行记录整理解释… 回复原文可在下方展开。" : data.error}
          </Text>
        )}
        <Text style={muted}>{data.model} · 参考了 {data.toolCount} 次工具调用{data.contextTruncated ? " · 较长材料已省略部分内容" : ""}</Text>
        {data.usage && <Text style={muted}>{[
          data.usage.input !== undefined && `输入 ${data.usage.input.toLocaleString()} token`,
          data.usage.cached === undefined ? "缓存命中未报告" : `缓存命中 ${data.usage.cached.toLocaleString()} token`,
          data.usage.written !== undefined && `缓存写入 ${data.usage.written.toLocaleString()} token`,
        ].filter(Boolean).join(" · ")}</Text>}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: showOriginal }} onPress={() => setShowOriginal(value => !value)} style={{ paddingVertical: 6 }}>
            <Text style={{ color: color.accent }}>{showOriginal ? "收起原文" : "展开原文"}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={retry.isPending} onPress={() => retry.mutate()} style={{ paddingVertical: 6 }}>
            <Text style={{ color: color.accent }}>{retry.isPending ? "正在提交…" : data.status === "ready" ? "重新生成" : "重试解释"}</Text>
          </Pressable>
          {data.status === "ready" && <Pressable accessibilityRole="button" onPress={() => copy.mutate()} style={{ paddingVertical: 6 }}>
            <Text style={{ color: color.accent }}>{copy.isSuccess ? "已复制" : "复制解释"}</Text>
          </Pressable>}
        </View>
        {(retry.error || copy.error) && <Text accessibilityRole="alert" style={textStyle}>{(retry.error || copy.error)?.message}</Text>}
        {showOriginal && <View style={{ borderTopColor: color.border, borderTopWidth: 1, paddingTop: 12, gap: 8 }}>
          <Text style={{ ...textStyle, fontWeight: "600" }}>回复原文</Text>
          <Markdown>{data.original}</Markdown>
          {data.originalTruncated && <Text style={muted}>原文较长，此处展示节选；完整原文保留在会话中。</Text>}
        </View>}
      </>}
    </View>
  );
}
