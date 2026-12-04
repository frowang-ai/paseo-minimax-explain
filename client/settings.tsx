import { useState } from "react";
import { Text, View } from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRpc, useSettings, type PluginSurfaceProps, type SettingsState } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsSection, SettingsSelect, SettingsSwitch, TextInput } from "@getpaseo/plugin/client/ui";
import { apiLabels, connectionRpc, preferences, testConnectionRpc, type Preferences } from "../shared/contracts.ts";

type Ready = Extract<SettingsState<typeof preferences.schema>, { status: "ready" }>;

function Controls({ settings, theme, host }: { settings: Ready } & PluginSurfaceProps) {
  const [draft, setDraft] = useState(() => ({ values: settings.values, revision: settings.revision }));
  const inspect = useRpc(connectionRpc);
  const test = useRpc(testConnectionRpc);
  const connection = useQuery({ queryKey: ["minimax-connection", host.id, settings.revision], queryFn: () => inspect({}) });
  const check = useMutation({ mutationFn: () => test({}) });
  const save = useMutation({ mutationFn: async () => {
    if (await settings.save(draft.values, draft.revision)) { await settings.reload(); check.reset(); }
  } });
  const change = <K extends keyof Preferences>(key: K, value: Preferences[K]) => setDraft((old) => ({ ...old, values: { ...old.values, [key]: value } }));
  const style = { color: theme.colors.foreground, lineHeight: 22 };
  return <View style={{ gap: 20 }}>
    <SettingsSection title="对于GPT模型的通俗解释">
      <Text style={style}>Codex、Pi 或 Claude Code 完成本轮后，将本轮要求、执行记录和最终回复交给你配置的解释模型，生成通俗解释。原回复始终保留。</Text>
      <SettingsCard>
        <SettingsSwitch label="自动解释会话回复" value={draft.values.enabled} onValueChange={(value) => change("enabled", value)} />
        <SettingsSelect label="连接来源" value={draft.values.source} options={[{ label: "复用本机 Pi 配置", value: "pi" }, { label: "自定义 API", value: "custom" }]} onValueChange={(value) => change("source", value)} />
        {draft.values.source === "pi" ? <SettingsInput label="Pi 服务名称" initialValue={draft.values.piProvider} onChangeText={(value) => change("piProvider", value)} /> : <>
          <SettingsSelect label="接口协议" value={draft.values.api} options={[
            { label: apiLabels["openai-completions"], value: "openai-completions" },
            { label: apiLabels["anthropic-messages"], value: "anthropic-messages" },
            { label: apiLabels["google-generative-ai"], value: "google-generative-ai" },
          ]} onValueChange={(value) => change("api", value)} />
          <SettingsInput label="API 基础地址" hint={draft.values.api === "anthropic-messages" ? "例如 https://api.anthropic.com 或网关的 /v1 地址" : draft.values.api === "google-generative-ai" ? "例如 https://generativelanguage.googleapis.com/v1beta" : "例如 https://api.minimax.io/v1"} initialValue={draft.values.baseUrl} onChangeText={(value) => change("baseUrl", value)} />
          <SettingsInput label="密钥环境变量" hint="密钥从 Paseo 服务所在主机的环境变量读取。" initialValue={draft.values.apiKeyEnv} onChangeText={(value) => change("apiKeyEnv", value)} />
        </>}
        <SettingsInput label="模型 ID" initialValue={draft.values.model} onChangeText={(value) => change("model", value)} />
        {(draft.values.source === "custom" ? draft.values.api === "anthropic-messages" : connection.data?.api === "anthropic-messages") &&
          <SettingsInput label="Anthropic 输出上限（tokens）" hint="Anthropic 接口必填。复用 Pi 时优先使用模型的 maxTokens，未配置时才用此值。" initialValue={String(draft.values.anthropicMaxTokens)} onChangeText={(value) => change("anthropicMaxTokens", Number(value))} />}
        <View style={{ padding: 16, gap: 8 }}>
          <Text style={style}>解释提示词</Text>
          <TextInput
            accessibilityLabel="解释提示词"
            multiline
            value={draft.values.stylePrompt}
            onChangeText={(value) => change("stylePrompt", value)}
            style={{
              alignSelf: "stretch", height: 160, padding: 12, textAlignVertical: "top",
              color: theme.colors.foreground, backgroundColor: theme.colors.surface2,
              borderColor: theme.colors.border, borderWidth: 1, borderRadius: 8,
              fontSize: 15, lineHeight: 22,
            }}
          />
        </View>
        <SettingsAction label="保存后生效" actionLabel={settings.saving ? "正在保存…" : "保存设置"} disabled={settings.saving} onPress={() => save.mutate()} />
      </SettingsCard>
      {(settings.saveError || save.error) && <Text accessibilityRole="alert" style={style}>{settings.saveError || save.error?.message}</Text>}
    </SettingsSection>
    <SettingsSection title="连接状态">
      <Text style={style}>{connection.isPending ? "正在读取配置…" : connection.data?.configured ? `${connection.data.model}\n${connection.data.api ? apiLabels[connection.data.api] : ""}\n${connection.data.endpoint}` : connection.data?.error || connection.error?.message}</Text>
      <SettingsAction label="使用已保存的配置发送一条简短测试消息" actionLabel={check.isPending ? "正在测试…" : "测试连接"} disabled={check.isPending || !connection.data?.configured} onPress={() => check.mutate()} />
      {(check.data || check.error) && <Text accessibilityRole={check.error ? "alert" : undefined} style={style}>{check.error?.message || `${check.data?.model}：${check.data?.message}`}</Text>}
      <Text style={{ color: theme.colors.foregroundMuted, lineHeight: 20 }}>自动处理 Codex、Pi 和 Claude Code 的正常结束轮次。单个会话可在输入框旁关闭“通俗解释”，也可以用 /explain 手动生成。复用 Pi 时优先读取模型自己的协议和地址。</Text>
    </SettingsSection>
  </View>;
}

export function ExplanationSettings(props: PluginSurfaceProps) {
  const settings = useSettings(preferences);
  if (settings.status === "loading") return <Text style={{ color: props.theme.colors.foreground }}>正在加载设置…</Text>;
  if (settings.status !== "ready") return <SettingsSection title="设置暂时不可用">
    <Text style={{ color: props.theme.colors.foreground }}>{settings.error}</Text>
    <SettingsAction label="重新读取设置" actionLabel="重试" onPress={settings.reload} />
    {settings.status === "invalid" && <SettingsAction label="恢复插件默认设置" actionLabel="恢复默认" onPress={settings.reset} />}
  </SettingsSection>;
  return <Controls key={settings.revision} settings={settings} {...props} />;
}
