# 提及搜索与快捷命令

输入框输入 `@` 搜索业务对象（员工、文档等），输入 `/` 唤起快捷命令菜单。使用前请先在 `app-ui.json` 启用 `mention-trigger`，或 `slash-command-trigger` + `conversation-command-source`（见[启用插件](/development/enable-and-replace-plugins.md)）。

## 1. 接入 `@` 提及搜索

<figure className="plugin-preview">

![输入 @产品 后显示文档候选列表](/images/plugins/mention-trigger.png)

<figcaption>输入 @ 后展示 source.search() 返回的候选列表。</figcaption>
</figure>

打开 **`src/agent-ui/plugins/mention-trigger/index.tsx`**，在顶部的 `source.search()` 中接入查询接口并返回数组：

```ts
export const source: ConversationMentionSource = {
  async search({ query, signal }) {
    const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal });
    const items = await res.json();
    return items.map(item => ({
      id: item.id,          // 必填，唯一标识
      type: 'user',         // 必填，与后端约定的对象类型
      label: item.name,     // 必填，显示名称
      description: item.dept, // 可选，副标题说明
      data: item,           // 可选，随选中项保存的 JSON 业务数据
    }));
  },
};
```

## 2. 接入 `/` 快捷命令

<figure className="plugin-preview">

![输入斜杠后出现新建会话和总结对话菜单](/images/plugins/slash-command-trigger.png)

<figcaption>/ 菜单支持“写入草稿指令（directive）”和“立即执行页面动作（action）”两类命令。</figcaption>
</figure>

打开 **`src/agent-ui/plugins/conversation-command-source/definition.ts`**，在 `businessCommands.loadCommands()` 中返回命令列表（返回 `[]` 时保留默认“新建会话”命令）：

```ts
export const businessCommands = {
  async loadCommands({ locale, signal }) {
    return [
      {
        id: 'summarize',
        label: '总结当前会话',
        description: '将总结指令加入草稿',
        mode: 'directive', // 选中后插入草稿，由用户发送
        data: { operation: 'summarize' },
      },
      {
        id: 'refresh_data',
        label: '刷新业务数据',
        mode: 'action',    // 选中时立即执行 execute()，不插入草稿
        execute() {
          window.dispatchEvent(new CustomEvent('refresh-orders'));
        },
      },
    ];
  },
};
```

- 命令 `id` 不能与内置命令 `new` 重复；切换语言时会自动重新调用 `loadCommands`。

## 3. 自定义选中后插入的文本 \{#在项目中替换选中行为}

默认选中后会在草稿正文写入引用标记：

- `@` → `:user[张三]{name=employee_84721}`
- `/ directive` → `:command[总结]{name=summarize}`

<figure className="plugin-preview">

![引用标记在 Lexical 输入中显示为提及和命令标签](/images/plugins/lexical-composer-input.png)

<figcaption>启用 Lexical 输入插件时自动渲染为标签；普通文本框直接显示标记文本。</figcaption>
</figure>

如果想改写插入文本或拦截动作，直接在对应触发器的 `index.tsx` 传入 `onSelect`：

```tsx
// plugins/mention-trigger/index.tsx
<Implementation
  {...props}
  source={props.source ?? source}
  onSelect={item => `employee(${item.id})`} // 返回 null 或空串则移除 @ 区间
/>
```

## 4. 把选中对象作为结构化数据发送 \{#插件提供数据composer-组装请求}

默认只把引用标记放在消息正文中，候选项里的 `data` 不会自动放到请求外带字段。需要结构化发送给后端时，在 `src/agent-ui/plugins/composer/index.tsx` 传入 `requestAdapter`：

```tsx
// src/agent-ui/plugins/composer/index.tsx
import type { ComponentProps } from 'react';
import type { ComposerRequestAdapter } from '@za38.03/agent-ui-plugins';
import { ConversationComposerPlugin as Implementation } from '@za38.03/agent-ui-plugins/composer';

export const requestAdapter: ComposerRequestAdapter = ({ request, pluginData }) => {
  // key 为 app-ui.json 中对应触发器的实例 id
  const employees = pluginData['employee-mention'];
  const commands = pluginData['command-picker'];
  if (employees === undefined && commands === undefined) return request;

  const forwardedProps = (request.forwardedProps ?? {}) as Record<string, unknown>;
  const prevCtx = (forwardedProps.ctx ?? {}) as Record<string, unknown>;

  return {
    ...request,
    forwardedProps: {
      ...forwardedProps,
      ctx: {
        ...prevCtx,
        ...(employees !== undefined ? { employees } : {}),
        ...(commands !== undefined ? { commands } : {}),
      },
    },
  };
};

export function ConversationComposerPlugin(props: ComponentProps<typeof Implementation>) {
  return <Implementation {...props} requestAdapter={requestAdapter} />;
}
```

发送时最终请求体如下：

```json ag-ui
{
  "messages": [{
    "id": "本轮消息ID",
    "role": "user",
    "content": ":user[张三]{name=employee_84721} :command[总结]{name=summarize} 查询待办"
  }],
  "forwardedProps": {
    "ctx": {
      "employees": [{
        "id": "employee_84721", "type": "user", "label": "张三",
        "data": { "employeeId": "employee_84721", "category": "user" }
      }],
      "commands": [{
        "id": "summarize", "label": "总结", "mode": "directive",
        "data": { "operation": "summarize", "params": null }
      }]
    }
  }
}
```

- 自定义插件也可以通过 `useComposer().setData(value)` / `clearData()` 往 `pluginData` 写入数据，由同一个 `requestAdapter` 统一映射（详见 [Composer 插件文档](/plugins/composer.md#统一组装业务字段)）。
- 重试、工具续传与审批恢复会自动沿用原次提交的选中数据；如果希望刷新历史后仍渲染 `@`/`/` 标签，后端需保留正文中的 `:user[...]` / `:command[...]` 原始标记（见[历史数据格式](/development/history-backend.md#数据格式参考)）。
