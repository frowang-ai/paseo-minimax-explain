# 对于GPT模型的通俗解释

Codex、Pi 或 Claude Code 在 Paseo 完成一轮工作后，由你选的模型根据用户要求、公开执行记录和最终回复，用简体中文解释做了什么、验证了什么、还有什么没完成。结果保存在原会话的卡片中，可收起整张卡片、单独展开原文、复制解释或重新生成。默认解释模型是 MiniMax M4，也可以使用支持 OpenAI Chat Completions、Anthropic Messages 或 Gemini GenerateContent 的文本模型。

源码独立于 Paseo 主程序；支持 Paseo 0.18.2 及以上版本。插件 ID 为 `paseo-minimax-explain`。

## 安装和首次配置

在 Paseo 的「设置 → 插件」启用插件，然后在工作区所在的 Paseo 服务主机上运行：

```sh
paseo plugin add git:frowang-ai/paseo-minimax-explain
```

打开「设置 → 插件 → 对于GPT模型的通俗解释」，选择连接来源。配置按 Paseo 服务主机保存。

| 连接来源 | 怎么填 |
| --- | --- |
| 复用本机 Pi 配置 | 填 Pi 中的服务名称和该服务接受的模型 ID。例如通过 Magpie 使用 M4，服务填 `magpie`，模型填 `minimax-code/MiniMax-M4`。 |
| 自定义 API | 无需安装 Pi 或 Magpie。选择接口协议，填写基础地址、账号可用的模型 ID，以及持有密钥的环境变量名。请让运行 Paseo 服务的进程能读取这个变量。插件会按所选协议拼接对应接口。 |

点「保存设置」，再点「测试连接」。测试使用已保存的配置，只发送一句测试文本。想试一张解释卡片，可以在已有完整回复的 Codex、Pi 或 Claude Code 会话中输入 `/explain`。

## 使用

- 支持 Paseo 中的 Codex、Pi 和 Claude Code 会话，包括 `claude-tokenhub` 与 `claude-magpie`。Pi 可以使用 GPT 或其他模型。设置里的「复用本机 Pi 配置」只为解释模型提供连接信息。
- 会话正常结束后自动生成解释，失败、取消及后台会话会跳过。
- 输入框旁的“通俗解释”控制本会话的自动解释。
- `/explain` 手动解释最近一个已完成轮次。执行中的轮次需要等结束后再用。
- 设置 → 插件 → 对于GPT模型的通俗解释：全局开关、连接来源、模型和连接测试。
- 原回复即时显示。解释模型返回后更新会话卡片，点标题行可收起或展开整张卡片。
- 卡片中的原文默认收起，点「展开原文」即可查看。解释失败时可点「重试解释」。插件重载会中止进行中的请求，原等待卡片可手动重试。

## 连接

默认读取 Paseo 服务主机的 `~/.pi/agent/models.json` 中的 `magpie` 服务地址及密钥，模型 ID 为 `minimax-code/MiniMax-M4`，通过本机 Magpie 的 MiniMax Code 通道调用 M4。模型自己的 `api`、`baseUrl`、`apiKey` 优先于 provider 的值；没有模型条目时可直接使用网关已提供的模型。

| Pi `api` / 自定义协议 | 基础地址示例 | 最终接口 |
| --- | --- | --- |
| `openai-completions` / OpenAI Chat Completions | `https://api.openai.com/v1` | `/v1/chat/completions` |
| `anthropic-messages` / Anthropic Messages | `https://api.anthropic.com` 或网关的 `/v1` 地址 | `/v1/messages` |
| `google-generative-ai` / Gemini GenerateContent | `https://generativelanguage.googleapis.com/v1beta` | `/v1beta/models/<model>:generateContent` |

基础地址可以包含反向代理路径。Anthropic 接受根地址、带 `/v1` 的地址或完整 `/v1/messages` 地址；Gemini 默认使用 `/v1beta`，也保留明确填写的 API 版本。Gemini 支持带 provider 前缀的网关模型 ID，以及 Google 的 `models/` 前缀。

