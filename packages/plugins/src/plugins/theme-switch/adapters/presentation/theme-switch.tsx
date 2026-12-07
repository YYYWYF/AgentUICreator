// 读取主题服务，并提供主题切换控件。
import { useId, type ComponentProps, type ReactNode } from 'react';
import { useThemeSnapshot } from '../../../../plugin-support.js';
import {
  AGENT_UI_THEME_PRESETS,
  getAgentUIThemeColorScheme,
  isAgentUITheme,
  NativeSelect,
  NativeSelectOption,
  useLocale,
  type AgentUITheme,
} from '../../../../public.js';
export interface ThemeSwitchPluginProps extends Omit<ComponentProps<'section'>, 'children'> {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
  renderScopedSlot?: (name: string, scope: { kind: string; value: unknown }, fallback?: ReactNode) => ReactNode;
  service?:
    | { getTheme(): string; setTheme(theme: AgentUITheme): void; subscribe(listener: () => void): () => void }
    | undefined;
  theme?: AgentUITheme | undefined;
  onThemeChange?: ((theme: AgentUITheme) => void) | undefined;
  disabled?: boolean;
  selectProps?: Omit<ComponentProps<typeof NativeSelect>, 'children' | 'value' | 'defaultValue' | 'disabled'>;
  options?: readonly AgentUITheme[];
}
// 主题切换入口：读取当前主题并调用应用已有主题服务切换。
export function CanonicalThemeSwitchPlugin({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  service,
  theme: controlledTheme,
  onThemeChange,
  selectProps,
  disabled,
  options,
  ...rootProps
}: ThemeSwitchPluginProps) {
  const controlId = useId();
  const locale = useLocale('theme');
  const observedTheme = useThemeSnapshot(controlledTheme === undefined ? service : undefined);
  const theme = controlledTheme ?? observedTheme;
  const changeTheme = onThemeChange ?? (service ? (next: AgentUITheme) => service.setTheme(next) : undefined);
  if (!changeTheme) {
    return null;
  }
  const colorScheme = getAgentUIThemeColorScheme(theme);
  return (
    <section
      {...rootProps}
      aria-label={rootProps?.['aria-label'] ?? locale.settings}
      className={[
        'theme-switch-plugin agent-ui-conversation',
        colorScheme === 'dark' ? 'dark' : undefined,
        rootProps?.className,
      ]
        .filter(Boolean)
        .join(' ')}
      data-theme={theme}
      data-color-scheme={colorScheme}
      data-ui-plugin='theme-switch'
    >
      <NativeSelect
        disabled={disabled}
        aria-label={locale.settings}
        className='theme-switch-plugin-control'
        id={controlId}
        value={theme}
        {...selectProps}
        onChange={(event) => {
          selectProps?.onChange?.(event);
          if (event.defaultPrevented) {
            return;
          }
          const nextTheme = event.currentTarget.value;
          if (isAgentUITheme(nextTheme)) {
            changeTheme(nextTheme);
          }
        }}
      >
        {(options ?? Object.keys(AGENT_UI_THEME_PRESETS).filter(isAgentUITheme)).map((preset) => (
          <NativeSelectOption key={preset} value={preset}>
            {locale[preset]}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </section>
  );
}
