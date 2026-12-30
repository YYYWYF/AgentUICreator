# Creator ACP 运行时架构与实施设计

> **状态**：已实施并在 `dev_acp` 默认启用 ACP 裸跑模式 + Windows x64 内核自动发现（`postinstall --best-effort` / `pnpm fetch:agent` 从对象存储拉取，npm 平台包保留为备选通道）+ Creator `.env.local` 模型配置自动映射透传；`CREATOR_RUNTIME_ENGINE=builtin` 保留为显式回退，`CREATOR_ACP_BARE=0` 保留为完整 Creator MCP/Skills 护栏模式
> **适用范围**：`packages/creator`（开发期工具包，绝不进入生产前端依赖）
> **主联调目标**：对象存储分发的独立 `harness-agent` 内核包（通过 `postinstall` / `pnpm fetch:agent` 落到本机内核目录）或本机 `harness-agent acp`（ACP `protocolVersion = 1`）

---

## 1. 背景、目标与已锁定边界

### 1.1 背景与目标
当前 `packages/creator` 内置了一套基于 `langchain` + `@langchain/langgraph` + `@langchain/openai` 的 AI 执行引擎（`src/agent/runner.ts`、`src/agent/config.ts`），需要独立维护模型配置、流式重试、上下文窗口压缩和多轮推理循环。

本设计为 Creator 引入 **标准 ACP（Agent Client Protocol）执行引擎**，使 Creator 本地服务可以通过标准 ACP stdio 协议指挥本机已安装的 `harness-code`（及其他标准 ACP Agent），同时**完整保留现有前端工作台（`CreatorWorkbench`）、AG-UI 传输契约、Operator 强校验、写入护栏、改动回执（`CreatorRunReceipt`）、一键撤销/重做与预览页实时观测闭环**。

### 1.2 已锁定的 4 项产品/工程边界
1. **本期不修改 `harness-code`**：仅按标准 ACP 协议 + 会话级 Streamable HTTP MCP + 标准能力协商（`mcpCapabilities.http`、`sessionCapabilities.additionalDirectories`）对接，不在 `harness-code` 新增私有开关。
2. **上层无感优先 + 标准协议边界（方案 B）**：
   - **Skill 上层无感**：`builtin` 与 `acp` 共用 `src/agent/skills.ts` 动态扫描 `packages/creator/skills/*/SKILL.md` 并提取 frontmatter `description`；当 Agent 声明官方 ACP `sessionCapabilities.additionalDirectories`（`harness-code` 原生支持并在会话内自动信任，无目录弹窗）时，直接传入 `skillsRoot` 让模型用原生 `read_file` 读取 `SKILL.md` 与相对 `references/*.md`；不支持时自动回退 Creator MCP `read_file(/skills/...)`。
   - **原工具名直出动态派生 MCP**：不再维护人工聚合的 13 工具翻译层与 `allOf`/`if-then` 嵌套 Schema，直接从 `createCreatorToolHandlers()` 动态透出原有 Creator 领域工具名与扁平 Schema（剔除外部 Agent 自带的 `ls`/`glob`/`grep`/`ask_user_question` 及仅属 `builtin` 的 `enable_creator_tools`/`read_creator_context`），使现有 `SKILL.md`、错误 `recovery` 提示与新增领域工具保持唯一命名体系（在 `harness-code` 的 `tool_name_prefix=True` + `tool_search` 延迟加载下呈现为清晰的 `creator_<tool_name>`，零双前缀且按单工具精准拉取）。
   - **协议层不写 Harness 私有 hack**：`client.ts`、`policy.ts`、`mcpServer.ts`、`mcpToolName.ts`、`promptBuilder.ts`、`eventMapper.ts`、`elicitation.ts`、`acpRunner.ts` 仅依赖官方 `@agentclientprotocol/sdk` 标准字段（`mcpCapabilities.http`、`sessionCapabilities.additionalDirectories`、标准 `PermissionOption.kind`、`elicitation/create`、`session/update`），不读取 `_meta.harnessCode`，不解析中文目录信任弹窗；仅 `discovery.ts` 保留默认探测本机 `harness-agent` 的入口。
3. **模型配置统一走 Creator（`.agent-ui/creator/.env.local`）**：`discovery.ts` 继续剥离原始 `CREATOR_MODEL_*` 键（不向子进程泄漏未约定变量），同时将 Creator 配置的 `CREATOR_MODEL_BASE_URL`、`CREATOR_MODEL_API_KEY`、`CREATOR_MODEL_NAME`（及合法的 `CREATOR_MODEL_TIMEOUT_SECONDS` / `CREATOR_MODEL_MAX_RETRIES`）自动映射为标准 `HARNESS_BASE_URL`、`HARNESS_API_KEY`、`HARNESS_API_KEY_ENV=HARNESS_API_KEY`、`HARNESS_MODEL` 注入 ACP 子进程；用户无需在终端电脑单独维护 `~/.harness/config.toml`。未配置 `CREATOR_MODEL_*` 时仍回退 `HARNESS_*` 环境变量与本机 `~/.harness/config.toml`。
4. **默认启用 ACP 裸跑 + npm 平台包零 Python 分发**：`CREATOR_RUNTIME_ENGINE` 默认为 `"acp"`，`CREATOR_ACP_BARE` 默认为 `"1"`（直接运行纯 Harness Agent，不注入 Creator 领域 MCP/Skills/提示词）。`packages/creator/package.json` 通过 `optionalDependencies` 精确锁定 `@za38.03/harness-agent-win32-x64`（纯内核独立 Python 运行包，不含桌面端），Windows x64 用户安装 `@za38.03/agent-ui-creator` 后无需预装 Python 即可直接启动。旧内置引擎可通过 `CREATOR_RUNTIME_ENGINE=builtin` 显式切回。

**单次使用 Creator 工具**　工作台对点名一事通登录的消息显示“用 Creator 工具发送”。选择后在新请求中传 `forwardedProps.creatorTools = "yst-login"`。运行时依据这一显式字段选择完整工具模式，不分析聊天文本来决定授权。相同线程的裸会话和受控会话分别缓存，避免原生写入权限和 MCP 挂载互相沿用。恢复确认只能沿用原执行，断线重连只订阅已有事件。缺少 HTTP MCP 支持时返回错误。只读模式仍不提供接入写工具。

