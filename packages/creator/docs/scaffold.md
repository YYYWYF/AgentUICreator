# za38 创建工程

安装现有的 `@za38.03/agent-ui-creator` 包后，使用 `za38 create` 生成工程文件。默认在生成后用 `pnpm install` / `uv sync` 安装前后端依赖；`--no-install` 只生成文件。依赖安装可能生成锁文件和项目级虚拟环境。仅生成前端或对接已有后端时，无需安装 Python 或内网工具。

```sh
za38 create my-app
za38 create my-app --template assistant
za38 create my-app --backend
za38 create my-app --backend --backend-port 8081
za38 create my-app --backend --python /usr/local/bin/python3.12
za38 create my-app --backend --no-install
```

交互模式先选择仅前端、仅后端或两者，再通过数字选择前端模板：`1` 助手（`assistant`）、`2` 嵌入式（`embedded`）、`3` 工作台（`platform`），回车默认 `3`。也保留直接输入模板名称的方式。`--template` 参数仍使用模板名称。非交互模式默认仅前端、`platform`；`-y` 使用默认值。目标必须是尚不存在的新目录，已有文件不会被覆盖。

`--backend-port` 只设置前端开发代理使用的后端来源（`http://127.0.0.1:<端口>`），不会修改后端自身的监听端口，也不在创建后启动任何进程；它需要和 `--backend`、`--backend-spec` 或 `--backend-config` 一起使用。

只选前端，直接生成到目标目录：

```text
my-app/
├─ .agent-ui/workspace.json
├─ README.md
├─ package.json
├─ index.html
├─ tsconfig.json
├─ vite.config.ts
├─ .gitignore
└─ src/
   ├─ main.tsx
   ├─ App.tsx
   ├─ AgentMount.tsx
   ├─ host.css
   ├─ backend-connection.json
   └─ agent-ui/                 # 原有 Bootstrap 生成的 UI 与所选 Shell
```

只选后端时，后端工程文件也直接生成到目标目录，不增加 `backend/` 包装目录。前后端都选时才分目录：

```text
my-app/
├─ .agent-ui/workspace.json
├─ README.md
├─ frontend/
│  ├─ package.json
│  ├─ vite.config.ts
│  └─ src/agent-ui/
└─ backend/
   └─ 后端工程文件……
```

前端是完整的 React + Vite Host 工程，工程级目录不再叫 `agent-ui`；`src/agent-ui/` 仍保留为内部 UI 源码目录。Host 固定模板由 Creator 包内的 `templates/agent-ui-host/` 持有并随包交付；创建时整套复制，再复用原有 Bootstrap 初始化所选 UI，不依赖仓库中的 examples，也不复制官方 Plugin 实现。

在实际前端工程目录中，使用原有的 `dev` 脚本启动前端、`dev:creator` 脚本启动 Creator，从前端页面打开 Creator。仅前端时直接在目标目录运行，Creator 的 `--project . --config-root .` 指向当前工程；双端时在 `frontend/` 运行，使用 `--project . --config-root ..`。还保留 `typecheck`、`test` 和 `build` 脚本；`test` 当前执行类型检查。Creator 配置始终放在总工程根目录的 `.agent-ui/creator/.env.local`，仅在服务端读取。

`.agent-ui/workspace.json` 使用相对目录记录实际布局：单端为 `.`，双端分别为 `frontend` 和 `backend`。仅前端时，原有 UI 工程记录 `.agent-ui/project.json` 与该记录共存；双端 UI 记录位于 `frontend/.agent-ui/project.json`。不会迁移已有工程或覆盖模板已有的 `.gitignore`、README。

原有 `agent-ui-creator` 无子命令、`--project`、`--config-root`、`--message` 等用法保持不变，不新增 `agent-ui-creator create`。`za38` 不转发前端命令、不打开工作台，也不启动前端服务。

## 对话接口

如果已经有后端 YAML，创建时可以显式指定：

```sh
za38 create my-app --template platform --backend-config ./my.yaml
```

对于下面的结构：

```yaml
personal_agent:
  name: Example
```

新建前端将流式接口 `/personal_agent/chat-agui` 写入 `src/backend-connection.json`。Host 默认将历史接口设为同一前缀下的 `/personal_agent/chat`，保留项目显式设置的 `conversationConnection.endpoint`。指定 `--backend-port` 后，Vite 将这两类请求转发到配置的本地端口。未指定端口的 `--backend-config` 沿用同源请求。已有工程不会自动改写。

