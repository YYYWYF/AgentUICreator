# 一事通登录（yst-login）

独立工作台通过一事通认证中心完成单点登录（SSO）。登录前暂缓加载业务会话，登录后恢复原地址并开放聊天。窗助手和嵌入式应用沿用宿主登录。

`yst-login` 提供 `auth.gate` 和 `auth.session`。同一应用只能启用一个登录提供者。已有[通用登录认证](/plugins/auth-gate.md)时，先确认迁移方案。[账号信息与退出登录](/plugins/auth-account.md)负责展示姓名、工号和退出操作，可以与一事通配合使用。

## 新建工作台时接入

选择工作台后，脚手架询问「是否需要接入一事通登录？」。默认否。选择是后询问「是否在侧栏底部添加账号及退出登录入口？」。默认是。选否仍保留登录、会话服务和 Hooks。

```sh
za38 create my-app --template platform --auth yst-login -y
za38 create my-app --template platform --auth yst-login --no-account --no-install -y
```

示例任选一条。非交互或使用 `-y` 时，省略 `--auth` 将沿用普通工作台。指定 `--auth yst-login` 时默认添加账号，可用 `--with-account` 或 `--no-account` 明确选择。助手、嵌入式和仅后端工程不提供该选项。

登录选项只改前端，可配合 `--backend`、`--backend-spec` 或 `--backend-config`。前端生成后，终端会提示后端配置事项。后端仍需启用认证、登记回调并保护业务接口。使用 `--no-install` 时还需安装依赖。

## 给已有工作台接入一事通

在双端工作区根目录或独立前端目录，使用已安装的 `za38` 工具。前端项目的 Plugins 包须包含 `yst-login`。无需配置大模型。

```sh
za38 plugin add yst-login --dry-run
za38 plugin add yst-login
```

第一次执行只预览。第二次执行时选择是否在侧栏底部添加账号入口，审阅待创建文件、请求和代理差异，再确认。已有账号保留原位置。需要自定义退出按钮时选择否。

脚本可用 `--project ./frontend` 指定目录，`--with-account` 添加账号，`--no-account` 仅接登录。用相同选项预览后，将 `--dry-run` 换为 `--yes` 批准执行当次计划。无交互且未指定账号时，标准侧栏默认添加账号。非标准布局请先核对位置。

## 用 Creator 接入单点登录

对话中提出“给当前独立应用接入一事通登录，在侧栏底部显示姓名、工号和退出入口，保留聊天和历史”。也可在 `/enable` 中选择一事通登录，编辑草稿后发送。

专用工具 `connect_yst_login`（ACP 中为 `creator_connect_yst_login`）负责工程预览和确认。先用 `preview=true` 核对 Host、已有登录、请求和账号位置，再用相同选择及 `preview=false` 发起用户确认。无需同时添加 auth-gate。遇到已有自定义 fetch、入口或身份服务时，先核实具体冲突路径，保留现有业务逻辑。

## 使用工程 API

只在开发期的 Node 脚本中使用工具包。先展示计划，保留该次返回值，经用户确认后传入执行函数。文件或账号选择发生变化时重新预览。

```ts
import {
  planYstLogin, applyYstLogin, verifyYstLogin,
} from '@za38.03/agent-ui-creator/project/commands';

const root = process.cwd();
const options = { account: true };
const plan = await planYstLogin(root, options);
console.log(plan);

async function onUserConfirmed() {
  await applyYstLogin(root, plan);
  return verifyYstLogin(root, options);
}
```

`inspectYstLogin` 可只读查询冲突。`already_current` 表示无需重复接入。静态检查通过后还需要联调真实认证服务。

## 手动绑定到 React 工程

以下适用于自行维护目录和注册逻辑的独立 Host。标准工程建议使用 CLI 同步注册表和组合版本，避免手改生成文件。使用目标安装版 `@za38.03/agent-ui-plugins` 的 `dist/catalog.json`，在开发时取出 `yst-login` 条目中 application 指向的模板。浏览器代码只导入公开模块和本地应用文件。

1. 将应用模板按 target 放入项目源目录下的 `plugins/yst-login/index.tsx` 和 `definition.ts`。从相同条目的共享模板按 target 初始化 `services/auth/session.ts`、`bootstrap-callback.ts`、`yst-client.ts` 和 `services/hooks/useAuthSession.ts`、`useYstUser.ts`。已有文件逐项合并。
2. 使用项目 definition 中的 `bindSetup` 注册会话及门禁，启动时恢复会话，卸载时释放。直接执行 npm 默认定义的 setup 会报 `PLUGIN_HOST_BINDINGS_REQUIRED`。组件模板通过 Hook 绑定重试和重新登录操作。
3. 在自有注册代码中追加能力，并在 AppUIModel 的 `applicationPlugins` 中添加一次 `{ "pluginId": "yst-login" }`。以下以源目录下的文件为例，`base` 是已有目录。将结果交给 `createAgentUIProject`，同步更新自有目录版本和组合描述，勿复用过期的组合描述。

