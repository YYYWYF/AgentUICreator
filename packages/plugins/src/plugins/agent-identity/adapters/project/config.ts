// 品牌配置入口：在这里设置名称、头像和说明；省略的值使用默认展示。
import type { AgentIdentityPluginProps } from '@za38.03/agent-ui-plugins';
/** 项目品牌配置；未填写的值沿用共享语言文案和图标。 */
export const agentIdentityConfig: Pick<AgentIdentityPluginProps, 'name' | 'logo' | 'description'> = {};
