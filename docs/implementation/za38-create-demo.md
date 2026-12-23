# za38 create 演示操作文档

用一个命令同时生成 **Agent UI 前端工程** 和 **Python 后端工程**，用于给同事演示统一脚手架的完整流程。

本演示需要内网提供的后端脚手架和包源。实现细节见 [Creator 脚手架说明](../../packages/creator/docs/scaffold.md)。

---

## 1. 前置条件（演示前一次配置）

| 依赖 | 要求 | 说明 |
|---|---|---|
| Node.js | 20 / 22 / 24（`^20.0.0 \|\| ^22.0.0 \|\| ^24.22.1`） | 运行 Creator 和前端 |
| pnpm | 已安装并可用 | 安装依赖、启动前端 |
| Python | 3.11 及以上 | 后端运行环境 |
| 后端 CLI | `za38-02-agent-core-cli` >= 0.1.8，装在**当前可用的 Python 环境**里 | `za38 create` 只检查，不自动安装 |
| uv | 已安装 | 生成后安装后端依赖；缺少时保留工程并提示补装 |

Windows 注意：

- 先激活装有后端 CLI 的虚拟环境（或确保它的 `Scripts` 在 `PATH` 中），否则会提示找不到后端脚手架包。
- 验证：`python -c "import za38_02_agent_core_cli"` 能通过即可。
- Git Bash 和 PowerShell 均可。

演示前建议确认后端 CLI 是最新版：

```sh
pnpm exec za38 backend upgrade --dry-run   # 查看解释器、当前/最新版本与按终端选择的升级命令
pnpm exec za38 backend upgrade             # 交互确认后升级
```

`za38 create` 对后端脚手架包只做版本检查：发现已安装版本落后时只打印提示和升级命令，不会自动升级。Windows 的提示会按终端给出 `cmd` 与 `PowerShell` 两条写法，选自己正在用的那条执行即可。

安装 Creator（在演示用的空目录或工作区根目录）：

```sh
pnpm add -D @za38.03/agent-ui-creator
```

安装后可用的命令：`pnpm exec za38 ...`；如果用全局安装，也可以直接写 `za38 ...`。

---

## 2. 三条演示命令

### 2.1 交互式创建（推荐作为开场）

```sh
pnpm exec za38 create my-app
```

按提示选择：

1. 内容：`1` 仅前端 / `2` 仅后端 / `3` 前端 + 后端
2. 前端模板（仅前端或双端时）：`1` 助手 / `2` 嵌入式 / `3` 工作台（回车默认 3）

生成后默认自动执行 `pnpm install`（前端）和 `uv sync`（后端）。演示时想跳过安装，可加 `--no-install`。

### 2.2 前端 + 后端（固定骨架）

```sh
pnpm exec za38 create my-app --template platform --backend
```

后端调用 `python -m za38_02_agent_core_cli init`，生成单 Agent 骨架，前端接口为：

```text
/chat-agui
```

### 2.3 按 YAML 生成后端（本次新增能力）

```sh
pnpm exec za38 create my-app --template platform --backend-spec ./spec.yaml --no-install
```

- `--backend-spec` 隐含 `--backend`，同样检查 Python 和后端 CLI。
- 后端调用 `generate`，每个顶层 Agent 生成一个目录并注册 `/<Agent>` 前缀。
- 前端接口自动写成 `/<Agent>/chat-agui`。
- YAML 有多个顶层 Agent 时必须指定：

```sh
pnpm exec za38 create my-app --template platform \
  --backend-spec ./spec.yaml --backend-agent agent_b --no-install
```

演示用 `spec.yaml`（密钥建议用 `${ENV_NAME}` 引用环境变量）：

```yaml
agent_a:
  version: 1.0.0
  name: agent_a
  description: 演示 Agent A
  template: simple
  model:
    name: "${TOOLKIT_MODEL}"
    host: "${TOOLKIT_HOST}"
    api_key: "${TOOLKIT_API_KEY}"
  system_prompt: 你是 A

agent_b:
  version: 1.0.0
  name: agent_b
  description: 演示 Agent B
  template: simple
  model:
    name: "${TOOLKIT_MODEL}"
    host: "${TOOLKIT_HOST}"
    api_key: "${TOOLKIT_API_KEY}"
  system_prompt: 你是 B
```

如果 YAML 里确实有明文密钥（不推荐，仅演示时可临时使用），创建时加 `--allow-plaintext-secrets` 放行；该 flag 只能与 `--backend-spec` 一起使用，是否放行最终仍由后端校验决定。

---

## 3. 生成结果

双端工程的目录：

```text
my-app/
├─ .agent-ui/workspace.json      # 记录实际布局（单端为 .，双端为 frontend/backend）
├─ README.md
├─ frontend/
│  ├─ src/backend-connection.json # 前端实际读取的对话接口与后端来源
│  └─ ...
└─ backend/
   ├─ main.py                    # 注册各 Agent 路由
   ├─ demo_agent/                # generate 时每个 Agent 一个目录
   └─ ...
```

仅前端或仅后端时，文件直接生成在目标目录，不额外套 `frontend/` / `backend/`。

`frontend/src/backend-connection.json` 示例：

```json
{
  "endpoint": "/agent_b/chat-agui",
  "origin": "http://127.0.0.1:8080"
}
```

此例的流式请求走 `/agent_b/chat-agui`，会话历史走 `/agent_b/chat`。启动后分别验证发送消息和刷新历史。