```ts
import { createPluginCapabilityCatalog } from '@za38.03/agent-ui-runtime/ui';
import login from './plugins/yst-login/definition';

const pluginCapabilityCatalog = createPluginCapabilityCatalog([
  ...base.list(),
  {
    manifest: login.manifest,
    provides: ['auth.gate', 'auth.session'],
    inject: [],
    loadDefinition: async () => login,
  },
]);
```

4. 在 `src/main.tsx` 的 React、业务和埋点导入之前先执行 `import './agent-ui/services/auth/bootstrap-callback';`。按实际源目录调整路径。检查 HTML 中是否还有更早执行的脚本。
5. 在 `AgentMount.tsx` 从 `./agent-ui/services/auth/yst-client` 导入 `ystFetch`，模块内创建 `const request = ystFetch();`，将 `fetch={request}` 传给 Agent。保留原 endpoint、取消信号和流式响应。
6. 历史数据源复用现有传输。将下方 `request` 作为数据源的 fetch，隔离预览连接时为其配置传入空请求头和 `credentials: 'omit'`。各历史方法从当前连接读请求头及凭据。检查自行实现的上传、审批等业务调用。

```ts
const agentId = application?.agentId;
const transport = createAgentBackendTransport({ development, agentId });
const request = ystFetch(agentId, transport.fetch);
```

7. 在开发代理和部署网关配置认证前缀，确保浏览器以同源地址访问。根据实际布局放置 auth-account 或提供自己的退出按钮。

## 在其他插件读取登录状态

在同一应用的插件组件内调用。示例相对于项目的 `plugins/<业务插件>/` 目录。

```tsx
import { useAuthSession } from '../../services/hooks/useAuthSession';
import { useYstUser } from '../../services/hooks/useYstUser';

export function Account({ signOutLabel }: { signOutLabel: string }) {
  const status = useAuthSession(state => state.status);
  const user = useYstUser();
  const { signOut } = useAuthSession();
  if (status !== 'authenticated' || !user) return null;
  return (
    <button onClick={() => void signOut()}>
      {user.userName} {user.employeeId ?? user.sapId} · {signOutLabel}
    </button>
  );
}
```

由调用方从项目语言包提供按钮文案。用户资料只供展示。业务接口的权限由后端校验。

## 回调、续期与联调

项目 `services/auth/bootstrap-callback.ts` 中的 `ystConfig` 控制以下设置。

| 字段          | 默认值和作用                                                   |
| ----------- | -------------------------------------------------------- |
| base        | `/`。子路径部署时与前端落地页一致                                       |
| api         | `/api/auth`。使用同源路径，调整后同步网关和开发代理                          |
| returnQuery | 仅恢复 threadId、view、item、q 和安全的业务锚点，额外查询键需单独核实             |
| renewal     | 默认 server，由后端托管。memory 兼容模式仅在当前页内存保留续期凭据，刷新或新开标签页后允许到期重登 |

前端接入不修改后端。请核实下列接口与实际 SDK 行为，尤其是 refresh 的凭据交付方式。

- `GET /api/auth/current-status` 未登录时返回带 `AUTH0401` 的 JSON。已登录时返回 `SUC0000`，包含 `body.user_info.open_id`。可提供以秒为单位的剩余有效期 `body.expires_in`。
- 浏览器访问 `GET /api/auth/login` 后跳转认证中心。后端登记回调一般为 `/api/auth/callback`。建立会话后回到前端 base 下的 `login`，例如 `/login`。部署网关需要允许该地址加载应用。
- `POST /api/auth/refresh` 在 server 模式依靠后端会话，memory 模式使用当前页续期凭据。主动退出使用 `POST /api/auth/logout`。后端应撤销会话并保护业务接口。

## 排查常见问题

回跳后仍未登录时检查 Cookie 的域、路径、协议和状态接口响应。落地页 404 时检查应用基础路径和网关路由。会话到期时检查 refresh 返回码及有效期。退出后刷新应保持已退出，手动发起登录才重新认证。

联调时选择应用原连接。Mock 使用预览身份，指定后端保持隔离。不要在日志或问题反馈中附上 Cookie、密钥或完整回调地址。
