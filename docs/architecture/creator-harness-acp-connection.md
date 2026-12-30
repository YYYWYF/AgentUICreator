# Creator 与 Harness Code 的 ACP 连接

本文是「Creator 如何把模型执行交给本地 Harness Code」的最短路径说明，面向第一次跑通两个仓库的开发者与 AI 助手。
它只描述连接方式与配置；Creator 自身架构见 `docs/agent-ui-plugin-creator-launch-plan.md`，ACP 运行时细节见 `docs/architecture/creator-acp-runtime.md`。

## 1. 拓扑

```text
浏览器（宿主开发页中的 Creator 入口 / Workbench）
        ↓ AG-UI / HTTP
Creator Host（Node 进程 packages/creator）
        ↓ 子进程 spawn，stdio 上的 NDJSON JSON-RPC 2.0
harness-agent acp（Python，Harness Code）
        ↓
目标前端项目目录（会话 cwd）+ Creator 映射注入的 HARNESS_* 模型环境变量
```

- Creator 默认以 `acp` 裸跑模式运行，模型请求与工具执行交给 `harness-agent acp` 完成；如需退回原内置 TypeScript Agent，可显式设置 `CREATOR_RUNTIME_ENGINE=builtin`。
- 通信不走网络端口，而是 Creator `spawn` 子进程后通过 stdin/stdout 交换 NDJSON JSON-RPC 2.0；单帧上限 8 MiB，格式错误会直接断开并报 `CREATOR_ACP_FRAME_INVALID`。
- **模型配置统一走 Creator**：原始 `CREATOR_MODEL_*` 键会被剥离不直接透传，同时 `discovery.ts` 自动将其映射为 Harness 标准环境变量 `HARNESS_BASE_URL`、`HARNESS_MODEL`、`HARNESS_API_KEY`（配合 `HARNESS_API_KEY_ENV=HARNESS_API_KEY`）、`HARNESS_TIMEOUT_SECONDS`、`HARNESS_MAX_RETRIES`。终端用户无需单独编写 `~/.harness/config.toml`（若未配置 `CREATOR_MODEL_*`，仍会回退读取本机 `HARNESS_*` 或 `~/.harness/config.toml`）。

## 2. 配置：写在哪里、谁优先

配置文件固定为工作区根目录下的 `.agent-ui/creator/.env.local`（已被 `.gitignore` 排除，禁止提交）：

```bash
cp .agent-ui/creator/.env.example .agent-ui/creator/.env.local
```

读取顺序（后者覆盖前者）：

```text
默认值 < .agent-ui/creator/.env.local < 进程环境变量
```

常规使用（通过 `postinstall` / `pnpm fetch:agent` 自动落盘内核）只需填写模型信息：

```dotenv
CREATOR_MODEL_BASE_URL=https://<模型网关>/v1
CREATOR_MODEL_API_KEY=<你的Key>
CREATOR_MODEL_NAME=<模型名>
```

如需指向本地源码构建的 Harness，可追加：

```dotenv
CREATOR_ACP_EXECUTABLE=D:\你的路径\harness\agent\.venv\Scripts\harness-agent.exe
```

| 变量 | 默认值 | 作用 |
|---|---|---|
| `CREATOR_RUNTIME_ENGINE` | `acp` | `acp` 拉起 Harness Code；`builtin` 退回 Creator 内置 TypeScript Agent |
| `CREATOR_ACP_BARE` | `1` | `1` 裸跑 Harness 原生工具；`0` 挂载 Creator HTTP MCP 工具与护栏 |
| `CREATOR_ACP_EXECUTABLE` | 空 | `harness-agent` 绝对路径（Windows 必须是 `.exe`）；为空时走自动发现 |
| `CREATOR_ACP_ARGS_JSON` | `["acp"]` | JSON 字符串数组；只能在设置 `CREATOR_ACP_EXECUTABLE` 时使用 |
| `CREATOR_ACP_HANDSHAKE_TIMEOUT_MS` | `15000` | `initialize` / `session/new` 等握手超时（毫秒） |
| `HARNESS_AGENT_DIR` / `HARNESS_BUNDLED_AGENT_DIR` | 空 | 显式指定已解压内核包根目录（绕过多版本缓存与自动更新） |
| `HARNESS_AGENT_MANIFEST_URL` | 空 | 覆盖 `packages/creator/package.json` 中的 `harnessAgent.manifestUrl` |
| `HARNESS_AUTO_UPDATE` | `1` | 设为 `0` 时关闭 Creator 启动期的后台静默内核检查与预下载 |

## 3. 可执行文件发现顺序

`CREATOR_ACP_EXECUTABLE` 为空时，`packages/creator/src/agent/acp/discovery.ts` 依次尝试：

