// 提供加载占位块；尺寸和形状通过 className 调整。
import { cn } from '../../../../vendor-generated/assistant-ui/lib/utils.js';

function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-agent-ui-owned=''
      data-slot='skeleton'
      className={cn('bg-muted animate-pulse rounded-md', className)}
      {...props}
    />
  );
}

export { Skeleton };
