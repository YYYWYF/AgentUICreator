import { defineConfig, type PluginOption } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import connection from "./src/backend-connection.json";

export default defineConfig(async ({ command }) => {
  const plugins: PluginOption[] = [react(), tailwindcss()];
  if (command === "serve") {
    const creatorModule = "@za38.03/agent-ui-creator/dock/vite";
    const dock: unknown = await import(creatorModule).catch((error: unknown) => {
      if (error && typeof error === "object" && "code" in error && error.code === "ERR_MODULE_NOT_FOUND") return undefined;
      throw error;
    });
    if (dock && typeof dock === "object" && "createCreatorDockVitePlugin" in dock && typeof dock.createCreatorDockVitePlugin === "function") {
      const createDock = dock.createCreatorDockVitePlugin as () => PluginOption;
      plugins.push(createDock());
    }
  }
  const backend: { endpoint: string; origin?: string } = connection;
  // Cover both /chat-agui and the conversation routes beside it (/chat).
  const proxyPath = backend.endpoint.replace(/\/chat-agui$/, "/chat");
  return {
    plugins,
    build: { target: "chrome94", cssTarget: "chrome94" },
    server: {
      host: "127.0.0.1",
      ...(backend.origin ? { proxy: { [proxyPath]: { target: backend.origin, changeOrigin: true } } } : {}),
    },
  };
});
