// Agent 名称与头像的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { BotIcon as Bot } from '../../../../plugin-support.js';
import { useLocale, useLocaleCode } from '../../../../public.js';
// 品牌区可配置项：可自定义应用名称、副标题描述、图标与点击行为。
export interface AgentIdentityPluginProps extends Omit<ComponentProps<'div'>, 'children' | 'title'> {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
  renderScopedSlot?: (name: string, scope: { kind: string; value: unknown }, fallback?: ReactNode) => ReactNode;
  name?: string | Partial<Record<'en-US' | 'zh-CN', string>>;
  logo?: string;
  description?: string;
  logoProps?: Omit<ComponentProps<'img'>, 'src' | 'children'>;
  classNames?: Partial<Record<'name' | 'description', string>>;
  styles?: Partial<Record<'name' | 'description', CSSProperties>>;
}
// 品牌标识组件：在侧栏顶部或头部展示应用 Logo、名称与描述。
export function CanonicalAgentIdentityPlugin({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  name: configuredName,
  logo,
  description,
  logoProps,
  classNames,
  styles,
  ...rootProps
}: AgentIdentityPluginProps) {
  const messages = useLocale('agentIdentity');
  const locale = useLocaleCode();
  const name = typeof configuredName === 'string' ? configuredName : configuredName?.[locale] || messages.name;
  return (
    <div
      {...rootProps}
      className={['agent-identity-plugin', rootProps.className].filter(Boolean).join(' ')}
      role={rootProps.role ?? 'group'}
      aria-label={rootProps['aria-label'] ?? name}
      title={name}
      data-ui-plugin='agent-identity'
    >
      <div className='agent-identity-content'>
        <div className='agent-identity-logo'>
          {logo ? <img src={logo} alt='' {...logoProps} /> : <Bot aria-hidden='true' />}
        </div>
        <div className='agent-identity-heading'>
          <span className={['agent-identity-name', classNames?.name].filter(Boolean).join(' ')} style={styles?.name}>
            {name}
          </span>
          {description && (
            <span
              className={['agent-identity-description', classNames?.description].filter(Boolean).join(' ')}
              style={styles?.description}
            >
              {description}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
