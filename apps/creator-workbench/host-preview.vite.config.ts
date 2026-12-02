import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { defineConfig, mergeConfig } from "vite";
import { createCreatorHostPreviewPlugin } from "@za38.03/agent-ui-creator/host-preview/vite";
import { createCreatorDockVitePlugin } from "@za38.03/agent-ui-creator/dock/vite";
import hostConfig from "../../examples/creator-host-sandbox/vite.config";
import { developmentCachePlugin, developmentReloadPlugin } from "./dev";

// Creator integrations belong only to this development overlay.
export default defineConfig(async env => {
  const config = typeof hostConfig === "function" ? await hostConfig(env) : await hostConfig;
  // Workbench preview history comes from Creator, rather than the standalone Mock.
  const previewConfig = { ...config, plugins: config.plugins?.filter(plugin =>
    (plugin as { name?: string })?.name !== "agent-ui-mock-conversation-api") };
  const debugAssistantUIEntry = createRequire(new URL("../../packages/runtime/package.json", import.meta.url)).resolve("@assistant-ui/react");
  return mergeConfig(previewConfig, {
    root: fileURLToPath(new URL("../../examples/creator-host-sandbox", import.meta.url)),
    optimizeDeps: { include: ["react", "react-dom/client", "@za38.03/agent-ui-creator > html-to-image", "@agent-ui-debug/assistant-ui"] },
    resolve: { dedupe: ["react", "react-dom"], alias: { "@agent-ui-debug/assistant-ui": debugAssistantUIEntry } },
    plugins: [
      {
        name: "agent-ui-debug-thread-messages",
        apply: "serve",
        enforce: "pre",
        transform(source: string, id: string) {
          const shellPath = fileURLToPath(new URL("../../examples/creator-host-sandbox/src/agent-ui/application/shell/PlatformShell.tsx", import.meta.url));
          if (id.split("?")[0]?.replaceAll("\\", "/") !== shellPath.replaceAll("\\", "/")) return;
          return `import { useAui as useDebugAui } from '@agent-ui-debug/assistant-ui';
import { useEffect as useDebugEffect } from 'react';
${source.replace(
  "export function PlatformShell({ children, surfaceRef }: PlatformShellProps) {",
  `export function PlatformShell({ children, surfaceRef }: PlatformShellProps) {
  const aui = useDebugAui();
  const runtime = aui.threads.__internal_getAssistantRuntime?.();
  useDebugEffect(() => {
    if (!runtime) return;
    const printMessages = () => console.log('runtime.thread.getState().messages', runtime.thread.getState().messages);
    printMessages();
    return runtime.thread.subscribe(printMessages);
  }, [runtime]);`,
)}`;
        },
      },
      developmentCachePlugin(fileURLToPath(new URL("../..", import.meta.url)), "host-preview"),
      developmentReloadPlugin(fileURLToPath(new URL("../..", import.meta.url))),
      createCreatorHostPreviewPlugin(),
      createCreatorDockVitePlugin({ creatorUrl: process.env.VITE_CREATOR_DOCK_URL || "http://127.0.0.1:5174", locale: "zh-CN" }),
    ],
  });
});
