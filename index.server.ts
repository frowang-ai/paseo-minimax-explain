import type { PluginServerContext } from "@getpaseo/plugin/server";
import { connectionRpc, explainRpc, preferences, testConnectionRpc } from "./shared/contracts.ts";
import { complete, resolveConnection } from "./server/connection.ts";
import { createExplainer, defaultDependencies, readPreferences } from "./server/explainer.ts";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(preferences);
  const readSettings = () => readPreferences(settings);
  const explainer = createExplainer({ ...defaultDependencies, readSettings });
  const shutdown = new AbortController();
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
  const removeHook = server.addHook("agent.turn.after", async (event, { paseo }) => {
    await explainer.afterTurn(event, paseo);
  });
  return () => { shutdown.abort(); removeHook(); explainer.dispose(); };
}
