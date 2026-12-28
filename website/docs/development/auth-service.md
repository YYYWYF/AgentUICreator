---
title: "一事通登录"
---

# 一事通登录

独立应用可选官方插件 `yst-login`。未登录时浏览器跳转到一事通认证中心，认证成功后回到原应用地址。主动退出后点击重新登录才再次跳转。同一应用不能同时启用密码登录插件 `auth-gate`。

## 用 Creator 接入

在 Creator 工作台输入“为这个独立应用接入一事通登录”，也可以在 `/enable` 中选择“一事通登录”，再编辑自动填入的请求。选择“用 Creator 工具发送”，检查应用入口、请求和开发代理的差异后再确认。窗助手和嵌入式应用请沿用宿主登录。

默认 ACP 仅为这次请求及其确认启用 Creator 工具。普通对话和工具对话各自保留上下文，后续需要继续接入时请在消息里写明“一事通登录”。如 Agent 不支持 HTTP MCP，请改用支持该能力的 Agent 或内置引擎。

Creator 只改前端。后端需要启用登录保护，登记真实回调，确认认证和业务接口共享会话。标准配置使用同源 `/api/auth` 和前端落点 `/login`，子路径部署时请在项目的 `services/auth/bootstrap-callback.ts` 调整基路径并核对代理。首次加载应先清理回跳片段，再启动埋点。

账号菜单可用 `auth-account`。自定义插件通过项目共享 Hook 订阅状态和用户资料，退出时调用同一个会话服务。

```tsx
import { useAuthSession } from '../../services/hooks/useAuthSession';
import { useYstUser } from '../../services/hooks/useYstUser';

export function useAccount() {
  const status = useAuthSession(state => state.status);
  const { serviceAvailable, signOut } = useAuthSession();
  const user = useYstUser();
  return { status, serviceAvailable, user, signOut };
}
```

无服务或未登录时资料为 null。默认由服务端托管刷新凭据，需要服务端返回剩余有效期并支持续期。兼容模式 `renewal: 'memory'` 只在当前页内存保留回跳的刷新凭据。刷新页面或新开标签页后，现有 Cookie 过期时重新登录。

开发预览可用 `?creator-dock` 明确展开 Dock 并等待连接。Mock 只在开发预览中有效。连接其他后端时请独立核实该环境的登录配置。

浮窗和嵌入应用使用宿主已有登录。分别设置展示身份和请求凭据。

## 外部登录凭据与用户信息

修改业务项目挂载 `<Agent />` 的文件，例如 `src/AssistantPage.tsx`。下面的 `token` 和 `user` 由业务系统已有登录流程提供：

```tsx
import { Agent } from './agent-ui';

export function AssistantPage({ token, user }: {
  token: string;
  user: { userId: string; userName: string; avatar?: string };
}) {
  return <Agent
    endpoint="/api/agent"
    request={{
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'include',
    }}
    user={user}
  />;
}
```

- `request.headers`：传入 AG-UI 接口要求的请求头。示例使用 Bearer Token，实际按业务接口约定修改；凭据更新后更新 props。
- `request.credentials`：使用 Cookie 登录态时配置；跨域携带 Cookie 使用 `include`，服务端需配套允许。无需 Cookie 时可省略。
- `user`：传入展示资料，字段为 `userId`、`userName` 和可选 `avatar`。将业务登录结果映射成这些字段即可；用户信息不代替接口鉴权，也不会自动作为请求头发送。

有共享 `AgentUIProvider` 时，也可通过 `<AgentUIProvider user={user}>` 提供展示资料，内部 Agent 继承；Agent 显式传入的 `user` 优先。历史、上传和评价等接口的鉴权仍需[分别配置](./service-integration#服务鉴权配置)。
