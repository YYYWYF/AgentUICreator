// 组合输入触发菜单的分类、条目和空状态；支持传入子内容与图标。
'use client';

import { useLocale } from '../../../../../../locale.js';

import { memo, useRef, type ComponentPropsWithoutRef, type FC, type ReactNode } from 'react';
import {
  ComposerPrimitive,
  defaultDirectiveFormatter,
  type DirectiveFormatter,
  type TriggerItem,
} from '@assistant-ui/react';
import { ChevronLeftIcon, ChevronRightIcon, SparklesIcon } from 'lucide-react';
import { cn } from '../../../../../vendor-generated/assistant-ui/lib/utils.js';

type IconComponent = FC<{ className?: string; 'data-slot'?: string }>;

type DirectiveBehaviorProps = {
  /** 将选中条目转换为输入框中的指令文字。 */
  formatter?: DirectiveFormatter | undefined;
  /** 指令文字插入输入框后触发。 */
  onInserted?: ((item: TriggerItem) => void) | undefined;
};

type ActionBehaviorProps = {
  /** removeOnExecute 为 false 时，将操作记录转换为保留在输入框中的标签。 */
  formatter?: DirectiveFormatter | undefined;
  /** 选择条目时立即触发，并传入该条目。 */
  onExecute: (item: TriggerItem) => void;
  /** 为 true 时，执行后移除输入框中的触发文字。@default false */
  removeOnExecute?: boolean | undefined;
};

type ComposerTriggerPopoverBaseProps = Omit<
  ComponentPropsWithoutRef<typeof ComposerPrimitive.TriggerPopover>,
  'children'
> & {
  /** 图标名称与组件的对应表；条目按 item.metadata?.icon 查找，分类按 id 查找。 */
  children?: ReactNode;
  iconMap?: Record<string, IconComponent>;
  /** iconMap 没有匹配项时使用的默认图标。 */
  fallbackIcon?: IconComponent;
  /** 返回按钮文案；默认使用统一语言层的返回文案。 */
  backLabel?: string;
  /** 没有可用分类时显示的文案。 */
  emptyCategoriesLabel?: string;
  /** 没有匹配条目时显示的文案。 */
  emptyItemsLabel?: string;
  /** 异步读取条目时显示的加载文案。 */
  loadingLabel?: string;
};

type ComposerTriggerPopoverProps = ComposerTriggerPopoverBaseProps &
  (
    | {
        /** 指令模式：选择后向输入框插入标签。 */
        directive: DirectiveBehaviorProps;
        action?: never;
      }
    | {
        /** 操作模式：选择后执行回调。 */
        action: ActionBehaviorProps;
        directive?: never;
      }
  );

function resolveIcon(
  iconKey: string | undefined,
  iconMap: Record<string, IconComponent> | undefined,
  fallback: IconComponent,
): IconComponent {
  if (iconKey && iconMap?.[iconKey]) return iconMap[iconKey]!;
  return fallback;
}

type CategoriesProps = {
  iconMap: Record<string, IconComponent> | undefined;
  fallbackIcon: IconComponent;
  emptyLabel: string;
};

// 一级分类菜单列表：渲染分类图标与名称。
const Categories: FC<CategoriesProps> = ({ iconMap, fallbackIcon, emptyLabel }) => (
  <ComposerPrimitive.TriggerPopoverCategories>
    {(categories) => (
      <div data-agent-ui-owned='' data-slot='composer-trigger-popover-categories' className='flex flex-col py-1'>
        {categories.map((cat) => {
          const Icon = resolveIcon(cat.id, iconMap, fallbackIcon);
          return (
            <ComposerPrimitive.TriggerPopoverCategoryItem
              data-agent-ui-owned=''
              key={cat.id}
              categoryId={cat.id}
              data-slot='composer-trigger-popover-category-item'
              className='hover:bg-accent focus:bg-accent data-[highlighted]:bg-accent flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm transition-colors outline-none'
            >
              <span data-agent-ui-owned='' className='flex items-center gap-2'>
                <Icon
                  data-agent-ui-owned=''
                  data-slot='composer-trigger-popover-icon'
                  className='text-muted-foreground size-4'
                />
                {cat.label}
              </span>
              <ChevronRightIcon className='text-muted-foreground size-4' />
            </ComposerPrimitive.TriggerPopoverCategoryItem>
          );
        })}
        {categories.length === 0 && (
          <div
            data-agent-ui-owned=''
            data-slot='composer-trigger-popover-empty'
            className='text-muted-foreground px-3 py-2 text-sm'
          >
            {emptyLabel}
          </div>
        )}
      </div>
    )}
  </ComposerPrimitive.TriggerPopoverCategories>
);

type ItemsProps = {
  iconMap: Record<string, IconComponent> | undefined;
  fallbackIcon: IconComponent;
  backLabel: string;
  emptyLabel: string;
  loadingLabel: string;
  isLoading: boolean;
};