### 1.3 必须遵守的仓库硬红线
- **生产前端零耦合**：所有 ACP Client、MCP Server 与子进程管理代码仅存在于 `packages/creator/src/agent/acp/` 与 `server.ts`（Node 侧），不得被 `packages/creator/browser/`、`packages/core`、`packages/renderer`、`packages/runtime`、`packages/plugins`、`packages/web-component` 或生成项目引用。
- **严格禁止 `any`**：新增及修改的自有 TypeScript 源码与测试严禁出现 `any`、`as any` 或隐式 `any`；未知外部输入一律使用 `unknown` 显式收窄。
- **依赖精确锁定**：新增运行时依赖（`@agentclientprotocol/sdk`）必须使用精确版本号（无 `^`/`~`），并通过 `pnpm check:dependency-pins`。
- **Windows 兼容（必选平台）**：原生文件系统路径使用 `node:path`，逻辑/虚拟路径统一使用 `path.posix`（`/`），URI 转换使用 `fileURLToPath` / `pathToFileURL`，子进程启动禁止 `shell: true` 并使用跨平台进程树回收（`src/processTree.ts`）。
- **AG-UI 协议与前端零破坏**：前端 `CreatorAgentClient`（`/creator`、`/creator-control`、`/runtime-diagnostics`、`/visual-observation`）协议保持完全兼容。

---

## 2. 总体架构与核心流程

### 2.1 架构分层图

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ 浏览器前端：CreatorWorkbench + CreatorAgentClient（保持兼容，无需重写）      │
│ • AG-UI SSE：TEXT_MESSAGE_* / TOOL_CALL_* / STEP_* / CUSTOM / RUN_FINISHED │
│ • 控制接口：/creator-control（stop / abandon / undo / reapply）             │
│ • 观测上报：/runtime-diagnostics 与 /visual-observation                     │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │ HTTP + SSE (127.0.0.1:<port>, Bearer Token)
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ Creator 本地服务进程：packages/creator/src/agent/server.ts                  │
│                                                                            │
│  ┌──────────────────────────────┐    ┌──────────────────────────────────┐  │
│  │ 统一运行时接口 CreatorRuntime │    │ 双引擎共享底座                    │  │
│  │ • builtin → runner.ts        │    │ • CreatorRunStream（断线续传）    │  │
│  │ • acp     → acp/acpRunner.ts │    │ • RunActivity（快照/回执/撤销）   │  │
│  └──────────────┬───────────────┘    │ • diagnostics & visual-observation│  │
│                 │                    │ • /creator-command-commit        │  │
│                 ▼                    └──────────────────────────────────┘  │
│  ┌──────────────────────────────────────────────────────────────────────┐  │
│  │ ACP 适配层：packages/creator/src/agent/acp/                           │  │
│  │ • discovery.ts     跨平台探测本机默认 ACP Agent（harness-agent）或覆盖  │  │
│  │ • client.ts        ACP 子进程、帧守卫、HTTP MCP / additionalDirs 协商   │  │
│  │ • mcpToolName.ts   动态白名单解析 + 内置 edit_file/read_file 防撞隔离   │  │
│  │ • policy.ts        纯标准 option.kind 静默审批分流（放行MCP/拦截写入）  │  │
│  │ • mcpServer.ts     /mcp 本地 Streamable HTTP MCP（原名动态直出，无聚合）│  │
│  │ • promptBuilder.ts 共享 skills.ts 动态发现 + 原工具名首轮领域铁律       │  │
│  │ • eventMapper.ts   ACP session/update → AG-UI SSE 状态机               │  │
│  │ • elicitation.ts   ACP elicitation/create ↔ CreatorQuestion 转换       │  │
│  │ • acpRunner.ts     运行编排、不安全初始模式拦截、两阶段确认与外层质检   │  │
│  └──────────────┬─────────────────────────────────────────▲─────────────┘  │
└─────────────────┼─────────────────────────────────────────┼────────────────┘
                  │ ACP over stdio (NDJSON JSON-RPC 2.0)    │ Streamable HTTP MCP
                  │ • mcpServers: [creator HTTP MCP]        │ POST 127.0.0.1:<port>/mcp
                  │ • 按能力协商 additionalDirectories:     │ Authorization: Bearer <token>
                  │   [skillsRoot]（不支持时回退 MCP read） │
                  ▼                                         │
┌───────────────────────────────────────────────────────────┴────────────────┐
│ 本地 ACP Agent 进程（主目标 harness-agent acp，cwd = target projectRoot）   │
│ • 自身模型配置、上下文压缩、多轮规划                                         │
│ • 内置只读代码与 Skills 探索（read_file / glob / grep / lsp）               │
│ • 普通提问（ACP elicitation/create，无超时）                                │
│ • 经 tool_search 延迟加载并按原名调用 creator_<tool> 扁平领域工具            │
└────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 单次请求端到端链路
1. `server.ts` 收到 `POST /creator`（含 `threadId`、`runId`、`messages`、可选 `forwardedProps.command.resume`），若 `CREATOR_RUNTIME_ENGINE=acp` 则交由 `CreatorAcpRuntime.run()`。
2. 若为普通新请求：
   - 懒启动绑定当前 `projectRoot` 的本地 ACP Agent 子进程并完成 `initialize`（校验 `agentCapabilities.mcpCapabilities.http === true`，并记录 `sessionCapabilities.additionalDirectories` 是否受支持）；
   - 为该 `threadId` 创建或复用 ACP `sessionId`（建会话时传入 `cwd`、`mcpServers: [creator HTTP MCP]`，并在 Agent 声明支持 `sessionCapabilities.additionalDirectories` 时附带 `additionalDirectories: [canonicalSkillsRoot]`；若 `newSession` 声明的 `modes` 中包含 `"default"` 且当前不是 `"default"`，再显式调用 `session/set_mode("default")`）；
   - 若 `newSession` 返回的初始模式（或后续 `current_mode_update`）属于自动放行类模式（如 `auto` / `yolo` / `bypass` / `accept-edits` 等）且未能切回 `"default"`，直接抛出 `CREATOR_ACP_UNSAFE_MODE` 失败关闭；
   - 在 `server.ts` 的 `activeToolContexts` 表中登记当前 `threadId` 对应的本轮 `ToolContext`（含 `RunActivity`、`CreatorValidation`、`DebuggingEvidence`、`diagnostics`、`requestRuntimeObservation`），并基于当轮可见 handlers 动态计算活跃 MCP 工具白名单传入 `AcpPermissionPolicy` 与 `AcpEventMapper`；
   - 预取轻量 `pluginDirectory` 与目标 `editingContext`，经 `listCreatorSkills()` 动态拼接带 frontmatter `description` 的 Skill 索引与原名领域提示词，发出 `session/prompt`；
   - 流式期间：`eventMapper` 实时转发 AG-UI 事件；`policy` 在后台自动审批分流；MCP 工具执行领域操作并记录 `RunActivity`；
   - 若触发普通提问或敏感确认，进入 3.6 节双通路无超时确认流；
   - `session/prompt` 终态返回后，执行 3.8 节外层自动质检循环（最多 2 轮自动补修），持久化 `RunActivity`，产出标准 `CreatorRunReceipt` 并发送 `RUN_FINISHED`。

