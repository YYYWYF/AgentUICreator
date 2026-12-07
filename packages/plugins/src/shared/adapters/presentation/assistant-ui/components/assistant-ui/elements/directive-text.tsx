// 按 formatter 解析消息文本并绘制指令标签；可配置各类指令的图标。
'use client';

import type { FC } from 'react';
import { Badge } from '../../ui/badge';

type IconComponent = FC<{ className?: string }>;

export type DirectiveTextSegment =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'mention';
      readonly type: string;
      readonly label: string;
      readonly id: string;
    };

export type DirectiveTextFormatter = {
  /** 将文本拆成普通文字与指令片段交替的序列。 */
  parse(text: string): readonly DirectiveTextSegment[];
};

export type CreateDirectiveTextOptions = {
  /** 按指令 type 查找对应的图标组件。 */
  iconMap?: Record<string, IconComponent>;
  /** iconMap 没有匹配类型时使用的默认图标。 */
  fallbackIcon?: IconComponent;
};

/** 创建文本组件，将指令语法解析并显示为行内标签。 */
export function createDirectiveText(
  formatter: DirectiveTextFormatter,
  options?: CreateDirectiveTextOptions,
): FC<{ text: string }> {
  const iconMap = options?.iconMap;
  const fallbackIcon = options?.fallbackIcon;

  const Component: FC<{ text: string }> = ({ text }) => {
    const segments = formatter.parse(text);

    if (segments.length === 1 && segments[0]!.kind === 'text') {
      return <>{text}</>;
    }

    return (
      <>
        {segments.map((seg, i) => {
          if (seg.kind === 'text') {
            return (
              <span data-agent-ui-owned='' key={i} className='whitespace-pre-wrap'>
                {seg.text}
              </span>
            );
          }

          const Icon = iconMap?.[seg.type] ?? fallbackIcon;
          return (
            <Badge
              key={i}
              variant='secondary'
              data-slot='directive-text-chip'
              data-directive-type={seg.type}
              data-directive-id={seg.id}
              aria-label={`${seg.type}: ${seg.label}`}
              className='aui-directive-chip items-baseline px-1.5 py-0.5 text-[13px] leading-none [&_svg]:self-center'
            >
              {Icon && <Icon />}
              {seg.label}
            </Badge>
          );
        })}
      </>
    );
  };
  Component.displayName = 'DirectiveText';
  return Component;
}
