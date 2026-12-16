# 内网 AI 执行指南：集成 Harness Agent 平台包并发布 Creator

本文档面向企业内网环境中的 AI 助手与发包维护者，说明当前 `dev_acp` 分支已完成哪些改造，以及在内网 Windows x64 环境下如何完成锁文件更新、验证、发布 `@za38.03/agent-ui-creator` 与终端用户零 Python 验收。

---

## 一、本仓库已完成的能力改造

以下改动已落在当前分支，无需重复开发：

1. **默认启用 ACP 裸跑模式**：
   - `packages/creator/src/creatorRuntimeConfig.ts`：`CREATOR_RUNTIME_ENGINE` 默认改为 `"acp"`（原内置 TS 引擎保留为显式 `CREATOR_RUNTIME_ENGINE=builtin` 回退）。
   - `packages/creator/src/agent/acp/acpRunner.ts`：`CREATOR_ACP_BARE` 默认保持 `"1"`（纯 Harness 裸跑，不注入 Creator 领域 MCP、Skills、首轮领域提示词和外层自动补修）；同时兼容 `CREATOR_AGENT_MODE=echo` 以支持离线验包和进程测试。
2. **Windows x64 平台内核包依赖与自动探测**：
   - `packages/creator/package.json` 已在 `optionalDependencies` 中精确锁定 `"@za38.03/harness-agent-win32-x64": "0.2.0"`（不含 Electron 桌面端，不迁移 `harness-code` 源码）。
   - `packages/creator/src/agent/acp/discovery.ts` 新增 `source: "npm"` 自动发现，优先级为：
     `CREATOR_ACP_EXECUTABLE` > 已安装的 `@za38.03/harness-agent-<platform>-<arch>` > `bundled` > `VIRTUAL_ENV` > `PATH`。
   - 独立包统一使用 `python/python.exe -I -B -X utf8 -m harness_agent acp` 启动（`-I` 隔离宿主 Python、`-B` 禁止往只读/pnpm 硬链接的 `node_modules` 写 `__pycache__`、`-X utf8` 强制 UTF-8 编码）。
3. **模型配置统一走 Creator（`.agent-ui/creator/.env.local`）**：
   - `discovery.ts` 继续剥离原始 `CREATOR_MODEL_*` 环境变量（避免向子进程泄漏未约定键），同时将 Creator 配置自动映射为 Harness 标准环境变量注入子进程：
     - `CREATOR_MODEL_BASE_URL` -> `HARNESS_BASE_URL`
     - `CREATOR_MODEL_NAME` -> `HARNESS_MODEL`（配置了 Base URL 且未填模型名时默认 `mimo-v2.5-pro`）
     - `CREATOR_MODEL_API_KEY` -> `HARNESS_API_KEY`（配合 `HARNESS_API_KEY_ENV=HARNESS_API_KEY`）
     - 合法的 `CREATOR_MODEL_TIMEOUT_SECONDS` / `CREATOR_MODEL_MAX_RETRIES` -> `HARNESS_TIMEOUT_SECONDS` / `HARNESS_MAX_RETRIES`
   - 终端用户只需维护原来的 `.agent-ui/creator/.env.local`，**无需安装 Python，也无需单独编写 `~/.harness/config.toml`**。

---

## 二、内网发包前置条件（严格先后顺序）

**必须先在 `harness-code` 仓库完成 `@za38.03/harness-agent-win32-x64@0.2.0` 的内网 npm 发布**（详见 `harness-code` 仓库的 `docs/user/内网AI发包指南-harness-agent-npm.md`），再在本仓库执行以下流程。

原因：外网公共 npm 源中不存在 `@za38.03/harness-agent-win32-x64@0.2.0`，因此外网交付时未改写 `pnpm-lock.yaml`；内网发布该包后，需要在本仓库刷新一次 `pnpm-lock.yaml` 并重新构建收据。

---

## 三、内网 AI 标准执行步骤（Windows x64）