只读取 YAML 顶层名称，不使用嵌套的模型服务地址，也不复制提示词、密钥或 YAML 原文到前端。YAML 不合法、缺少有效名称或存在多个顶层 Agent 时会明确报错，不猜测目标。没有提供 YAML 时保留模板原来的 `/chat-agui`。

`--backend-config` 只用于连接已有后端，不会生成后端，也不能与 `--backend` 同时使用；交互模式下提供该参数时不会询问“前端和后端”。需要由同一份 YAML 生成本地后端并让前端连接它时，使用下一节的 `--backend-spec`。

选择后端模板时不需要 YAML：`za38 create` 调用后端 `init` 生成单 Agent 工程，前端直接使用 `/chat-agui`。Creator 的临时预览连接与应用自己的正式对话接口相互独立。

## 从 YAML 生成后端

需要让后端代码由 YAML 生成时，使用 `--backend-spec`：

```sh
za38 create my-app --template platform --backend-spec ./spec.yaml
za38 create my-app --template platform --backend-spec ./spec.yaml --backend-agent agent_b
za38 create my-app --template platform --backend-spec ./spec.yaml --allow-plaintext-secrets
```

YAML 中直接写明文密钥时默认会被后端生成器拒绝。确认密钥来源可信且只用于本地开发时，可加 `--allow-plaintext-secrets` 将其透传给 `za38_02_agent_core_cli generate`；该参数只影响后端代码生成，不能替代 `--backend-spec`。校验由后端生成器负责，`${ENV_NAME}`、空字符串、`null` 都会直接通过；写成 `${ENV_NAME:默认值}` 时默认值本身就是明文，仍会被拒绝，请改用纯 `${ENV_NAME}` 并把值放进后端 `.env`。

`--backend-spec` 隐含 `--backend`：同样会检查 Python 3.11+ 和后端脚手架包版本，然后在预留的后端目录执行 `python -m za38_02_agent_core_cli generate <YAML> -o <目录> --force`。`--force` 仅用于写入 `za38 create` 已独占创建的空目录；已有工程仍不能作为目标。

- 与 `--backend` 的区别：`--backend` 用 `init` 生成固定的单 Agent 骨架，接口是 `/chat-agui`；`--backend-spec` 用 `generate` 按 YAML 生成，每个顶层 Agent 一个目录，并注册 `/<Agent>` 前缀，因此前端接口是 `/<Agent>/chat-agui`。
- 与 `--backend-config` 的区别：`--backend-config` 只读取已有 YAML 覆盖前端接口，不生成后端；`--backend-spec` 会真正生成后端代码。两者不能同时使用。
- YAML 只有一个顶层 Agent 时自动选中；有多个时必须用 `--backend-agent <名称>` 指定前端连接的 Agent，否则报错并列出可选名称，不创建任何工程文件。
- `--backend-agent` 需要与 `--backend-spec` 一起使用。
- YAML 顶层名必须是合法的路由段（不能包含 `/`、`\`、空白、`?`、`#` 等）。与后端一致，YAML 中的明文密钥默认会被拒绝，请改用 `${ENV_NAME}` 引用环境变量；确需本地生成时加 `--allow-plaintext-secrets`。

## 后端创建

选择后端时才检查 Python 和后端脚手架包：

```sh
za38 create my-app --backend
za38 create my-backend --frontend none --backend
```

检查顺序：

