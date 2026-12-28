# 内网 AI 执行指南：集成 Harness Agent 内核（对象存储自动拉取）并发布 Creator

本文档面向企业内网环境中的 AI 助手与发包维护者，说明当前 `dev_acp` 分支已完成哪些改造，以及在内网环境下如何配置对象存储内核清单、完成验证、发布 `@za38.03/agent-ui-creator` 与终端用户零 Python 验收。

---

## 一、本仓库已完成的能力改造

以下改动已落在当前分支，无需重复开发：

1. **默认启用 ACP 裸跑模式**：
   - `packages/creator/src/creatorRuntimeConfig.ts`：`CREATOR_RUNTIME_ENGINE` 默认 `"acp"`（原内置 TS 引擎保留为显式 `CREATOR_RUNTIME_ENGINE=builtin` 回退）。
   - `packages/creator/src/agent/acp/acpRunner.ts`：`CREATOR_ACP_BARE` 默认 `"1"`（纯 Harness 裸跑，不注入 Creator 领域 MCP、Skills、首轮领域提示词和外层自动补修）；同时兼容 `CREATOR_AGENT_MODE=echo` 以支持离线验包和进程测试。
2. **对象存储自动拉取内核（`postinstall` + `pnpm fetch:agent`）与多级发现**：
   - 由于独立内核包体积约 30~35 MiB（解开约 97~112 MiB），容易触发内网 npm 源单包上限（`413`），因此主分发方式为**对象存储 + `agent-manifest.json`**（不再把平台包写进 `optionalDependencies` / `pnpm-lock.yaml`）：
     - `packages/creator/package.json` 通过 `harnessAgent.version` 与 `harnessAgent.manifestUrl` 登记目标内核版本与对象存储清单地址（公共/外网仓库默认 `manifestUrl: ""` 留空，内网发包前填入或通过 `HARNESS_AGENT_MANIFEST_URL` 覆盖）；
     - `packages/creator/scripts/fetch-harness-agent.mjs` 随包发布，安装 `@za38.03/agent-ui-creator` 时自动通过 `postinstall`（`--best-effort`，未配地址或断网时不阻断安装）下载、校验字节数与 SHA-256，并原子替换到 `%LOCALAPPDATA%\HarnessWorkbench\agent`（POSIX 为 `~/.harness-workbench/agent`，可用 `HARNESS_AGENT_DIR` 自定义）；
     - 也提供显式命令 `pnpm fetch:agent`（或 `node node_modules/@za38.03/agent-ui-creator/scripts/fetch-harness-agent.mjs`），支持 `--from-dir <离线目录>`、`--manifest <url>`、`--force`、`--dry-run`。
   - `packages/creator/src/agent/acp/discovery.ts` 自动发现优先级：
     `CREATOR_ACP_EXECUTABLE` > 已安装的 `@za38.03/harness-agent-<platform>-<arch>`（npm 备选通道）> 本机独立目录（`HARNESS_AGENT_DIR` > `HARNESS_BUNDLED_AGENT_DIR` > `%LOCALAPPDATA%\HarnessWorkbench\agent` > `~/.harness-workbench/agent`）> `VIRTUAL_ENV` > `PATH`。
   - 独立内核统一使用 `python/python.exe -I -B -X utf8 -m harness_agent acp` 启动（`-I` 隔离宿主 Python、`-B` 禁写 `__pycache__`、`-X utf8` 强制 UTF-8）。
3. **模型配置统一走 Creator（`.agent-ui/creator/.env.local`）**：
   - `discovery.ts` 剥离原始 `CREATOR_MODEL_*` 键，自动映射为 `HARNESS_BASE_URL`、`HARNESS_MODEL`、`HARNESS_API_KEY`（配合 `HARNESS_API_KEY_ENV=HARNESS_API_KEY`）、`HARNESS_TIMEOUT_SECONDS`、`HARNESS_MAX_RETRIES`。
   - 终端用户只需维护原来的 `.agent-ui/creator/.env.local`，**无需安装 Python，也无需单独编写 `~/.harness/config.toml`**。

---

## 二、发正式源前的本地离线联调（推荐，免上传/免发包）

在正式把 `@za38.03/agent-ui-creator` 发到内网 npm 之前，可先在本地 Windows x64 跑通双仓联调：

### 方式 A：离线目录演练 `fetch:agent`（最贴近真实装包体验）
将 `harness-code` 打包产出的 `agent-manifest.json` 和对应 `.tgz` 放到同一本地目录（如 `D:\tmp\agent-dist`）：

```powershell
# 1. 拉取并校验解压到本机默认目录（%LOCALAPPDATA%\HarnessWorkbench\agent）
pnpm fetch:agent -- --from-dir D:\tmp\agent-dist

# 2. 在测试工程配好 .agent-ui\creator\.env.local（只写 CREATOR_MODEL_*，不写任何路径），启动验证
pnpm dev
```

### 方式 B：直连已解压内核（最快排障）
在测试工程 `.agent-ui\creator\.env.local` 中临时指定已解压内核目录（无需改 `package.json`）：

```env
CREATOR_MODEL_BASE_URL=https://<内网模型网关>/v1
CREATOR_MODEL_NAME=<内网模型名称>
CREATOR_MODEL_API_KEY=<测试用Key>
HARNESS_AGENT_DIR=D:\path\to\harness-code\release\npm\harness-agent-win32-x64
```

