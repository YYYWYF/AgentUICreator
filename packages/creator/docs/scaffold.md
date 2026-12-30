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

## 新建工作台时接入

选择工作台后，脚手架询问「是否需要接入一事通登录？」。默认否。选择是后询问「是否在侧栏底部添加账号及退出登录入口？」。默认是。选否仍保留登录、会话服务和 Hooks。

```sh
za38 create my-app --template platform --auth yst-login -y
za38 create my-app --template platform --auth yst-login --no-account --no-install -y
```

示例任选一条。非交互或使用 `-y` 时，省略 `--auth` 将沿用普通工作台。指定 `--auth yst-login` 时默认添加账号，可用 `--with-account` 或 `--no-account` 明确选择。助手、嵌入式和仅后端工程不提供该选项。

登录选项只改前端，可配合 `--backend`、`--backend-spec` 或 `--backend-config`。前端生成后，终端会提示后端配置事项。后端仍需启用认证、登记回调并保护业务接口。使用 `--no-install` 时还需安装依赖。

## 创建示例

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

只创建前端且未指定已有后端时，`src/backend-connection.json` 中的 `autoConnectHistory` 默认为 `false`。应用使用空数据源，不请求历史会话。Creator Mock 预览仍使用模拟数据。后续接通后端后，可将 `autoConnectHistory` 设为 `true`，或直接在 `src/agent-ui/services/conversations/data-source.ts` 中指定 `conversationConnection.endpoint`。

创建时使用 `--backend`、`--backend-spec` 或 `--backend-config` 会自动接入历史会话。若接口请求失败，页面会显示错误并允许重试。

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

## 给已有工作台接入一事通登录

在前端工程或双端工作区根目录运行。命令使用目标工程已安装的官方 Plugins 包，不启动模型和后端工具。

```sh
za38 plugin add yst-login
za38 plugin add yst-login --project ./frontend --dry-run
za38 plugin add yst-login --project ./frontend --with-account --yes
```

默认询问是否在侧栏底部添加账号及退出入口，建议添加。用 `--with-account` 或 `--no-account` 明确选择。保留已有位置，跳过账号时请通过 `useAuthSession().signOut` 提供退出操作。窗助手与嵌入式沿用宿主登录。

`--dry-run` 仅显示当前计划。无交互时可先预览，再使用相同参数加 `--yes` 允许执行当次计划。未指定账号选项时，预览和 `--yes` 在标准侧栏上默认添加。开发者已定制的入口、认证或代理若不兼容，请先核对提示路径再重试。重复执行可补账号，不重复创建实例。

完成后核对后端认证、回调、`/api/auth` 路由和业务接口鉴权。命令只改造前端。

## 与业务插件命令的关系

`za38 plugin create frontend`、`pack`、`install` 使用已有工程。`create frontend` 默认不生成 `locales/` 词典与语言切换读取代码，需要多语言词典时显式传入 `--with-locales`。单端和双端目标沿用 `.agent-ui/workspace.json`。纯前端操作和封装已有的 `--backend-archive` 均不探测 Python。内网脚手架的 `init` 和 `generate` 只负责新建工程。导出与安装使用所选 Python 3.11+ 中的 `za38-02-agent-core-cli` 0.1.15 或以上，工程创建的最低版本仍为 0.1.8。可用 `--python <路径>` 覆盖 `ZA38_PYTHON`。缺包或版本过旧时只提示安装或升级命令。

命令默认使用中文，可用 `--locale en-US` 切换英文。交互向导允许在出错的字段重新输入。脚本和管道输入遇到无效字段时会停止，错误写入标准错误流。可根据提示中的参数名修正命令，例如将 `--backend-version 1.2` 改为 `--backend-version 1.2.0`。参数解析和业务校验的错误码保留在方括号中。

### 创建前端插件

```sh
za38 plugin create frontend
za38 plugin create frontend demo-plugin1 --template action
```

两条命令分别演示向导和直接指定参数。前端插件 ID 长度为 1–100 个字符，可用小写英文字母、数字和短横线，首尾不能用短横线。输入 `demoPlugin1` 时，向导会建议 `demo-plugin1`，由你修改后再继续。如果 ID 已被官方插件或当前工程占用，向导会提示更换。建议值需自行确认输入。打包时使用的业务包 ID（如 `demo.crm`）有独立的命名规则。

封装 npm 组件时，填写公开入口和具名导出，例如 `--npm @acme/widgets --export MyWidget`。向导允许原地修正输入。直接传参或使用管道时，格式错误会指出具体字段并退出，保留错误码 `BUSINESS_PLUGIN_TEMPLATE_INVALID`。无界面服务模板 `service` 不支持 `--with-locales`。

### 交互安装前端插件

运行 `za38 plugin install ./demo.crm-1.0.0.zip`。首次安装默认勾选全部可选插件。同版补装时，向导单独列出已安装并保留的可选插件，只让你勾选要新增的项。全部已安装时跳过多选。