- `origin` 默认 `http://127.0.0.1:8080`，用 `--backend-port 8081` 修改。
- `--backend-config ./existing.yaml` 可读取**已有后端** YAML 只改前端接口，不生成后端，也不能与 `--backend-spec` 同时使用。

---

## 4. 启动与演示

进入前端目录：

```sh
cd my-app/frontend
pnpm install        # 演示时若用了 --no-install 需要补装
pnpm dev            # 启动前端页面
```

创建后终端会提示后续命令：

```text
请在以下目录执行后续命令：...\my-app\frontend
启动前端：在以上目录执行 pnpm dev。
打开 Creator：在前端目录执行 pnpm dev:creator。
启动后端：在 ...\my-app\backend 执行 uv run python main.py。
```

- Creator 配置固定放在**总工程根目录**的 `.agent-ui/creator/.env.local`，只在服务端读取，不会打进生产构建。
- 后端启动前准备好环境变量（`TOOLKIT_MODEL`、`TOOLKIT_HOST`、`TOOLKIT_API_KEY`）；缺失时请求会失败，但进程可以启动到鉴权层。
- 前端生产构建不依赖 Creator：`pnpm build` 可独立完成。

---

## 5. 演示脚本（约 15 分钟）

0. **展示版本维护（可选，1 分钟）**

   ```sh
   pnpm exec za38 backend upgrade --dry-run
   ```

   讲：这里显示创建时会用的解释器、当前版本、最新版本和将执行的命令；`create` 发现落后只提示，升级必须用户显式执行。

1. **展示环境自检 + init 生成**

   ```sh
   pnpm exec za38 create demo-app --template platform --backend --no-install
   ```

   讲：Python 版本、后端包版本、生成命令都会打印出来；不满足只给出安装/升级命令并停止、不创建文件。满足时生成固定单 Agent 骨架，接口 `/chat-agui`。

2. **展示交互模式**

   ```sh
   pnpm exec za38 create demo-ui
   ```

   选择 `1` 仅前端、模板 `3`，展示模板选择与目录结构。

3. **展示 YAML 生成**

   ```sh
   pnpm exec za38 create demo-agent --template platform \
     --backend-spec ./spec.yaml --backend-agent agent_b --no-install
   ```

   讲：`backend/agent_a/`、`backend/agent_b/`，`main.py` 注册 `/<dir>` 前缀，前端接口 `/agent_b/chat-agui`。

4. **展示校验失败不落盘**

   ```sh
   pnpm exec za38 create demo-bad --template platform --backend-spec ./spec.yaml --no-install
   ```

   预期报错：`YAML 包含多个顶层 Agent（agent_a, agent_b），请用 --backend-agent 指定...`，并且 `demo-bad` **未创建**。

5. **启动验证**

   ```sh
   cd demo-agent/frontend
   pnpm install && pnpm dev
   ```

6. **收尾**：进入页面，打开 Creator（`pnpm dev:creator`），说明 Creator 是开发期工具，生成工程可独立构建部署。

---

## 6. 常见问题

| 现象 | 原因 / 处理 |
|---|---|
| `未找到可用的 Python。后端需要 Python 3.11 或以上。` | 安装 Python 3.11+，或激活正确的虚拟环境后重试 |
| `已在当前 Python 环境中找到...` 但版本低于 0.1.8 / 未安装 | 按提示执行 `pip install za38-02-agent-core-cli` 或 `--upgrade`；也可以直接运行 `za38 backend upgrade`，然后重新创建 |
| `发现后端脚手架新版本 ...` | 只是提示，不阻塞创建；按提示选当前终端的命令升级，或运行 `za38 backend upgrade` |
| `za38 backend upgrade` 提示无法检查最新版 | 离线、环境没有 pip 或内网源不可达；按输出的手动命令执行，或配置可信内网源后重试 |
| `目录已存在，未覆盖已有文件` | 目标必须是新目录；换一个名字。需要重来先自行删除旧目录 |
| `YAML 包含多个顶层 Agent（...），请用 --backend-agent...` | 加 `--backend-agent <名称>`，或把 YAML 精简为目标 Agent |
| `--backend-agent 指定的 Agent 不存在` | 名称必须与 YAML 顶层键完全一致 |
| `--backend-spec 与 --backend-config 不能同时使用` | 二选一：生成后端用 spec，只改接口用 config |
| `--backend-config 与 --backend 不能同时使用` | 读取已有 YAML 只改接口时不要再加 `--backend` |
| `YAML 中的明文密钥会被拒绝` | 改成 `${ENV_NAME}` 引用环境变量；确需临时放行可加 `--allow-plaintext-secrets`（仅能与 `--backend-spec` 同用） |
| `未找到 uv，已跳过后端依赖安装` | 安装 uv，或进入 backend 目录手动执行 `uv sync` |
| `前端依赖安装失败...` | 检查内网 npm 源与凭据，进入 frontend 目录手动 `pnpm install` |
| 后端依赖安装失败 | 多为内网 PyPI 源不可达或包版本缺失；进入 backend 目录手动 `uv sync` 查看具体原因 |

说明：环境检查失败时 Creator **不会**自动安装 Python、后端包或修改系统环境，只会打印命令，由使用者自行执行。

---

## 7. 演示时的边界提醒

- Creator 只用于开发期，生成的前端不依赖 Creator 包即可构建、部署。
- 不要往已有目录里创建，`za38 create` 不会覆盖任何已有文件。
- 不要为了跑通演示临时关闭明文密钥检查，密钥统一走环境变量。
- 后端依赖能否安装取决于当前网络能否访问内网 PyPI；演示前先在一台机器上跑通 `uv sync`。