1. `CREATOR_ACP_EXECUTABLE`（必须绝对路径且可执行；Windows 只接受 `.exe`）
2. 已安装的 npm 平台内核包 `@za38.03/harness-agent-<platform>-<arch>`（备选通道）
3. 本机独立内核目录（`postinstall` / `pnpm fetch:agent` / 启动后台更新的主落点）：
   - `HARNESS_AGENT_DIR`（显式单目录覆盖）
   - `HARNESS_BUNDLED_AGENT_DIR`（显式单目录覆盖）
   - 本机多版本缓存（Windows 为 `%LOCALAPPDATA%\HarnessWorkbench\` 与 `%USERPROFILE%\.harness-workbench\`，POSIX 为 `~/.harness-workbench/`）：
     1. 优先读取 `current.json` 指向的 `versions/<version>-<sha8>/`（校验满足 `harnessAgent.versionRange`）；
     2. 若缺失或超出兼容范围，扫描 `versions/*` 取最高兼容版本；
     3. 最后兜底兼容旧单目录 `agent/`。
   以 `python.exe -I -B -X utf8 -m harness_agent acp`（POSIX 为 `python3`）隔离启动，禁止向只读目录写 `__pycache__`。
4. 当前激活的 Python 虚拟环境：`%VIRTUAL_ENV%\Scripts\harness-agent.exe`（POSIX 为 `bin/harness-agent`）
5. 系统 `PATH`

全部失败时返回 `CREATOR_ACP_AGENT_NOT_FOUND`，提示运行 `pnpm fetch:agent`（或设置 `HARNESS_AGENT_DIR`）、安装平台包或设置 `CREATOR_ACP_EXECUTABLE`。

## 4. 一次会话的时序

```text
Creator                          harness-agent acp
   │ spawn（cwd = 目标前端项目根）      │
   │── initialize ───────────────────→│  校验 protocolVersion，返回 capabilities
   │── session/new {cwd, mcpServers} →│  创建 ACP 会话
   │── session/prompt {content} ─────→│  模型推理 + 工具执行
   │←─ session/update（流式） ────────│  正文 / 思考 / 工具开始与结果
   │←─ requestPermission / 提问 ──────│  需要审批时反向请求宿主
   │←─ prompt 结果 end_turn ──────────│
   │── session/cancel（用户取消） ───→│
```

- `session/new` 的 `cwd` 是**目标前端项目根**，不是 Harness 仓库；Harness 的文件工具以该目录为工作区。
- 非 bare 模式（`CREATOR_ACP_BARE=0`）下 Creator 通过 HTTP MCP 暴露领域工具，要求 agent 声明 HTTP MCP capability，否则报 `CREATOR_ACP_HTTP_MCP_UNSUPPORTED`。
- bare 模式（默认 `1`）下 `session/new` 的 `mcpServers` 为空，Harness Code 使用自身工具处理目标项目，Creator 负责事件流转发与权限审批。

## 5. 最小验证

1. 准备内核（二选一）：
   - 运行 `pnpm fetch:agent`（或传入 `--from-dir <离线目录>` / `--manifest <清单URL>`）落盘到本机内核目录；
   - 或在 `.env.local` 配置 `CREATOR_ACP_EXECUTABLE`。
2. 启动开发服务：
   ```bash
   pnpm dev
   ```
3. 打开宿主页面中的 Creator 入口发一条「回复 OK 即可」。
4. 判定成功：
   - 页面返回模型回答；
   - Creator 活动日志记录 `acp_bare_session`（bare 模式）；
   - `~/.harness/logs/<日期>/` 下出现新的 `run.completed`。

## 6. 常见错误码

| 错误码 | 含义与处理 |
|---|---|
| `CREATOR_ACP_AGENT_NOT_FOUND` | 五层发现全部失败：执行 `pnpm fetch:agent`、设置 `HARNESS_AGENT_DIR` 或 `CREATOR_ACP_EXECUTABLE` |
| `CREATOR_ACP_CONFIGURATION_INVALID` | 路径不是绝对路径、Windows 非 `.exe`，或 `CREATOR_ACP_ARGS_JSON` 不是字符串数组 |
| `CREATOR_ACP_PROCESS_EXITED` / `CREATOR_ACP_PROCESS_FAILED` | 子进程启动后异常退出；手动运行内核命令排查 stderr |
| `CREATOR_ACP_PROTOCOL_UNSUPPORTED` | 两侧 ACP 协议版本不一致，升级对应内核或 Creator |
| `CREATOR_ACP_HTTP_MCP_UNSUPPORTED` | `CREATOR_ACP_BARE=0` 模式下 agent 未声明 HTTP MCP 能力 |
| `CREATOR_ACP_HANDSHAKE_TIMEOUT` | 握手超时；加大 `CREATOR_ACP_HANDSHAKE_TIMEOUT_MS` 或检查内核冷启动耗时 |
| `CREATOR_ACP_BARE_INVALID` | `CREATOR_ACP_BARE` 只能是 `0` 或 `1` |

## 7. 相关文档

- `docs/architecture/creator-acp-runtime.md`：Creator 侧 ACP 运行时设计（发现、生命周期、错误码全集）。
- `docs/architecture/intranet-ai-acp-npm-release-guide.md`：内网对象存储分发、发包与零 Python 验收指引。
- `docs/agent-ui-plugin-creator-launch-plan.md`：Creator 总体设计与边界。