自定义连接在设置中选择协议；复用 Pi 时自动读取模型配置。密钥支持直接值或环境变量引用，不执行 `!command` 密钥脚本。自定义 API 的密钥环境变量必须存在于 Paseo 服务进程中。

Anthropic 的 `max_tokens` 是协议必填字段：优先使用 Pi 模型的 `maxTokens`，没有配置时使用设置里的 Anthropic 输出上限，默认 32768。OpenAI 和 Gemini 请求不额外设置输出 token 上限。原有解释提示词不变。

三种响应分别读取 `choices[].message.content`、`content` 中的 text 块、`candidates[].content.parts` 中的文本；不展示 Anthropic thinking 块或 Gemini thought 块。截断、拦截、空响应会显示明确错误，保留原文并支持重试。

密钥由插件后端读取，不返回给客户端或写入会话卡片。设置页的“测试连接”会发出一条简短的真实模型请求。

## 发送和保存的内容

按 `turnId` 读取对应轮次；若用户已开始新一轮，向前分页定位原轮次，不混入其他轮次。发送用户要求、助手公开进展、工具调用及结果、任务状态、错误和最终回复。`reasoning` 项及其他插件卡片不发送。

插件按本轮时间线提供的长度发送用户要求、公开执行记录和最终回复。常见密钥字段和 Bearer 凭据会被遮盖，材料会发给配置的模型服务及其上游。模型服务的上下文窗口仍然适用。

新解释卡片显示该次请求的输入 token、缓存命中 token，以及服务返回的缓存写入 token。缓存命中字段缺失时显示「缓存命中未报告」。同一轮重新生成会显示最新一次请求的数据。

模型只做解释，不获得代码修改或工具执行能力。提示词要求保留测试结果、失败与不确定性，区分已完成、已验证和计划事项；转述仍应以 回复原文和执行证据为准。

解释和原文节选持久保存在 Paseo 时间线。完整原文仍在原会话中，合并卡片受 Paseo 的 64 KiB 限制；过长原文会明确标注节选。每个轮次使用固定卡片 ID，重试更新同一卡片。模型请求上限 120 秒；连接测试上限 20 秒。

## 开发与验证

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
paseo plugin install /absolute/path/to/paseo-minimax-explain
paseo plugin reload paseo-minimax-explain
paseo plugin logs paseo-minimax-explain
```

`server/context.ts` 读取本轮记录并整理输入；`server/connection.ts` 处理模型连接；`server/explainer.ts` 管理触发、并发去重和卡片保存。`client/` 使用 Paseo 的 Markdown 和 React Native 组件，`shared/contracts.ts` 定义设置及 RPC。

2026-12-04 验证：TypeScript 检查和 9 项测试通过，覆盖本轮隔离、输入节选、密钥脱敏、重复触发、失败重试、触发过滤、卸载取消、卡片大小和 HTTP 错误处理。在本机 Paseo 0.18.2 中调用真实 MiniMax，回放当前会话已完成轮次，约 7 秒返回；重试更新同一卡片，重载后结果仍存在。实际界面验证了原文展开、设置保存和连接测试，检查了宽屏、390px 窄屏与深色配色。自动结束事件的过滤与触发由测试覆盖；安装后新轮次的实时触发仍需以会话实际结束为准。

2026-12-04 协议扩展验证：Windows 和 WSL 均通过 TypeScript 检查及 20 项测试；两份已安装插件重载后处于 running。Windows 实际 M4 配置识别为 anthropic-messages，使用 /v1/messages 返回“连接成功”；WSL 原有 Chat Completions 连接也通过。Gemini 原生请求/响应通过本地 HTTP 模拟测试；当前配置的 Gemini 服务在原生请求中返回 HTTP 500，绕过插件直连其 Chat Completions 接口也返回 HTTP 500，因此尚未完成该服务的真实成功调用。
