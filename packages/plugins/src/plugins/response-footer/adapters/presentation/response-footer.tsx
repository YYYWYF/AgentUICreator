// 回复底部区域的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
'use client';
import type { ComponentProps, ReactNode } from 'react';
import { ResponseActionBarRoot, ResponseBranchPicker } from '../../../../plugin-support.js';
export interface ConversationCanonicalResponseFooterProps extends Omit<ComponentProps<'div'>, 'children'> {
  /** 回复底部的操作按钮（如复制、重新生成、点赞/点踩、导出等）。 */
  actions?: ReactNode;
  /** 透传给操作栏容器的属性与样式。 */
  actionBarProps?: Omit<ComponentProps<typeof ResponseActionBarRoot>, 'children'>;
  /** 透传给回复版本切换器（如 1 / 2）的属性与样式。 */
  branchPickerProps?: Omit<ComponentProps<typeof ResponseBranchPicker>, 'children'>;
}
// 回复底部布局：左侧放置版本切换器，右侧放置操作按钮栏。
export function ConversationCanonicalResponseFooter({
  actions,
  actionBarProps,
  branchPickerProps,
  ...rootProps
}: ConversationCanonicalResponseFooterProps) {
  return (
    <div
      {...rootProps}
      className={['flex items-center', rootProps.className].filter(Boolean).join(' ')}
      data-ui-plugin='response-footer'
      data-slot='aui_assistant-response-footer-plugin'
    >
      <ResponseBranchPicker {...branchPickerProps} />
      <ResponseActionBarRoot {...actionBarProps}>{actions}</ResponseActionBarRoot>
    </div>
  );
}
