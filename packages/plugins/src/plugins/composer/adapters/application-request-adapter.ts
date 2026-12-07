// 业务请求映射入口：将已选技能写入 forwardedProps.ctx.skill；按业务 API 调整这里。
import type { ComposerRequestAdapter } from '@za38.03/agent-ui-plugins';

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** 发送前请求参数组装：将已选技能写入 forwardedProps.ctx.skill。 */
export const requestAdapter: ComposerRequestAdapter = ({ request, pluginData, sources }) => {
  // 按来源插件查找已选技能，避免把其他插件提交的数据误当成技能。
  const owner = Object.keys(pluginData).find(owner => sources[owner]?.pluginId === 'skills');
  const value = record(owner === undefined ? undefined : pluginData[owner]);
  if (typeof value.id !== 'string' || !value.id.trim() || typeof value.label !== 'string' || !value.label.trim())
    return request;
  const skill = { id: value.id, label: value.label };
  const forwardedProps = record(request.forwardedProps);
  return {
    ...request,
    forwardedProps: {
      ...forwardedProps,
      ctx: { ...record(forwardedProps.ctx), skill },
    },
  };
};
