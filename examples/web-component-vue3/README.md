# Vue 3 compatibility demo

Run `pnpm --filter @za38.03/agent-ui-web-component-vue3-demo dev` from the workspace.
The predev step generates an independent React producer with local Plugin and bridge implementations, then publishes its ESM bundle into public/. There is no Web Component npm dependency. This Vue/Vite
application does not depend directly on React or use the React Vite plugin.
`AgentUIWrapper.vue` creates the element, assigns configuration, forwards three
CustomEvents, and removes its listeners/element on unmount. Replace the mock API
and mock attachment adapter with your Host APIs for deployment.

The mock default exercises reasoning and a tool response; the official embedded
preset also supplies Markdown, attachments, slash commands and quote context.
Locale/theme controls and deliberately hostile Host styles exercise both isolation
directions. Run `pnpm test:web-component` for the Chromium/Vue acceptance suite,
which also checks Slash, Quote, attachments, tools, history identity, errors and
unmount/remount. Compilation and browser acceptance are recorded separately.

The generated agent-ui/ project has its own dev command: with supported modern Node, run pnpm dev there to preview and watch builds that update the Vue Host. Its regular dev/build commands do not require Creator.
