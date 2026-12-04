import type { PluginServerContext } from "@getpaseo/plugin/server";
import { connectionRpc, explainMessage, explainRpc, preferences, testConnectionRpc } from "./shared/contracts.ts";
import { complete, resolveConnection } from "./server/connection.ts";
import { createExplainer, defaultDependencies, readPreferences } from "./server/explainer.ts";
import { createMessageExplainer } from "./server/message.ts";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(preferences);
  const readSettings = () => readPreferences(settings);
  const dependencies = { ...defaultDependencies, readSettings };
  const explainer = createExplainer(dependencies);
  const shutdown = new AbortController();
  const message = createMessageExplainer(dependencies, shutdown.signal);
  server.handle(explainMessage, async (input, { paseo, push }) => { await push(await message(paseo, input)); });
  server.handle(explainRpc, (input, { paseo }) => explainer.start(paseo, input));
  server.handle(connectionRpc, async () => {
    try {
      const connection = await resolveConnection(await readSettings());
      return { configured: true, endpoint: connection.endpoint, model: connection.label, api: connection.api, error: "" };
    } catch (error) {
      return { configured: false, endpoint: "", model: "", api: null, error: error instanceof Error ? error.message : "连接未配置。" };
    }
  });
  server.handle(testConnectionRpc, async () => {
    const connection = await resolveConnection(await readSettings());
    const message = await complete(connection, [{ role: "user", content: "这是连通性测试，请只回复：连接成功。" }], shutdown.signal, 20000);
    return { message, model: connection.label };
  });
  return () => { shutdown.abort(); explainer.dispose(); };
}
