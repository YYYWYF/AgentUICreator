import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { browserCssPlugin, browserCssTarget } from "../../scripts/browser-css-compat.mjs";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  css: { postcss: { plugins: [browserCssPlugin()] } },
  build: {
    target: browserCssTarget,
    cssTarget: browserCssTarget,
    lib: { entry: "src/register.ts", name: "AgentUIWebComponent", formats: ["es"], fileName: () => "agent-ui.es.js" },
    // All React, assistant-ui, Runtime and official Plugin code is bundled.
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
