// 提供消息文本渲染器，将指令语法显示为行内标签；formatter 可自定义解析规则。
'use client';

import { memo } from 'react';
import type { TextMessagePartComponent } from '@assistant-ui/react';
import type { DirectiveFormatter } from '@assistant-ui/react';
import { defaultDirectiveFormatter } from '@assistant-ui/react';
import { createDirectiveText as createDirectiveTextBase, type CreateDirectiveTextOptions } from './directive-text';

export type { CreateDirectiveTextOptions, DirectiveTextFormatter, DirectiveTextSegment } from './directive-text';

/** 创建文本消息片段组件，将指令语法解析为行内标签。 */
export function createDirectiveText(
  formatter: DirectiveFormatter,
  options?: CreateDirectiveTextOptions,
): TextMessagePartComponent {
  return createDirectiveTextBase(formatter, options);
}

/** 将指令语法显示为行内标签的文本消息片段组件。 */
export const DirectiveText: TextMessagePartComponent = memo(createDirectiveTextBase(defaultDirectiveFormatter));