选择立即激活并逐个调整位置后，向导按目标工程的布局、插槽容量、插件能力和渲染要求列出可选插槽。也可以保留建议或暂不放置。已有实例保留位置和启停状态。已安装但未放置的插件默认继续保持未放置，可选择兼容插槽恢复。确认前请核对预览中的依赖和未启用原因。

脚本仍可使用 `--select`、`--placement crm-query=composer.trailingActions`、`--restore` 或 `--install-only`。

### 打包一个后端插件

```sh
za38 plugin pack --id demo.crm --name 客户查询 --release 1.0.0 --backend-project ./backend --backend-source personal_agent --backend-name crm --backend-version 0.1.0 --backend-dependency "requests>=2.28"
za38 plugin pack --id demo.crm --name 客户查询 --release 1.0.0 --backend-archive ./crm.zip --out ./offline.zip
```

第一条从工程内选择一个 Agent 或已有插件目录。路径本身就是源时，可直接将其传给 `--backend-project`。自动发现多个候选时，用 `--backend-source` 指定工程内的相对路径。运行 `za38 plugin pack` 可在向导里选择并保存打包配置。旧配置会重新扫描候选目录。创建工程时的 `--backend-agent` 只选择连接路由。

业务名和发布版本由外层 ZIP 保存。Agent 源默认以目录名和 `0.1.0` 打包，已有插件目录沿用 `plugin.yaml`。中文 Agent 目录请显式传 `--backend-name`，使用字母或数字开头的 1–64 位 ASCII 名称，可含点、下划线和连字符。显式版本用 `X.Y.Z`。每个 Python 依赖重复传一次 `--backend-dependency`，内容按 PEP 508 填写。交付前核对输出的资产、文件与跳过项，同一个 Agent 内可能还有其他业务文件。

第二条逐字节封装已有 ZIP，不能混用源码选项。要联合交付，可在 `pack` 后指定前端插件 ID 并使用同样的后端选项。单个前端插件沿用前端清单的名称和版本。接入方安装外层业务 ZIP。

在打包向导中，手动填写的源目录相对于所选后端工程，不能包含 `..`，也不能经过符号链接或 Windows 目录联接。选择已有 ZIP 时，向导会先检查文件名和 ZIP 目录结构。输入有误时可以重新选择文件，之前的选项会保留。后端插件的清单和资产仍由后端工具核验。

输出目录需要提前创建。默认文件名为 `<业务包 ID>-<版本号>.zip`。如果业务版本包含 `/` 等不能用于文件名的字符，可以用 `--out ./dist/demo.crm.zip` 单独指定输出路径。目标文件已存在时，向导允许修改版本、另选文件名或取消。修改版本会沿用当前选择的输出目录，旧包会保留。

### 安装到已有后端工程

```sh
za38 plugin install ./demo.crm-1.0.0.zip --backend-project ./backend
```

1. 确认前，脚手架通过 `inspect` 和 `list` 展示内层身份、摘要、依赖、SDK、已装插件、损坏清单和私有遮蔽。联合包一次确认两端变更。`--scope frontend` 只处理前端，`--scope backend` 只处理后端。
2. 确认后，在真实工程目录取得互斥锁，复核输入、目标、列表和记录。后端按预览摘要安装到 `plugin/<后端名>/`。已有同名目录会阻止写入。默认安装到工程级。不会强制覆盖或升级。
3. 后端明确成功后，先保存工作区 `.za38/plugins/<业务 ID>.json`，再安装前端。复用同一工程级目标的同版成功记录时跳过 Python 调用，直接核对插件目录和 `plugin.yaml` 的清单格式版本、插件名及版本。目录或清单缺失、路径经过链接或身份不符时暂停联合安装。请在服务实际使用的环境中补齐依赖和环境变量，重启服务后验证业务。脚手架不执行 pip 或写环境文件。

### 安装到私有 Agent

```sh
za38 plugin install ./demo.crm-1.0.0.zip --backend-project ./backend --backend-agent personal_agent
za38 plugin install ./demo.crm-1.0.0.zip --backend-project ./backend --backend-all-agents
```

两条命令是不同范围的示例。两个参数互斥，只用于含后端的安装。`--scope` 仍选择交付端。`create --backend-agent` 仍用于选择前端连接，不会影响安装目标。

