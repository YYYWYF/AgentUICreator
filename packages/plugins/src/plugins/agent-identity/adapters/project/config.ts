// 品牌配置入口：在这里设置名称、头像和说明；省略的值使用默认展示。
import type { AgentIdentityPluginProps } from '@za38.03/agent-ui-plugins';
/** Project brand overrides; omitted values use the shared locale and icon. */
export const agentIdentityConfig: Pick<AgentIdentityPluginProps, 'name' | 'logo' | 'description'> = {};
