# 对于GPT模型的通俗解释

Codex、Pi 或 Claude Code 在 Paseo 完成一轮工作后，由你选的模型根据用户要求、公开执行记录和最终回复，用简体中文解释做了什么、验证了什么、还有什么没完成。结果保存在原会话的卡片中，可收起整张卡片、单独展开原文、复制解释或重新生成。默认解释模型是 MiniMax M4，也可以换成其他支持 OpenAI Chat Completions 的文本模型。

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
| 自定义 API | 无需安装 Pi 或 Magpie。填服务商提供的基础地址（例如 `https://api.openai.com/v1`）、账号可用的聊天模型 ID，以及持有密钥的环境变量名（例如 `OPENAI_API_KEY`）。请让运行 Paseo 服务的进程能读取这个变量。插件会在基础地址后加上 `/chat/completions`。 |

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

默认读取 Paseo 服务主机的 `~/.pi/agent/models.json` 中的 `magpie` 服务地址及密钥，模型 ID 为 `minimax-code/MiniMax-M4`，通过本机 Magpie 的 MiniMax Code 通道调用 M4。模型不必出现在 Pi 的本地模型列表中，只要 Magpie 提供该模型即可。

在另一台主机上使用时，可以更改 Pi 服务名与模型 ID，或选择自定义 API，填写 OpenAI 兼容的 API 基础地址、模型 ID，以及保存密钥的环境变量名。环境变量必须存在于 Paseo 服务进程中。Pi 配置只支持 `openai-completions`、直接密钥或环境变量引用，不执行 `!command` 密钥脚本。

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