- 指定一个已有的 Agent 目录名，安装到 `<工程>/<Agent>/plugin/<插件名>/`。同名私有插件会遮蔽工程级插件。不会写入其他 Agent 的目录。
- 首次选择全部时，确认后由后端 `--all-agents` 执行。`list` 仅报告已装插件，预览会结合工程直属目录中的 `config.yaml`、已知资产目录（如 `tool/`、`prompt/`）、安装记录和已装列表核对范围。特殊工程未识别到新 Agent 时，请按目录名显式指定。候选目录更换或回执范围不明时暂停核对。
- `.za38/plugins/<业务 ID>.json` 的 `privateBackend[工程相对路径][Agent 目录名]` 分别记录业务版本和内层插件身份。再次安装私有范围会通过 `inspect`、`list` 和实际目录复核。已有成功记录时按 Agent 补装，不重复向所有 Agent 下发。
- 批量预检整体拒绝时没有成功项。部分成功时，保留已核实的成功项并暂停联合前端。再次运行原命令，确认后仅对已核实缺失的失败项和新发现的目标逐个调用 `--agent`。后端工程的 `.za38/local/installations/private-<小写插件名>.pending.json` 保留未完成进度。回执丢失、目标或备份状态异常时请先人工核实，不要强制覆盖。

### 安装中断后继续

再次执行原来的 `za38 plugin install` 命令，使用相同的 ZIP、工程和选择。核对提示后确认，或取消并保留进度。等待用户时不占用锁。确认后先取得工作区 `.za38/local/locks/` 下的锁，再按实际路径取得后端锁或 Operator 工程锁。排队期间内容变化时，保留编辑并重新预览。

- 本机进度保存在 `.za38/local/installations/`。需要调用包管理器时保留相关依赖清单和锁文件的局部备份，不复制依赖目录。中断后重新检查声明和实际安装版本。包管理器脚本的外部影响需要单独核对。
- 前端源码先暂存到工程的 `.agent-ui/creator/control/`，记录文件身份后再通过硬链接放到目标位置。控制目录和源码目录需在同一支持硬链接的文件系统上。中断后只清理能证明由本次任务创建、且内容和文件身份仍一致的部分，再预览剩余操作。发现无法核实的文件时保留进度并暂停。AppUI 事务按原日志恢复。布局和注册表已生效时，核对源码、依赖和实例后只补正式记录。正式记录已保存时只清理本次进度。
- 后端工程的 `.za38/local/installations/project-<小写后端名>.pending.json` 保存调用进度。已有成功回执但未写入记录时，核对 `inspect` 和 `list` 后可补记录。结果不明时先检查实际目录、后端备份和列表，不能只凭同名条目认定成功。不要删除标记或旧版 `.za38-plugin.lock` 强制重装。联合包后端成功后只续装前端。

## 复用业务插件打包配置

在作者工作区再次运行 `za38 plugin pack`，从 `.za38/packaging/` 选择上次保存的打包配置。向导按插件 ID 重扫当前工程并恢复必选、可选和位置建议。新发现的独立插件留在候选列表中，只有主动选中才会入包。并发更新同一份配置时，脚手架在工作区锁内核对原文。若其他任务已修改配置，本次保留已发布的 ZIP，提示配置未保存。

已选 ID 消失、匹配不唯一、显示名变化或原来有布局的插件已无实例时，向导列出差异并要求重新选择。旧配置没有名称或布局状态时，只比较已知信息。原后端源目录失效后也须重新选择，切换源时重新填写后端名、版本和依赖。

### 发布第二份 ZIP

复用原配置，保留业务 ID 并将业务版本从 `1.0.0` 改为 `1.0.1`。如需增加 `expert-recommend`，在前端候选中勾选它，再在可选插件列表中勾选为可选。预览会列出保留、移除、新增、必选与可选切换、npm 依赖及引用方。联合包还会对照后端源、插件名、独立版本、Python 依赖和环境变量键及其必需性。

先确认本次 ZIP，再选择是否更新下次的预选配置。选择不保存仍会交付本次 ZIP。默认输出按业务 ID 和版本命名。先在同目录生成临时文件并读回验证，再用硬链接交付。目标已存在或文件系统不支持硬链接时停止，保留旧文件。ZIP 交付后若配置保存失败，请直接使用已交付的 ZIP，无需重复打包。外层 ZIP 最多 10,000 个条目，文件大小和声明解压总量各不超过 256 MiB。重复名称、危险路径和敏感文件会被拒绝。内层 ZIP 由后端工具校验。保存配置时 `lastExport` 记录本次依赖和后端清单摘要，不保存环境变量值。Python 依赖中的直接地址不会保存为下次的默认值。未知的历史信息会明确标注，离线封装的 ZIP 在安装预览时再核对内层身份。

### 已有工程接收新版

安装预览按业务 ID 和选定的前后端目标分别核对版本。版本不同会列出工程路径、已装版本和 ZIP 版本，保留原有源码、布局和记录。外层业务版号变化不会触发后端插件升级。需要评估新版时可选择独立的新工程。

同版可用 `--select expert-recommend` 补装可选插件。已有实现或共享资源与交付内容不一致、已装项消失或必选关系改变、布局路径变化时会停止并保留本地内容。版本号无法识别所有同版重打包差异，交付内容变更时请发布新版本。