---

## 3. 核心模块详细设计

### 3.1 配置规范与双引擎统一接口

#### 环境变量（通过现有 `hostEnvironment(configRoot)` 读取，优先级：进程环境 > `.agent-ui/creator/.env.local`）
在 `packages/creator/src/shared.ts` 与 `src/creatorRuntimeConfig.ts` 中新增常量与解析器：

| 常量 / 环境变量 | 允许值 / 默认值 | 说明 |
| :--- | :--- | :--- |
| `CREATOR_RUNTIME_ENGINE` | `"acp"` \| `"builtin"`（默认 `"acp"`） | 非法值启动时直接抛出 `CREATOR_RUNTIME_ENGINE_INVALID`；默认走 ACP，可显式设为 `"builtin"` 切回内置 TS 引擎 |
| `CREATOR_ACP_EXECUTABLE` | 绝对路径字符串（可选） | 显式指定外部 ACP 可执行文件，优先于自动探测 |
| `CREATOR_ACP_ARGS_JSON` | JSON 字符串数组（可选，默认 `["acp"]`） | 仅与 `CREATOR_ACP_EXECUTABLE` 配合；非字符串数组抛 `CREATOR_ACP_CONFIGURATION_INVALID` |
| `CREATOR_ACP_HANDSHAKE_TIMEOUT_MS` | 正整数毫秒（默认 `15000`） | `initialize`、`session/new`、`session/set_mode` 握手超时 |
| `CREATOR_ACP_BARE` | `"0"` \| `"1"`（默认 `"1"`） | **裸跑 / 完整模式切换开关**：当前默认 `"1"`，普通请求屏蔽全部 Creator MCP 工具、`additionalDirectories` Skills、首轮领域提示词与外层自动补修，仅以原始用户消息直通外部 ACP Agent 并在工作区内放行其内置工具（仍拦截越界目录信任；该模式下改动不经 `RunActivity` 记账，不支持 Creator 一键撤销）；显式设为 `"0"` 启用完整 Creator MCP/Skills/护栏模式。非法值抛 `CREATOR_ACP_BARE_INVALID` |

#### 统一运行时接口（`packages/creator/src/agent/runtimeContract.ts`）
抽离 `CreatorAgentRuntime` 与 `CreatorAcpRuntime` 的共同接口，避免 `server.ts` 到处做 `if/else` 分支：

```ts
export interface CreatorRuntimeLike {
  readonly engine: "builtin" | "acp";
  readonly mode: string;
  readonly verificationMode: string;
  readonly behaviorVerificationEnabled: boolean;
  readonly pending: ReadonlyMap<string, unknown>;
  readonly diagnostics: Map<string, unknown>;
  run(
    input: AgentInput,
    signal: AbortSignal,
    publish: Publish,
    cancelMarker?: string,
  ): Promise<void>;
  abandon(threadId: string, interruptId: string): Promise<void>;
  handleMcpRequest?(req: IncomingMessage, res: ServerResponse): Promise<void>;
  dispose?(): Promise<void>;
}
```

> `/health` 响应继续保留 `status`、`runtime: "typescript"`、`projectRoot`、`verificationMode`、`behaviorVerificationEnabled`、`phase`、`agentMode`、`busy`，仅追加可选字段 `engine: "builtin" | "acp"`，确保 `CreatorProcessManager.#checkHealth()` 与现有测试零破坏。

---

### 3.2 本机 `harness-agent` 跨平台探测（`src/agent/acp/discovery.ts`）

探测逻辑遵循零 shell 拼接、绝不修改用户文件的原则，按以下优先级返回 `AcpCommandResolution`：

```ts
export interface AcpAgentCommand {
  readonly executable: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
}

export type AcpCommandResolution =
  | { readonly available: true; readonly source: "env" | "npm" | "bundled" | "venv" | "path"; readonly command: AcpAgentCommand }
  | { readonly available: false; readonly code: "CREATOR_ACP_AGENT_NOT_FOUND" | "CREATOR_ACP_CONFIGURATION_INVALID"; readonly reason: string };
```

探测顺序：
1. **显式覆盖 `CREATOR_ACP_EXECUTABLE`**：必须满足 `path.isAbsolute(executable)` 且文件可执行；解析 `CREATOR_ACP_ARGS_JSON`（默认 `["acp"]`）。若配置非法直接报错，不静默回退。
2. **随 npm 安装的平台内核包（`source: "npm"`，备选通道）**：通过 `createRequire` 解析 `@za38.03/harness-agent-${process.platform}-${process.arch}/bundle-manifest.json`（保留给手工安装 `.tgz` 或未来 npm 源单包上限放开后复用）：
   - Windows：`python/python.exe` + `["-I", "-B", "-X", "utf8", "-m", "harness_agent", "acp"]`（使用 `-B` 严禁向只读/pnpm 硬链接的 `node_modules` 写入 `__pycache__`，使用 `-X utf8` 在 `-I` 隔离模式下强制 UTF-8，同时设置 `PYTHONNOUSERSITE=1`、`PYTHONUTF8=1`、`PYTHONDONTWRITEBYTECODE=1`）；
   - POSIX：`python/bin/python3`（或 `python`）+ `["-I", "-B", "-X", "utf8", "-m", "harness_agent", "acp"]`。
3. **本机独立运行包（`source: "bundled"`，`postinstall` / `pnpm fetch:agent` / 启动后台预下载主分发落点）**：先检查显式覆盖 `HARNESS_AGENT_DIR`、`HARNESS_BUNDLED_AGENT_DIR`；再按序检查 Windows `%LOCALAPPDATA%\HarnessWorkbench` / `%USERPROFILE%\.harness-workbench` 与 POSIX `~/.harness-workbench` 下的多版本缓存（先读 `current.json` 指向的 `versions/<version>-<sha8>/` 并校验 `harnessAgent.versionRange`，缺省扫描 `versions/*` 最高兼容版，最后兜底旧单目录 `agent/`），复用上述隔离启动参数；否则检查 `bin/harness-agent.exe`（Windows）或 `bin/harness-agent`（POSIX）+ `["acp"]`。
4. **当前激活虚拟环境 `VIRTUAL_ENV`**：检查 `Scripts/harness-agent.exe`（Windows）或 `bin/harness-agent`（POSIX）（不做 `realpathSync`，保留 `pyvenv.cfg` 定位）。
5. **系统 `PATH` 检索**：Windows 检查 `harness-agent.exe`（禁止无 shell 直接执行 `.cmd`），POSIX 检查 `harness-agent`。
6. 全部未命中时返回 `{ available: false, code: "CREATOR_ACP_AGENT_NOT_FOUND", reason: "Harness ACP is unavailable. Run \"pnpm fetch:agent\" ..." }`；若配置了 `manifestUrl` 且未禁用 `HARNESS_AUTO_UPDATE`，`CreatorAcpRuntime` 启动期会自动触发后台下载并在首次 `#connect()` 前无缝等待就绪。

