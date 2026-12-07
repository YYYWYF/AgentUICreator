// 创建主题状态服务，读取和更新当前主题并通知订阅者。
import {createElement,type ComponentType,type ReactNode} from "react";
import {AgentUIRoot} from "../../../../public.js";
import { AGENT_UI_DEFAULT_THEME, isAgentUITheme, type AgentUITheme } from '../../../../public.js';
export interface AgentUIThemeService {
  Root?: ComponentType<{theme:string;children:ReactNode}>;
  getTheme(): AgentUITheme;
  setTheme(theme: AgentUITheme): void;
  subscribe(listener: () => void): () => void;
}

export function readAgentUITheme(value: unknown): AgentUITheme {
  return isAgentUITheme(value) ? value : AGENT_UI_DEFAULT_THEME;
}

function ThemeServiceRoot({theme,children}:{theme:string;children:ReactNode}) { return createElement(AgentUIRoot,{theme:readAgentUITheme(theme),children}); }

// 主题服务配置：设置初始主题，并在有效主题变化时通知界面。
export function createAgentUIThemeService(initialTheme: AgentUITheme = AGENT_UI_DEFAULT_THEME): AgentUIThemeService {
  let theme = readAgentUITheme(initialTheme);
  const listeners = new Set<() => void>();
  return {
    Root: ThemeServiceRoot,
    getTheme: () => theme,
    setTheme: (nextTheme) => {
      if (!isAgentUITheme(nextTheme) || theme === nextTheme) {
        return;
      }
      theme = nextTheme;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