// 候选项列表：渲染可选项图标、标题、描述、加载中与空状态。
const Items: FC<ItemsProps> = ({ iconMap, fallbackIcon, backLabel, emptyLabel, loadingLabel, isLoading }) => {
  const messages = useLocale('triggers');
  return (
    <ComposerPrimitive.TriggerPopoverItems aria-label={messages.items}>
      {(items) => (
        <div data-agent-ui-owned='' data-slot='composer-trigger-popover-items' className='flex flex-col'>
          <ComposerPrimitive.TriggerPopoverBack
            data-agent-ui-owned=''
            data-slot='composer-trigger-popover-back'
            className='text-muted-foreground hover:bg-accent flex cursor-pointer items-center gap-1.5 border-b px-3 py-2 text-xs tracking-wide uppercase transition-colors'
          >
            <ChevronLeftIcon className='size-3.5' />
            {backLabel}
          </ComposerPrimitive.TriggerPopoverBack>

          <div data-agent-ui-owned='' data-slot='composer-trigger-popover-item-list' className='py-1'>
            {items.map((item, index) => {
              const iconKey = typeof item.metadata?.icon === 'string' ? item.metadata.icon : undefined;
              const Icon = resolveIcon(iconKey, iconMap, fallbackIcon);
              return (
                <ComposerPrimitive.TriggerPopoverItem
                  data-agent-ui-owned=''
                  key={item.id}
                  data-slot='composer-trigger-popover-item'
                  item={item}
                  index={index}
                  className='hover:bg-accent focus:bg-accent data-[highlighted]:bg-accent flex w-full cursor-pointer flex-col items-start gap-0.5 px-3 py-2 text-start transition-colors outline-none'
                >
                  <span data-agent-ui-owned='' className='flex items-center gap-2 text-sm font-medium'>
                    <Icon
                      data-agent-ui-owned=''
                      data-slot='composer-trigger-popover-icon'
                      className='text-primary size-3.5'
                    />
                    {item.label}
                  </span>
                  {item.description && (
                    <span data-agent-ui-owned='' className='text-muted-foreground ms-5.5 text-xs leading-tight'>
                      {item.description}
                    </span>
                  )}
                </ComposerPrimitive.TriggerPopoverItem>
              );
            })}
            {items.length === 0 && (
              <div
                data-agent-ui-owned=''
                data-slot='composer-trigger-popover-empty'
                className='text-muted-foreground px-3 py-2 text-sm'
              >
                {isLoading ? loadingLabel : emptyLabel}
              </div>
            )}
          </div>
        </div>
      )}
    </ComposerPrimitive.TriggerPopoverItems>
  );
};

/**
 * 输入触发浮层主组件（如 @ 提及、/ 斜杠命令）：管理分类切换、条目选择及插入/执行动作。
 * directive（插入标签）和 action（执行回调）必须二选一。
 */
const ComposerTriggerPopoverImpl: FC<ComposerTriggerPopoverProps> = ({
  iconMap,
  fallbackIcon = SparklesIcon,
  backLabel,
  emptyCategoriesLabel,
  emptyItemsLabel,
  loadingLabel,
  isLoading = false,
  className,
  directive,
  action,
  children,
  ...props
}) => {
  const localeMessages = useLocale();
  backLabel ??= localeMessages.common.back;
  emptyCategoriesLabel ??= localeMessages.triggers.noItems;
  emptyItemsLabel ??= localeMessages.triggers.noResults;
  loadingLabel ??= localeMessages.triggers.loading;
  const warnedRef = useRef(false);
  if (process.env.NODE_ENV !== 'production' && !warnedRef.current && Boolean(directive) === Boolean(action)) {
    warnedRef.current = true;
    console.warn('[assistant-ui] ComposerTriggerPopover requires exactly one of `directive` or `action` props.');
  }

  return (
    <ComposerPrimitive.TriggerPopover
      data-slot='composer-trigger-popover'
      className={cn(
        'aui-composer-trigger-popover bg-popover text-popover-foreground absolute start-0 bottom-full z-50 mb-2 w-64 overflow-hidden rounded-xl border',
        className,
      )}
      isLoading={isLoading}
      {...props}
    >
      {directive ? (
        <ComposerPrimitive.TriggerPopover.Directive
          formatter={directive.formatter ?? defaultDirectiveFormatter}
          onInserted={directive.onInserted}
        />
      ) : action ? (
        <ComposerPrimitive.TriggerPopover.Action
          formatter={action.formatter ?? defaultDirectiveFormatter}
          onExecute={action.onExecute}
          removeOnExecute={action.removeOnExecute}
        />
      ) : null}
      {children}
      <Categories iconMap={iconMap} fallbackIcon={fallbackIcon} emptyLabel={emptyCategoriesLabel} />
      <Items
        iconMap={iconMap}
        fallbackIcon={fallbackIcon}
        backLabel={backLabel}
        emptyLabel={emptyItemsLabel}
        loadingLabel={loadingLabel}
        isLoading={isLoading}
      />
    </ComposerPrimitive.TriggerPopover>
  );
};
ComposerTriggerPopoverImpl.displayName = 'ComposerTriggerPopover';

export const ComposerTriggerPopover = memo(ComposerTriggerPopoverImpl) as FC<ComposerTriggerPopoverProps>;