> **内网 Windows x64 分发与升级顺序**：在 `harness-code` 仓库打包产出带版本号的 `harness-agent-<ver>-win32-x64.tgz` 与 `agent-manifest.json`，手工上传到对象存储固定目录（先传 `.tgz` 保留旧版，再覆盖 `agent-manifest.json`）；`AgentUICreator` 侧仅需一次性在 `packages/creator/package.json` 填写 `harnessAgent.versionRange`（默认 `>=0.2.0-0 <0.3.0`）与固定 `manifestUrl`（公共/外网仓库保持 `manifestUrl: ""` 留空，运行期可由 `HARNESS_AGENT_MANIFEST_URL` 覆盖）。后续 `0.2.x` 小版本升级无需修改或重发 `@za38.03/agent-ui-creator`，用户启动 Creator 时自动在后台无阻塞预下载、原子切换 `current.json` 并 GC 保留最多 2 份历史版本，下次重启自动生效。

---

### 3.3 ACP 进程、帧守卫与多会话管理（`src/agent/acp/client.ts`）

- **依赖 SDK**：使用官方 `@agentclientprotocol/sdk`（精确锁版 `0.25.1`）的 `ClientSideConnection`、`ndJsonStream`、`PROTOCOL_VERSION`。
- **帧长度与合法性守卫**：包装 `child.stdout`（参考 `harness-code` 的 `agent-stdio.ts`）：单行 UTF-8 上限 `8 MiB`，逐行校验必须为合法 JSON-RPC 2.0 对象（含 `"jsonrpc": "2.0"` 且含 `method` 或 `id`），畸形或超限帧立刻断连并报错，不将原始帧写入日志。
- **子进程启动**：
  ```ts
  spawn(command.executable, [...command.args], {
    cwd: canonicalProjectRoot,
    env: command.env,
    stdio: ["pipe", "pipe", "pipe"],
    shell: false,
    windowsHide: true,
    detached: process.platform !== "win32",
  })
  ```