验证通过后删除 `HARNESS_AGENT_DIR` 即可。

---

## 三、内网正式发包前置条件与执行步骤

### 前置条件
1. 先在 `harness-code` 仓库完成 Windows x64 内核打包（支持 Linux 流水线跨平台打包 + Windows 真机冒烟），并将内核 `.tgz` 与 `agent-manifest.json` 上传到内网对象存储。
2. 确认内网对象存储上的 `agent-manifest.json` 可被研发办公网正常 HTTP(S) GET 访问。

### 标准执行步骤（Linux 流水线 / 本地均适用）

```bash
# 1. 仅在内网发版分支将 packages/creator/package.json 中的 harnessAgent 填入实际版本与内网对象存储地址
#    "harnessAgent": { "version": "0.2.0", "manifestUrl": "https://<内网对象存储>/.../agent-manifest.json" }
#    （切勿把内网测试 URL 或私密凭据合回公共/外网分支）

# 2. 如本次涉及 @za38.03/agent-ui-creator 升版，按 AGENTS.md “发布备忘录”同步 releases/compatibility.json

# 3. 执行锁版、全量公开包构建、类型、元数据与打包验收检查
pnpm install --frozen-lockfile
pnpm check:dependency-pins
pnpm build:package
pnpm --filter @za38.03/agent-ui-creator typecheck
pnpm check:release-metadata
pnpm check:package-integrity
pnpm check:build
pnpm verify:package

# 4. 运行核心 ACP、进程与 fetch:agent 回归测试
pnpm --filter @za38.03/agent-ui-creator exec vitest run tests/acp-discovery.test.ts tests/acp-client.test.ts tests/acp-policy.test.ts tests/creator-node-process.test.ts
node --test packages/creator/scripts/fetch-harness-agent.test.mjs

# 5. 发布到内网 npm 源（按平台流水线执行 pnpm publish -r）
```

---

## 四、干净 Windows 机器端到端验收清单（目标机无需安装 Python）

找一台**未安装 Python、未安装 `uv`、未安装 Harness 桌面端**的 Windows x64 机器：

1. 安装 Creator 并通过 `za38 create` 搭建新工程（或已有 React 工程直接 `pnpm add -D @za38.03/agent-ui-creator`）：
   ```powershell
   pnpm add -g @za38.03/agent-ui-creator
   za38 create my-app --template platform -y
   cd my-app
   pnpm install
   ```
   观察安装日志：`postinstall` 应自动调用 `fetch-harness-agent.mjs --best-effort` 下载并校验内核到 `%LOCALAPPDATA%\HarnessWorkbench\agent`（若包管理器禁用了生命周期脚本，可手动补跑一次 `node node_modules\@za38.03\agent-ui-creator\scripts\fetch-harness-agent.mjs`）。
2. 在工程根目录创建 `.agent-ui\creator\.env.local`（不要提交到 Git）：
   ```env
   CREATOR_MODEL_BASE_URL=https://<内网模型网关>/v1
   CREATOR_MODEL_API_KEY=<测试用Key>
   CREATOR_MODEL_NAME=<内网模型名称>
   ```
   （无需配置 `CREATOR_RUNTIME_ENGINE`、`CREATOR_ACP_EXECUTABLE`、`HARNESS_AGENT_DIR`，也无需创建 `~/.harness/config.toml`。）
3. 分别启动前端与 Creator 并发起对话：
   - 终端 1：`pnpm dev`
   - 终端 2：`pnpm dev:creator`（或单次对话冒烟：`npx agent-ui-creator --project . --config-root . --message "你好，请介绍一下当前目录"`）
4. 验收通过标准：
   - `/health` 返回 `engine: "acp"`；
   - 浏览器打开页面中的 **Creator Agent** 入口发消息，正常流式返回模型回答与工具调用，无 Creator MCP/Skill 注入；
   - 对话结束后检查 `%LOCALAPPDATA%\HarnessWorkbench\agent\python` 下**没有新增 `__pycache__` 目录**；
   - 若用户本机已安装其他版本 Python 或 `.venv`，确认 Harness 使用独立 `-I -B -X utf8` Python，不干扰用户既有 Python 环境；
   - 若显式在 `.env.local` 设置 `CREATOR_RUNTIME_ENGINE=builtin`，仍可正常切回旧内置 TS 引擎兜底。

---

## 五、常见问题与安全红线

- **若报 `CREATOR_ACP_AGENT_NOT_FOUND`**：
  1. 检查 `%LOCALAPPDATA%\HarnessWorkbench\agent\bundle-manifest.json` 与 `python\python.exe` 是否存在；若不存在，手动运行一次 `fetch-harness-agent.mjs` 查看具体网络/校验日志（部分企业环境 pnpm/npm 默认忽略 `postinstall` 脚本）；
  2. 检查是否运行在 Windows x64 平台；
  3. 临时排障可设 `HARNESS_AGENT_DIR=<已解压目录>` 或 `CREATOR_ACP_EXECUTABLE=<绝对路径到 harness-agent.exe>`。
- **若需排查 Harness 子进程内部错误**：查看 `%USERPROFILE%\.harness\logs\agent-*.active.jsonl`。
- **安全红线**：
  - 严禁把 API Key、内网 Token、内网私有测试 URL 或本机路径提交到公共 Git 分支或写入文档；
  - 严禁修改 `examples/creator-*` 维护示例或让业务生产构建引入 Creator / Harness 依赖。
