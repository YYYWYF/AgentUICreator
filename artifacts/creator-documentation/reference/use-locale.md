# `useLocale` / `useLocaleCode`

`useLocale` 读取 Agent UI 内置的官方双语文案（自动合并项目 `application/locales.ts` 和 `<Agent locales={...} />` 的覆盖）；`useLocaleCode` 读取当前生效的语言代码（`'zh-CN'` 或 `'en-US'`），供项目自己的业务双语词典使用。

## 导入与签名

```ts
import {
  useLocale,
  useLocaleCode,
  formatPresentationMessage,
  type AgentUILocaleCode,
  type AgentUILocaleMessages,
} from '@za38.03/agent-ui-plugins';

// 无参数：返回所有官方命名空间的文案对象
function useLocale(): AgentUILocaleMessages;

// 传命名空间名：仅返回该领域的文案对象
function useLocale<N extends keyof AgentUILocaleMessages>(
  namespace: N,
): AgentUILocaleMessages[N];

function useLocaleCode(): AgentUILocaleCode;
```

## 最小示例

```tsx
import { useLocale, useLocaleCode } from '@za38.03/agent-ui-plugins';

export function CopyActionLabel() {
  const common = useLocale('common');
  const locale = useLocaleCode();

  return <span lang={locale}>{common.copy}</span>;
}
```

## 参数与返回值

| API                                      | 参数          | 返回值                        | 说明                                                                    |
| ---------------------------------------- | ----------- | -------------------------- | --------------------------------------------------------------------- |
| `useLocale()`                            | 无           | `AgentUILocaleMessages`    | 返回全部官方命名空间，如 `common`、`composer`、`conversation`、`toolPresentation` 等。 |
| `useLocale(namespace)`                   | 命名空间键名      | `AgentUILocaleMessages[N]` | 返回指定命名空间的完整键值，缺失翻译自动回退默认值，不破坏渲染。                                      |
| `useLocaleCode()`                        | 无           | `'zh-CN' \| 'en-US'`       | 读取当前统一语言代码，供业务词典或 `Intl.NumberFormat` / `Intl.DateTimeFormat` 使用。     |
| `formatPresentationMessage(msg, values)` | 模板文案、占位符键值对 | `string`                   | 安全替换 `{count}` 等占位符。                                                  |

## 高频实战用法

### 1. 读取项目自建的双语业务文案（不要硬编码中文）

新增业务文案放到项目 `application/i18n/messages.ts`，组件通过 `useLocaleCode()` 跟随助理统一语言切换：

```tsx
import { useLocaleCode, type AgentUILocaleCode } from '@za38.03/agent-ui-plugins';

const COPY: Record<AgentUILocaleCode, { loadDraft: string }> = {
  'zh-CN': { loadDraft: '获取话术草稿' },
  'en-US': { loadDraft: 'Load draft' },
};

export function DraftButton({ onClick }: { onClick: () => void }) {
  const locale = useLocaleCode();
  return <button type="button" onClick={onClick}>{COPY[locale].loadDraft}</button>;
}
```

### 2. 格式化带占位符的文案

```tsx
import { formatPresentationMessage, useLocale } from '@za38.03/agent-ui-plugins';

export function DownloadFileButton({ filename }: { filename: string }) {
  const files = useLocale('files');
  const ariaLabel = formatPresentationMessage(files.download, { filename });
  return <button type="button" aria-label={ariaLabel}>{filename}</button>;
}
```

## 相关链接

- [语言与文案指南](/development/localization.md) · [文案字段参考](/reference/locale-reference.md)
- [手动修改插件：新增业务文案](/development/component-customization.md#新增业务文案)
