export interface AgentUIConfig { endpoint?: string; locale?: "en-US" | "zh-CN"; theme?: "violet" | "light" | "dark"; threadId?: string }
export interface AgentUIElement extends HTMLElement { config: AgentUIConfig }
declare global { interface HTMLElementTagNameMap { 'agent-ui': AgentUIElement } }
export interface AgentUIEventDetails {
  "agent-ready": { threadId: string };
  "thread-change": { threadId: string };
  "theme-change": { theme: NonNullable<AgentUIConfig["theme"]> };
  "agent-error": { code: string; error: Error };
}