1. 检查 Python 3.11 及以上。默认优先使用当前进程 `PATH` 中的第一个 `python`（Windows 包括 `.bat` / `.cmd` 包装命令）；仅当它不可用或版本过低时，才查找当前虚拟环境、Conda、其他 PATH 解释器、Windows `py` 启动器、常见安装目录和已安装的 uv 解释器；不下载解释器。可用 `--python <路径>` 或环境变量 `ZA38_PYTHON` 指定解释器，`--python` 优先；指定命令名时只检查 PATH 中的第一个匹配项，指定路径时只检查该路径。Windows 的 Microsoft Store 应用执行别名不会被当作 Python。版本探测使用 `-I -S`，不加载当前目录和用户启动配置。
2. 没有 Python 或版本过低时，输出对应系统的安装、验证命令，由用户自行执行；**不修改本地环境**。指定了解释器却不可用时，只提示该解释器不可用，不会回退到其他解释器。
3. 读取所选解释器中的包安装元数据，检查后端脚手架包 `za38-02-agent-core-cli` 是否存在且版本不低于 `0.1.8`；不会导入后端业务代码或自动安装。探测使用 `-P`，保留虚拟环境和用户级安装目录，不会切换到其他解释器。只有明确返回 `PackageNotFoundError` 才提示缺包；探测异常时显示无法确认，并附上选中的解释器路径。缺包时显示该解释器的 `-m pip install za38-02-agent-core-cli`，版本过低时显示升级命令，两种情况都会停止，不创建任何工程文件。Windows 上这两类命令会按终端给出两条可选写法（`cmd："C:\...\python.exe" -m pip ...` 与 `PowerShell：& 'C:\...\python.exe' -m pip ...`），按自己当前使用的终端选一条执行即可——`&` 在 `cmd` 中不是调用运算符，PowerShell 也不会执行不带 `&` 的裸引号路径。如果确认已安装仍提示缺包，通常是把包装进了另一个解释器：用 `python -c "import sys; print(sys.executable)"` 查看实际路径，再用 `--python` 指向它。
4. 已安装且达标时，额外用所选解释器做一次**只读**最新版查询（`-m pip install --dry-run --ignore-installed --no-deps --report -`，超时 5 秒）。不使用 `pip index versions`：该子命令只读 `global.trusted-host`，不读 `install.trusted-host`，在内网明文 http 源上会被拒绝。发现新版本时只输出提示和升级命令，不影响本次创建；查询失败（离线、没有 pip、无法访问包源）时静默跳过，不改变任何行为。
5. 环境就绪后，在预留的后端目录执行 `python -m za38_02_agent_core_cli init <目录>`。使用模块名而不是 `za38-agent-core` 命令，避免与旧版同名包冲突。
6. 前端写入 `src/backend-connection.json`：`endpoint` 为 `/chat-agui`，`origin` 为 `http://127.0.0.1:8080`（后端模板默认端口）。开发时由 Vite 按 `origin` 代理；生产部署需要反向代理或 CORS。后端使用其他端口时，创建时指定 `--backend-port`，例如 `za38 create my-app --backend --backend-port 8081`；已有工程也可以直接修改该文件中的 `origin`。

后端创建失败时保留已生成文件并报告原因，不自动删除工程，也不运行构建或测试。

## 升级后端脚手架

`za38 create` 不会自动升级用户环境。需要升级时显式执行：

```sh
za38 backend upgrade --dry-run   # 只查看解释器、当前版本、最新版本和将执行的命令
za38 backend upgrade             # 交互确认后执行
za38 backend upgrade -y          # 跳过确认
za38 backend upgrade --python "C:\Python312\python.exe"   # 指定要升级的解释器
```

该命令对当前解释器执行 `pip install --upgrade za38-02-agent-core-cli`，由 pip 解析所需依赖。执行后复查包版本，无法确认时提示用户核对环境。解释器默认取 `PATH` 中的 `python`，可用 `--python` 或 `ZA38_PYTHON` 指定，与 `za38 create` 的解析规则一致。Windows 上展示的升级命令按终端给出两条可选写法，选自己正在用的那条执行即可。环境没有 pip 时提示改用 `uv pip install --python <解释器> --upgrade za38-02-agent-core-cli`。最新版查询走 `-m pip install --dry-run --ignore-installed --no-deps --report -`，与真实安装使用同一套索引与信任配置；无法访问包源或不了解最新版本时只提示手动执行上面的命令，不修改环境。

## 依赖安装

默认在工程文件生成后执行：

- 后端：`uv sync --python <检测到的主版本.次版本> --no-python-downloads`，在 `backend/`（或仅后端时的目标目录）创建项目级 `.venv`，不修改全局 Python 环境。
- 前端：`pnpm install`，在前端工程目录执行。

工具缺失或安装失败时会保留工程文件、提示补装命令并以非零状态退出。使用 `--no-install` 可完全跳过依赖安装。

只创建前端时不检查 Python 或后端包；`--backend-config` 只用于读取已有 YAML 并替换前端对话接口，也不会触发后端环境检查或后端创建。

## 与业务插件命令的关系

`za38 plugin create`、`pack`、`install` 使用已有工程。单端和双端目标沿用 `.agent-ui/workspace.json`。纯前端操作和封装已有的 `--backend-archive` 均不探测 Python。内网脚手架的 `init` 和 `generate` 只负责新建工程。业务插件的整工程导出和 ZIP 加载各有独立命令，当前尚未配置，相关操作会明确停止。使用 `za38 plugin --help` 查看插件命令。