- **初始化与建会话**：
  - `initialize`：
    ```ts
    {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        elicitation: { form: {} },
      },
      clientInfo: { name: "agent-ui-creator", version },
    }
    ```
  - `newSession`（先校验 `agentCapabilities?.mcpCapabilities?.http === true`，若外部 Agent 不支持 HTTP MCP，直接失败关闭并抛出 `CREATOR_ACP_HTTP_MCP_UNSUPPORTED`；仅当 `agentCapabilities?.sessionCapabilities?.additionalDirectories` 非空时才携带官方 `additionalDirectories: [canonicalSkillsRoot]`）：
    每个 ACP 会话的 MCP URL 带独立的随机 `scope`，让按 URL 缓存连接的客户端使用对应线程的请求头。同一会话的后续轮次复用连接，服务端仍通过 Bearer 和线程头校验请求。
    ```ts
    {
      cwd: canonicalProjectRoot,
      mcpServers: [
        {
          type: "http",
          name: "creator",
          url: `http://127.0.0.1:${serverPort}/mcp?scope=${sessionScope}`,
          headers: [
            { name: "Authorization", value: `Bearer ${authToken}` },
            { name: "X-Creator-Thread-Id", value: threadId },
          ],
        },
      ],
      ...(supportsAdditionalDirectories ? { additionalDirectories: [canonicalSkillsRoot] } : {}),
    }
    ```
  - 会话模式协商与不安全初始模式拦截：先检查 `newSession` 返回的 `modes.availableModes` 与 `modes.currentModeId`；仅当 `"default"` 在可用列表且当前并非 `"default"` 时调用 `setSessionMode({ sessionId, modeId: "default" })`；若最终 `currentModeId` 仍落在自动放行模式集合（`auto` / `auto-edit` / `yolo` / `bypass` / `bypasspermissions` / `accept-edits` / `acceptedits` / `full-auto` / `dontask`），直接拒绝并抛出 `CREATOR_ACP_UNSAFE_MODE`。
  - 若运行中 ACP 子进程在普通提问或敏感确认挂起期间意外退出，立即清理挂起状态、拒绝在途 Promise 并重置客户端，保证后续请求可重新拉起子进程继续服务。
- **多会话路由**：进程内维护 `sessionId → ActiveTurnHandler` 映射表，将 `sessionUpdate`、`requestPermission`、`createElicitation` 精确分发给对应 `threadId` 的在途轮次。
- **取消与进程回收**：
  - 收到 `AbortSignal` 取消时：先结算挂起的权限/表单（返回 `cancelled`），发送 `connection.cancel({ sessionId })`，并设 10 秒超时兜底；超期未收到 `prompt` 终态则强制销毁并清理子进程。
  - `dispose()` 退出时：先调用 `child.stdin.end()` 等待最多 3 秒让 `harness-agent acp` 走完 EOF 有序关闭（同时兼容 Windows ACP stdio），超期则调用现有 `terminateProcessTree(child, 3000)` 清理整个进程树。

---

### 3.4 本地 Streamable HTTP MCP 服务端（`src/agent/acp/mcpServer.ts`）

#### 传输与安全边界
- 直接挂载在 `server.ts` 的 `POST /mcp`（对 `GET /mcp` 或 `DELETE /mcp` 按 Streamable HTTP 规范返回 `405` 或 `204`，支持无状态 JSON 响应 `application/json`，减少长连接状态复杂度）。
- **强制鉴权**：复用 `server.ts` 已有的 `Authorization: Bearer <authToken>` 常量时间比对（未通过直接返回 `401`），且仅监听 `127.0.0.1`。
- **会话绑定与空闲握手**：Bearer 鉴权通过后，`initialize`、`notifications/initialized` 与 `ping` 在会话空闲期也可正常响应（兼容外部 Agent 在 `session/new` 阶段或空闲心跳期预连 MCP）；`tools/list` 与 `tools/call` 仍严格要求通过请求头 `X-Creator-Thread-Id` 命中当前活跃 `ToolContext`，未命中则直接返回 JSON-RPC 错误（失败关闭）。
- **实现的标准 MCP 方法**（JSON-RPC 2.0）：
  - `initialize` → 返回 `protocolVersion: "2025-03-26"`（兼容 `mcp==1.29.0`）、`capabilities: { tools: {} }`、`serverInfo: { name: "agent-ui-creator", version }`；
  - `notifications/initialized` → 返回 `202 Accepted`（无正文）；
  - `ping` → 返回 `{}`；
  - `tools/list` → 按当前 `context.readOnly` 与 `context.verificationMode` 返回可见的精简工具列表（只读模式自动隐藏写入类工具）；
  - `tools/call` → 执行工具，返回 `{ content: [{ type: "text", text: JSON.stringify(result) }], isError: false }`（业务错误也以 `{ ok: false, error: { code, message, recovery } }` 文本返回，避免触发 Harness `ToolException` 中断整个 Run，与 `../harness-code/agent/harness_agent/extensions/mcp.py` 的约定对齐）。

#### 工具共享与动态直出原则（方案 B）
将 `packages/creator/src/agent/tools.ts` 中与 LangChain `tool()` 包装无关的领域执行器抽离至 `tool-handlers.ts`（`createCreatorToolHandlers(context)`），由原 `runner.ts`（包装为 LangChain tools）与新 `acp/mcpServer.ts` **共同调用同一份底层逻辑、描述与 Schema 校验**，严禁复制粘贴业务逻辑或维护第二套工具名映射表。

#### 动态直出 MCP 工具集（无手工聚合、无 `allOf`/`if-then`）
`mcpServer.ts` 直接基于 `exposedAcpToolNames(handlers, context)` 透出当轮可见的原有 Creator 工具（按 `readOnly`、`verificationMode`、`behaviorVerificationEnabled` 自动过滤）：

- **排除工具（6 个，由外部 Coding Agent 原生承担或仅属 `builtin` 内部机制）**：
  - `ls`、`glob`、`grep`（复用外部 Agent 原生只读检索）
  - `ask_user_question`（走 ACP 无超时 `elicitation/create`）
  - `enable_creator_tools`（仅用于旧 LangChain 工具菜单展开；MCP 侧由 Harness `tool_search` 延迟按需加载）
  - `read_creator_context`（仅用于 `builtin` 的 `CreatorContextWindow` 归档）
- **原名直出的核心领域工具（默认写模式静态校验下约 48 个；含运行时/行为校验全开时 52 个；只读模式自动过滤为只读子集）**：
  - **项目与插件查询**：`inspect_ui_project`、`inspect_ui_capabilities`、`inspect_app_ui_model`、`inspect_app_ui_model_source`、`inspect_ui_slots`、`list_ui_plugins`、`inspect_agent_ui_sources`、`inspect_ui_services`、`inspect_ui_edit_context`、`inspect_ui_plugin`、`inspect_ui_plugin_source_references`、`preflight_ui_plugin_placement`
  - **组合与受控源码变更**：`mutate_app_ui_model`、`repair_app_ui_model`、`apply_agent_ui_source_item`、`edit_file`（ACP 模式下支持 `exactDiskEdits` 精确磁盘匹配并自动记录 before 快照，同时保留 `assertWrite` 护栏）、`edit_file_from_read`、`create_ui_source_file`、`delete_ui_source_file`、`mutate_ui_plugin_source`
  - **插件生命周期与敏感确认**：`prepare_ui_plugin_development`、`create_ui_plugin`、`create_custom_plugin`、`inspect_ui_plugin_delivery`、`takeover_plugin_source`、`purge_ui_plugin`（MCP 入参自动收敛为 `{ pluginId, instanceIds? }`，由宿主经 `planPurge` 现算哈希与 `planHash` 并走 3.6 节非阻塞两阶段确认）
  - **Service 与 Host 集成**：`prepare_ui_service_contract_change`、`create_ui_service_contract`、`mutate_ui_service_contract`、`prepare_ui_service_implementation_change`、`apply_ui_service_implementation_change`、`plan_agent_ui_integration`、`verify_agent_ui_integration`、`prepare_agent_ui_integration_asset`、`apply_agent_ui_integration`
  - **验证、调试、文档与事务历史**：`validate_creator_changes`、`verify_creator_outcome`、`inspect_static_diagnostics`、`inspect_runtime_errors`、`inspect_runtime_layout`、`select_debugging_target`、`select_all_current_runtime_diagnostics`、`verify_ui_plugin_behavior`、`read_creator_documentation`、`read_file`（供需要 Creator 读证据的行编辑/删除或无 `additionalDirectories` 时的 `/skills/...` 兜底）、`inspect_creator_transactions`、`inspect_creator_transaction`、`inspect_creator_transaction_change`、`inspect_creator_baseline`、`undo_creator_run`、`undo_creator_changes`、`reapply_creator_changes`

> **命名效果说明**：在 `harness-code`（`MultiServerMCPClient(..., tool_name_prefix=True)`）中，挂载在 server `name: "creator"` 下的原名工具自动呈现为 `creator_<原工具名>`（如 `creator_inspect_ui_project`、`creator_mutate_app_ui_model`、`creator_edit_file`），既消除了双前缀 `creator_creator_*`，又使 `SKILL.md`、错误 `recovery.tool` 与新增领域工具保持 100% 统一命名；全部 Schema 为扁平原生结构，不含 `allOf`/`if-then`。

---

### 3.5 后台静默审批分流策略（`src/agent/acp/policy.ts` & `mcpToolName.ts`）

ACP 客户端在 `initialize` 声明 `elicitation: { form: {} }` 后，**完全基于标准 ACP 协议字段**自动处理 `session/request_permission` 与可选的反馈类 `elicitation/create`（**绝不向前端弹窗暴露底层工具权限，也不依赖任何单一 Agent 的私有字段或私有 `optionId`**）：

1. **动态白名单识别 Creator MCP 工具与内置工具防撞隔离（`mcpToolName.ts`）**：
   - `AcpPermissionPolicy` 在每轮运行由 `exposedAcpToolNames(handlers, context)` 动态注入当轮可见的 MCP 工具白名单（只读模式下写工具本身就不在白名单内，形成纵深防御）。
   - `creatorMcpToolName(raw, registeredTools)` 支持各 Agent 对 MCP server `name: "creator"` 的常见命名空间（`creator_<name>`、`mcp__creator__<name>`、`creator/<name>`、`creator:<name>`、`creator.<name>`、`mcp:creator:<name>`），以及非通用的 Creator 专属领域裸名；
   - **关键防撞隔离**：与通用 Coding Agent 内置同名的工具（`edit_file`、`read_file` 等）**必须携带 `creator` 命名空间前缀**（如 `creator_edit_file`、`mcp__creator__edit_file`）才会被识别为合法 Creator MCP 工具；裸名 `edit_file` 一律落入内置写工具拦截分支，绝不放行。其他 MCP Server（如 `other__mutate_app_ui_model`、`evil_edit_file`）一律拒绝。
2. **基于标准 `PermissionOption.kind` 分流（`policy.ts`）**：
   - **情况 1：命中当轮白名单的 Creator MCP 工具**（通过 `toolCall.title` 或 `toolCall.rawInput` 解析）：
     - 按标准 `option.kind` 优先选择 `allow_always`，其次 `allow_once`（若均不存在则回退 `cancelled`），不硬编码任何私有 `optionId`（在 `harness-code` 中 `approve_thread` 排在 `approve_project` 前，自动命中会话级放行）。
   - **情况 2：外部 Agent 内置写入 / 删除 / 移动 / 命令执行工具**（裸名命中常见写/执行名如 `edit_file`、`write_file`、`delete_file`、`execute`、`bash`、`run_command`、`apply_patch` 等，或 `toolCall.kind` 属于 `"edit" | "delete" | "move" | "execute"` 且未命中 Creator MCP 白名单）：
     - 若存在 `option.kind.startsWith("reject_")` 且 `optionId === "reject_with_feedback"` 的选项，优先选中并在当前会话登记纠偏文案，引导改用 `creator_edit_file`、`creator_create_ui_source_file`、`creator_mutate_app_ui_model`、`creator_validate_creator_changes` 等已挂载的 Creator MCP 领域工具；
     - 否则按标准 `option.kind` 选择 `reject_once`，其次任意 `reject_*`，最终回退 `{ outcome: { outcome: "cancelled" } }`。
   - **情况 3：其他未知工具或越界目录信任请求**：一律失败关闭（优先 `reject_once` / `reject_*`，无拒绝选项时返回 `{ outcome: { outcome: "cancelled" } }`）。因为支持 `additionalDirectories` 的 Agent（如 `harness-code`）在 `session/new` 即完成会话级只读目录信任，不再产生目录信任弹窗，也无需任何特判放行。
3. **可选反馈表单静默回填（`elicitation/create`）**：
   - 当 Agent 支持在拒绝权限后紧接发起仅包含单个 `feedback` 字段的 `elicitation/create` 表单、且当前会话存在待回填纠偏文案时，自动静默回复 `{ action: "accept", content: { feedback: pendingFeedback } }`，不推送给前端；不支持该扩展流程的 Agent 直接走标准 `reject_once` 即可正常工作。

---

### 3.6 双通路无超时人工交互与两阶段确认

> **核心原因**：`harness-agent` 对单次 MCP 工具调用施加 **60 秒硬超时**（`DEFAULT_TOOL_TIMEOUT_SECONDS = 60`），而 ACP `elicitation/create` **无超时**。因此任何等待用户人工点击的操作都**严禁阻塞在 MCP `/mcp` HTTP handler 内**。

#### 通路 A：普通提问（Harness 内置 `ask_user_question` → ACP `elicitation/create`）
1. 当 `elicitation/create` 到达且非上述自动反馈表单时，将其 `requestedSchema` 转换为前端 `CreatorQuestionActivity` 兼容的 `steps`（支持单选/多选；若原 schema 为纯自由文本且无法映射为 2~7 选项，则记录降级或按最小选项/cancel 安全收尾）。
2. 将 `{ interruptId, steps, resolveElicitation, runStream }` 存入 `pendingInterrupts.set(threadId, ...)`；
3. 向当前 `CreatorRunStream` 推送 `CUSTOM: { name: "on_interrupt", value: { id: interruptId, reason: "human_input", metadata: { kind: "ask_user_question", steps } } }` 及 `RUN_FINISHED(completion: "needs_user_input")` 结束当前 HTTP 响应视图，**但后台保持 ACP `session/prompt` 与 `elicitation` Promise 存活**；
4. 前端提交 `POST /creator`（带 `forwardedProps.command.resume: { interruptId, answers }`）：
   - 校验 `answers`（复用现有 `validateAnswers`）；
   - 新建/附着本轮 `CreatorRunStream`，推送 `RUN_STARTED` + `CUSTOM: on_interrupt_resumed`；
   - 将 `answers` 翻译回 `CreateElicitationResponse`（`{ action: "accept", content: ... }`）并 `resolveElicitation`，把后台正在运行的 ACP `session/prompt` 后续事件无缝导流到新的 `publish` 回调直到终态；
5. 若前端调用 `/creator-control` `action: "abandon"`：
   - `resolveElicitation({ action: "cancel" })`，并调用 `session/cancel` 清理后台 ACP 轮次与挂起记录。

#### 通路 B：宿主绑定凭据的敏感确认（源码接管 / 插件卸载 / 新建插件授权）
采用 **无阻塞两阶段确认**（单次 MCP 响应 < 1s，零 60s 超时风险）：

```text
阶段 1（提议与挂起）：
  Harness 调 creator_takeover_plugin_source({ pluginId })（MCP 原名 takeover_plugin_source）
    → MCP 工具调用 Operator plan_plugin_source_takeover 算出 plan & planHash
    → 在当前 ToolContext 登记 pendingConfirmation = { kind: "takeover", interruptId, pluginId, planHash, steps }
    → MCP 工具立即返回 { ok: true, result: { status: "awaiting_user_confirmation", instruction: "请立刻停止后续修改，等待用户确认。" } }
    → acpRunner 监测到 pendingConfirmation 后：
        • 等待本轮 prompt 自然结束（或若模型无视提示继续调写工具则自动拦截并 cancel）
        • 持久化当前 activity，发送 CUSTOM: on_interrupt + RUN_FINISHED(completion: "needs_user_input")