```powershell
# 1. 确认目标内核包已在内网 npm 源可见
npm view @za38.03/harness-agent-win32-x64@0.2.0 version os cpu --registry https://<内网npm源地址>

# 2. 核对 packages/creator/package.json 中 optionalDependencies 的版本号与第 1 步完全一致
#    （若内核包版本号不是 0.2.0，需改为对应精确版本号，严禁使用 ^ 或 ~）

# 3. 更新锁文件并安装依赖（将 Windows 平台包纳入 pnpm-lock.yaml）
pnpm install --no-frozen-lockfile

# 4. 如本次发布涉及 @za38.03/agent-ui-creator 升版，务必按仓库发布规范更新 releases/compatibility.json
#    （参考 AGENTS.md 的“发布备忘录”，勿绕过 check:release-metadata）

# 5. 执行依赖锁版检查、全量公开包构建、类型检查与构建完整性检查
pnpm check:dependency-pins
pnpm build:package
pnpm --filter @za38.03/agent-ui-creator typecheck
pnpm check:build
pnpm check:release-metadata
pnpm check:package-integrity

# 6. 运行核心 ACP 与进程回归测试
pnpm --filter @za38.03/agent-ui-creator exec vitest run tests/acp-discovery.test.ts tests/acp-client.test.ts tests/acp-policy.test.ts tests/creator-node-process.test.ts
node scripts/verify-public-packages.mjs

# 7. 发布到内网 npm 源（由人工确认版本和凭据后执行）
pnpm publish -r --no-git-checks
```

> **已知无关基线说明**（不要误判为本次改动引入）：
> - `scripts/package-ownership.test.mjs` 第 1 条存在上游 `dev` 分支遗留断言 `publicModules.length === 6`（实际公开包已收敛为 5 个）；
> - `packages/plugins/tests/web-component-element.test.tsx` 存在上游 `dev` 遗留类型报错。

---

## 四、干净 Windows 机器端到端验收清单（目标机无需安装 Python）

找一台**未安装 Python、未安装 `uv`、未安装 Harness 桌面端**的 Windows x64 机器，在任意测试前端工程中验收：

1. 安装开发依赖：
   ```powershell
   pnpm add -D @za38.03/agent-ui-creator
   ```
   确认 `node_modules` 中已自动安装 `@za38.03/harness-agent-win32-x64`（含 `bundle-manifest.json` 和 `python\python.exe`）。
2. 在测试工程目录创建 `.agent-ui\creator\.env.local`（不要提交到 Git）：
   ```env
   CREATOR_MODEL_BASE_URL=https://<内网模型网关>/v1
   CREATOR_MODEL_API_KEY=<测试用Key>
   CREATOR_MODEL_NAME=<内网模型名称>
   ```
   （无需配置 `CREATOR_RUNTIME_ENGINE`，也无需创建 `~/.harness/config.toml`。）
3. 启动 Creator 并发起对话：
   ```powershell
   npx agent-ui-creator --port 47832
   ```
   或直接执行单次对话冒烟：
   ```powershell
   npx agent-ui-creator --message "你好，请介绍一下当前目录"
   ```
4. 验收通过标准：
   - `/health` 返回 `engine: "acp"`；
   - 能正常流式返回模型回答与工具调用，且无 Creator MCP/Skill 注入；
   - 对话结束后检查 `node_modules\...\.pnpm\...\@za38.03\harness-agent-win32-x64\python` 下**没有新增 `__pycache__` 目录**；
   - 若显式在 `.env.local` 设置 `CREATOR_RUNTIME_ENGINE=builtin`，仍可正常切回旧内置 TS 引擎兜底。

---

## 五、常见问题与安全红线

- **若报 `CREATOR_ACP_AGENT_NOT_FOUND`**：
  1. 检查用户是否开启了 `--no-optional`（禁用了 `optionalDependencies`）；
  2. 检查是否运行在 Windows x64 Node.js 上（若用了 ARM64/32位 Node，不会自动安装 `win32-x64` 包）；
  3. 临时排障可设 `CREATOR_ACP_EXECUTABLE=<绝对路径到 harness-agent.exe>` 验证是否为发现层问题。
- **若需排查 Harness 子进程内部错误**：查看 `%USERPROFILE%\.harness\logs\agent-*.active.jsonl`。
- **安全红线**：
  - 严禁把 API Key、内网 Token、网关凭据或本机路径提交到 Git 或写入文档；
  - 严禁修改 `examples/creator-*` 维护示例或让业务生产构建引入 Creator / Harness 依赖。
