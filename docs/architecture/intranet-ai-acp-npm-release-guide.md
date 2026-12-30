# 内网 AI 执行指南：集成 Harness Agent 内核（对象存储自动拉取）并发布 Creator

本文档面向企业内网环境中的 AI 助手与发包维护者，说明当前 `dev_acp` 分支已完成哪些改造，以及在内网环境下如何配置对象存储内核清单、完成验证、发布 `@za38.03/agent-ui-creator` 与终端用户零 Python 验收。

---

## 一、本仓库已完成的能力改造

以下改动已落在当前分支，无需重复开发：

1. **默认启用 ACP 裸跑模式**：
   - `packages/creator/src/creatorRuntimeConfig.ts`：`CREATOR_RUNTIME_ENGINE` 默认 `"acp"`（原内置 TS 引擎保留为显式 `CREATOR_RUNTIME_ENGINE=builtin` 回退）。
   - `packages/creator/src/agent/acp/acpRunner.ts`：`CREATOR_ACP_BARE` 默认 `"1"`（纯 Harness 裸跑，不注入 Creator 领域 MCP、Skills、首轮领域提示词和外层自动补修）；同时兼容 `CREATOR_AGENT_MODE=echo` 以支持离线验包和进程测试。
2. **对象存储固定单目录自动拉取、多版本缓存与后台预下载**：
   - 由于独立内核包体积约 30~35 MiB（解开约 97~112 MiB），容易触发内网 npm 源单包上限（`413`），因此主分发方式为**对象存储固定单目录 + `agent-manifest.json`**（不再把平台包写进 `optionalDependencies` / `pnpm-lock.yaml`）：
     - `packages/creator/package.json` 通过 `harnessAgent.versionRange`（默认 `">=0.2.0-0 <0.3.0"`）与 `harnessAgent.manifestUrl` 声明兼容版本范围和固定清单地址（公共/外网仓库默认 `manifestUrl: ""` 留空，内网发包时填一次固定地址即可，后续 `0.2.x` 内核升级无需再改动或重发 Creator；运行期也可通过 `HARNESS_AGENT_MANIFEST_URL` 覆盖）；
     - `packages/creator/scripts/fetch-harness-agent.mjs` 随包发布，默认落盘到按版本隔离的本机缓存：`%LOCALAPPDATA%\HarnessWorkbench\versions\<version>-<sha256前8位>\`（POSIX 为 `~/.harness-workbench/versions/<version>-<sha8>/`）并原子写入 `current.json` 指针，自动 GC 默认最多保留 2 份历史目录（支持显式 `--target-dir` / `HARNESS_AGENT_DIR` 单目录覆盖）；
     - 安装 `@za38.03/agent-ui-creator` 时 `postinstall`（`--best-effort`）尽力拉取一次；若安装阶段跳过了生命周期脚本，**启动 Creator 时会自动兜底后台下载并在首次对话前无缝等待就绪**；
     - 本地已有内核时，启动 Creator **0 秒阻塞**立即以现有版本运行，同时后台异步请求 `agent-manifest.json`（3 秒超时，断网静默）→ 若远端 `version` 或 `sha256` 变化且满足 `versionRange`，静默下载解压到新版本目录、原子切换 `current.json`、清理多余旧版（保留当前运行目录 + 最多 2 份），终端仅输出一行提示“下次重启 Creator 自动生效”；若远端发布不兼容大版本（如 `0.3.0`），拒绝覆盖并提示升级 `@za38.03/agent-ui-creator`；设置 `HARNESS_AUTO_UPDATE=0` 可临时关闭后台检查；
     - 也提供显式命令 `pnpm fetch:agent`（或 `node node_modules/@za38.03/agent-ui-creator/scripts/fetch-harness-agent.mjs`），支持 `--from-dir <离线目录>`、`--manifest <url>`、`--version <精确版本>`、`--version-range <范围>`、`--keep <份数>`、`--force`、`--dry-run`。
   - `packages/creator/src/agent/acp/discovery.ts` 自动发现优先级：
     `CREATOR_ACP_EXECUTABLE` > 已安装的 `@za38.03/harness-agent-<platform>-<arch>`（npm 备选通道）> 显式目录覆盖（`HARNESS_AGENT_DIR` > `HARNESS_BUNDLED_AGENT_DIR`）> 本机多版本缓存（`%LOCALAPPDATA%\HarnessWorkbench\current.json` → 扫描 `versions/*` 最高兼容版 → 兼容兜底旧单目录 `agent/`；POSIX 对应 `~/.harness-workbench/`）> `VIRTUAL_ENV` > `PATH`。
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
# 1. 拉取并校验解压到本机多版本缓存（%LOCALAPPDATA%\HarnessWorkbench\versions\<ver>-<sha8>\ + current.json）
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
# 1. 仅在内网发版分支将 packages/creator/package.json 中的 harnessAgent 填入固定对象存储清单地址
#    "harnessAgent": { "versionRange": ">=0.2.0-0 <0.3.0", "manifestUrl": "https://<内网对象存储>/<固定目录>/agent-manifest.json" }
#    （切勿把内网测试 URL 或私密凭据合回公共/外网分支；后续 0.2.x 内核更新无需改此处也不需重发 Creator）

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

# 4. 运行核心 ACP、后台更新、进程与 fetch:agent 回归测试
pnpm --filter @za38.03/agent-ui-creator exec vitest run tests/acp-discovery.test.ts tests/acp-kernel-updater.test.ts tests/acp-client.test.ts tests/acp-policy.test.ts tests/creator-node-process.test.ts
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
   观察安装日志：`postinstall` 应自动调用 `fetch-harness-agent.mjs --best-effort` 下载并校验内核到 `%LOCALAPPDATA%\HarnessWorkbench\versions\<ver>-<sha8>\` 并写入 `current.json`（若包管理器禁用了生命周期脚本，启动 Creator 时也会自动在后台拉取并在首次对话前无缝等待就绪，亦可手动执行 `node node_modules\@za38.03\agent-ui-creator\scripts\fetch-harness-agent.mjs`）。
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
   - `/health` 返回 `engine: "acp"` 与当前 `kernelVersion`；
   - 浏览器打开页面中的 **Creator Agent** 入口发消息，正常流式返回模型回答与工具调用，无 Creator MCP/Skill 注入；
   - 对话结束后检查 `%LOCALAPPDATA%\HarnessWorkbench\versions\<ver>-<sha8>\python` 下**没有新增 `__pycache__` 目录**；
   - 升级验证：对象存储固定目录先上传新版 `.tgz` 再覆盖 `agent-manifest.json`，重启前终端提示“已后台就绪 Harness 内核 `<新版本>`，下次重启 Creator 自动生效”，再次重启后 `/health` 的 `kernelVersion` 切换为新版本且 `versions/` 自动 GC 保留最多 2 份；
   - 回滚验证：将旧版 `agent-manifest.json` 覆盖回对象存储，启动 Creator 后自动 0 流量切回已缓存旧版并提示下次重启生效；
   - 若用户本机已安装其他版本 Python 或 `.venv`，确认 Harness 使用独立 `-I -B -X utf8` Python，不干扰用户既有 Python 环境；
   - 若显式在 `.env.local` 设置 `CREATOR_RUNTIME_ENGINE=builtin`，仍可正常切回旧内置 TS 引擎兜底。

---

## 五、常见问题与安全红线

- **若报 `CREATOR_ACP_AGENT_NOT_FOUND`**：
  1. 检查 `%LOCALAPPDATA%\HarnessWorkbench\current.json` 与对应 `versions\<ver>-<sha8>\python\python.exe`（或旧 `agent\python\python.exe`）是否存在；若不存在，手动运行一次 `fetch-harness-agent.mjs` 查看具体网络/校验日志；
  2. 检查是否运行在 Windows x64 平台，以及远端清单版本是否落在 `harnessAgent.versionRange`（默认 `>=0.2.0-0 <0.3.0`）内；
  3. 临时排障可设 `HARNESS_AGENT_DIR=<已解压目录>` 或 `CREATOR_ACP_EXECUTABLE=<绝对路径到 harness-agent.exe>`；需要禁用后台检查时设 `HARNESS_AUTO_UPDATE=0`。
- **若需排查 Harness 子进程内部错误**：查看 `%USERPROFILE%\.harness\logs\agent-*.active.jsonl`。
- **安全红线**：
  - 严禁把 API Key、内网 Token、内网私有测试 URL 或本机路径提交到公共 Git 分支或写入文档；
  - 严禁修改 `examples/creator-*` 维护示例或让业务生产构建引入 Creator / Harness 依赖。