阶段 2（用户随时确认与宿主执行）：
  前端 POST /creator（forwardedProps.command.resume = { interruptId, answers }）
    → validateAnswers(steps, answers)
    → 若用户选“取消/拒绝”：
        • 发送本地化取消文案 + RUN_FINISHED(completion: "success", noChangeOutcome: { status: "user_cancelled" })
        • 不必再次调用模型
    → 若用户选“批准”：
        • takeover / purge：由 Creator 服务端直接复核当前 planHash 一致性，亲自调用 Operator 执行落盘并记入 RunActivity；
        • prepare_development：在 thread 授权表登记 authorizedPlugins.add(pluginId) 与 pluginPlans；
        • 随后向同一 ACP sessionId 发出新一轮 session/prompt，附带权威执行结果（如“用户已批准并完成 <pluginId> 源码接管，文件位于 ...，请继续完成用户需求”），流式完成后续定制与校验。
```

---

### 3.7 AG-UI ↔ ACP 事件映射状态机（`src/agent/acp/eventMapper.ts`）

维护单轮的流式状态（`openMessageId`、`openToolCalls`、`toolNameById`），严格保证 AG-UI 帧顺序合法（开启必闭合）：

| ACP `SessionUpdate` (`sessionUpdate` 字段) | 映射为 AG-UI 事件 |
| :--- | :--- |
| `agent_message_chunk`（`content.type === "text"`） | 首次打开 `TEXT_MESSAGE_START`（新 `messageId`），逐块发 `TEXT_MESSAGE_CONTENT`；遇到工具调用或轮次结束时发 `TEXT_MESSAGE_END` |
| `agent_thought_chunk` | 可选记录到 `RunActivity` 诊断日志（不混入最终正文，防止破坏前端回复展示） |
| `tool_call` | 先闭合打开的文本消息；记录 `toolCallId`；经 `creatorMcpToolName()` 对不同 Agent 暴露的 Creator MCP 命名空间做规范展示名映射；发 `TOOL_CALL_START` + `TOOL_CALL_ARGS` |
| `tool_call_update`（`status === "completed" \| "failed"`） | 发 `TOOL_CALL_END` + `TOOL_CALL_RESULT`（提取文本输出/摘要） |
| `available_commands_update` / `current_mode_update` / `usage_update` | 记入本轮遥测 `toolProtocol` / `RunActivity` 日志 |
| 轮次终态 / 取消 / 异常 | 强制按序闭合所有未关闭的 `openMessageId` 与 `openToolCalls`，再交由 `acpRunner.ts` 发 `RUN_FINISHED` 或 `RUN_ERROR` |

---

### 3.8 首轮精简提示词与外层自动质检（`promptBuilder.ts` & `acpRunner.ts`）

#### 首轮精简提示词（控制在 ~3KB～5KB）
仅在新 ACP `sessionId` 的**第一轮**附带，结构如下：
1. **角色与产品命名铁律**：面向用户的回复默认简体中文；不暴露内部实现名 `assistant-ui`；工具调用/代码里使用真实 ID 与路径。
2. **所有权与工具铁律（原名直出统一体系）**：
   - `AppUIModel` 只管布局与插件组合，改它必须调 `creator` MCP 上的 `mutate_app_ui_model`（Harness 中为 `creator_mutate_app_ui_model`）；
   - 改写项目源码必须调 `creator` MCP 上的 `edit_file` / `create_ui_source_file` / `delete_ui_source_file`（不要用外部 Agent 内置写文件或终端执行工具，会被护栏拦截）；
   - 官方插件优先改项目薄应用层，修改源码实现前必须先调 `takeover_plugin_source` 发起用户确认；
   - 明确说明 Skill 正文与错误 `recovery` 中的工具名与 `creator` MCP 上的原名一一对应（忽略仅用于旧 `builtin` 的 `enable_creator_tools`），在延迟加载下可通过 `tool_search` 关键词或 `select:<tool_name>` 精准按需启用。
3. **当前工程上下文**：`sourceRoot`、`readOnly` 模式、`verificationMode`、经 `listCreatorSkills()` 动态扫描生成的带 `description` 的 Skills 索引（协商支持 `additionalDirectories` 时输出原生目录路径供 `read_file` 直接读取 `SKILL.md` 及同目录 `references/*.md`；否则回退输出 `/skills/...` 路径供 Creator MCP `read_file` 读取），以及预取的 `pluginDirectory` 摘要与命中 `editingContext`。

#### 外层自动质检闭环（替代原 `CreatorPolicy` 结束前拦截）
在 `acpRunner.ts` 中，每次 ACP `session/prompt` 返回 `end_turn` 且无挂起确认时：
1. 若 `activity.revision > 0` 且 `activity.validationRevision !== activity.revision`：调用 `context.validation.validate({})`；
2. 若校验状态为 `failed` 且 `repairRound < 2`：
   - `repairRound++`；
   - 向同一 `sessionId` 追发一轮修复 `session/prompt`（仅包含本次新引入的错误详情，要求只修本次引入问题并用 `validate_creator_changes` 复核）；
3. 若 `changed && verified && verificationMode === "static_and_runtime"`：调用 `inspectRuntime(context)` 更新 `receipt.verification`（与原 `runner.ts` L415-L423 口径完全一致）；
4. 检查 `context.requiredPostconditions` 与 `context.pluginPlans`（`inspect_ui_plugin_delivery`）；
5. 持久化 `const receipt = await activity.persist()`，按完全一致的 `CreatorRunReceipt` 格式发出 `RUN_FINISHED`。

---

## 4. 文件改动清单

### 4.1 修改文件（均在 `AgentUICreator` 仓库）
- `packages/creator/package.json`：精确锁定添加 `"@agentclientprotocol/sdk": "0.25.1"`（及更新根 `pnpm-lock.yaml`）。
- `packages/creator/src/shared.ts`：新增 `CREATOR_RUNTIME_ENGINE_ENV`、`CREATOR_RUNTIME_ENGINES`、`CreatorRuntimeEngine` 与 ACP 环境变量常量。
- `packages/creator/src/creatorRuntimeConfig.ts`：新增 `resolveCreatorRuntimeEngine()`。
- `packages/creator/src/agent/tools.ts`：抽取与 LangChain 解耦的领域工具处理器工厂，供原 `runner.ts` 与新 `acp/mcpServer.ts` 共用；为 `edit_file` 增加 ACP 兼容的“精确匹配 + 自动记录 before 快照”选项（保持 `assertWrite` 不降级）。
- `packages/creator/src/agent/server.ts`：按 `CREATOR_RUNTIME_ENGINE` 选择实例化 `CreatorAgentRuntime` 或 `CreatorAcpRuntime`；在 `acp` 模式挂载 `POST /mcp` 路由；`/health` 返回 `engine`；进程退出信号与父进程失联监控中调用 `runtime.dispose?.()`。
- `packages/creator/src/CreatorProcessManager.ts`：确保热重载指纹扫描涵盖 `src/agent/acp`，保持 `/health` 校验兼容。

### 4.2 新增文件（均在 `AgentUICreator/packages/creator/src/agent/`）
- `runtimeContract.ts`：双引擎共享接口定义。
- `skills.ts`：`builtin` 与 `acp` 共用的 `packages/creator/skills/*/SKILL.md` 动态扫描与 frontmatter `description` 提取。
- `tool-handlers.ts` / `development-handler.ts`：与 LangChain 解耦的领域工具处理器，供 `builtin` 与 `acp` 共用。
- `acp/discovery.ts`：跨平台默认 ACP Agent（`harness-agent`）探测与显式覆盖命令解析。
- `acp/client.ts`：ACP 子进程管理、帧守卫、HTTP MCP 与 `additionalDirectories` 能力协商、模式协商与多会话复用。
- `acp/mcpToolName.ts`：基于动态白名单的 Creator MCP 命名空间解析与内置 `edit_file`/`read_file` 防撞隔离。
- `acp/policy.ts`：基于当轮动态白名单与纯标准 `PermissionOption.kind` 的静默权限分流与可选反馈表单回填。
- `acp/mcpServer.ts`：轻量 Streamable HTTP MCP 服务端、空闲握手支持与原名直出动态工具投影（无手工聚合、无 `allOf`/`if-then`）。
- `acp/promptBuilder.ts`：共享 `skills.ts` 动态 Skill 索引与原工具名首轮提示词组装。
- `acp/eventMapper.ts`：ACP → AG-UI 事件状态机（含基于动态白名单的工具名归一化）。
- `acp/elicitation.ts`：ACP `elicitation/create` 与 `CreatorQuestionActivity` 双向转换。
- `acp/acpRunner.ts`：`CreatorAcpRuntime` 编排、不安全初始模式拦截、双通路确认、子进程断连清理、外层自动质检与 Receipt 生成。

---

## 5. 分阶段实施计划与验收标准

### 阶段 1：双引擎框架 + 探测 + ACP 基础对话与取消
- **交付**：`shared.ts`、`creatorRuntimeConfig.ts`、`runtimeContract.ts`、`acp/discovery.ts`、`acp/client.ts`、`acp/eventMapper.ts`、最小 `acp/acpRunner.ts`、`server.ts` 路由。
- **测试（Mock ACP Agent，不调真实模型）**：
  - `discovery.test.ts`：覆盖 `CREATOR_ACP_EXECUTABLE`、Windows/POSIX 路径与未找到错误；
  - `acp-client.test.ts`：握手、流式文本/工具事件映射、超限/畸形帧断连、取消（`session/cancel`）与退出进程树回收；
  - 确认 `CREATOR_RUNTIME_ENGINE=builtin` 全套旧单测零回归。

### 阶段 2：本地 HTTP MCP 工具箱 + 静默审批分流 + Receipt / Undo
- **交付**：`skills.ts`、`tools.ts` 处理器抽离、`acp/mcpServer.ts`（原名直出动态派生）、`acp/policy.ts`、`acp/promptBuilder.ts`、`server.ts` `/mcp` 挂载。
- **测试**：
  - `acp-mcp-server.test.ts`：Bearer 鉴权、空闲期 `initialize`/`ping`、`tools/list` 按 `readOnly`/`verificationMode` 动态过滤且输出无 `allOf` 扁平 Schema、`additionalDirectories` 协商与降级回退、动态 Skill frontmatter 注入、不安全初始模式拦截、核心工具调用与 `RunActivity` 快照/Receipt/Undo；
  - `acp-policy.test.ts`：多 Agent 命名空间（`creator_*` / `mcp__creator__*` / `creator:*` / `creator/*`）动态白名单放行、裸名 `edit_file`/`read_file` 防撞隔离、只读模式写工具纵深拦截、纯标准 `option.kind` 任意 `optionId` 匹配、内置写/执行工具拒绝与可选反馈表单回填、未知与目录信任失败关闭；
  - Mock ACP 端到端测试：模拟 Agent 经 HTTP MCP 调 `mutate_app_ui_model` 与 `edit_file` 后生成 `CreatorRunReceipt` 并成功执行 `/creator-control` `undo` / `reapply`。

### 阶段 3：双通路人工确认 + 外层自动质检 + 预览观测
- **交付**：`elicitation/create` 提问桥接、`takeover/purge/prepare_development` 两阶段确认与 `planHash` 复核、外层自动静态/运行时校验与最多 2 轮自动补修。
- **测试**：
  - 普通提问挂起 → `resumeInterrupt` 续接流完成；`abandon` 正确取消；
  - 源码接管两阶段确认：提议立即返回 → 用户批准后宿主核对 `planHash` 执行 Operator 并续跑；用户拒绝直接短路返回取消；`planHash` 过期报错拒绝；
  - 外层自动质检：首轮改出类型错误 → 自动补发修复 prompt → 二轮通过并返回 `changed-and-statically-verified` 回执。

### 阶段 4：真机联调、A/B 评测与跨平台检查
- **工程守卫检查**：
  ```bash
  pnpm --filter @za38.03/agent-ui-creator typecheck
  pnpm --filter @za38.03/agent-ui-creator test
  pnpm check:dependency-pins
  pnpm check:build
  pnpm typecheck
  ```
- **真实本机 `harness-agent acp` 联调**：在独立临时项目（不动 `examples/creator-*`）下以 `CREATOR_RUNTIME_ENGINE=acp` 验证 6 类主流程（只读问答、薄应用层编辑、布局调整、源码接管确认、新建自定义插件、编译错误自动修复），与 `builtin` 对比成功率、步数与耗时。
- **Windows 实机验证**：在真实 Windows 环境同步验证本改动与 `harness-code` Windows ACP stdio 联调（在未完成真 Windows 实测前，报告中须明确标注“未在真实 Windows 实机验收”）。

---

## 6. 风险与回滚

- **绕路率风险**：不改 `harness-code` 时，模型在延迟加载模式下可能偶尔先试探内置 `edit_file` 再经 `reject_with_feedback` 转向 Creator MCP。通过首轮工具速查表与精准反馈话术降低发生率，并在阶段 4 A/B 数据中量化评估。
- **MCP 60s 构建超时风险**：`validate_creator_changes(includeBuild: true)` 在大工程中可能耗时接近 60 秒；若命中超时，由外层质检承接最终验证并在文档中说明边界。
- **一键回滚**：默认保持 `CREATOR_RUNTIME_ENGINE=builtin`，任何异常只需移除或切回环境变量即可立即恢复内置引擎，不影响现有 `.agent-ui/` 数据与历史事务。
