# za38 创建工程

安装现有的 `@za38.03/agent-ui-creator` 包后，使用 `za38 create` 生成工程文件。创建过程不安装依赖、不识别或选择包管理器，不创建锁文件或 `node_modules`。

```sh
za38 create my-app
za38 create my-app --template assistant
za38 create my-app --template embedded
```

交互模式先选择仅前端、仅后端或两者，再通过数字选择前端模板：`1` 助手（`assistant`）、`2` 嵌入式（`embedded`）、`3` 工作台（`platform`），回车默认 `3`。也保留直接输入模板名称的方式。`--template` 参数仍使用模板名称。非交互模式默认仅前端、`platform`；`-y` 使用默认值。目标必须是尚不存在的新目录，已有文件不会被覆盖。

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

在实际前端工程目录中，由用户自行安装依赖，再使用原有的 `dev` 脚本启动前端、`dev:creator` 脚本启动 Creator，从前端页面打开 Creator。仅前端时直接在目标目录运行，Creator 的 `--project . --config-root .` 指向当前工程；双端时在 `frontend/` 运行，使用 `--project . --config-root ..`。还保留 `typecheck`、`test` 和 `build` 脚本；`test` 当前执行类型检查。Creator 配置始终放在总工程根目录的 `.agent-ui/creator/.env.local`，仅在服务端读取。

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

生成前端的对话接口为 `/personal_agent`。它直接替换原有的 `/chat`，不会变成 `/personal_agent/chat` 或 `/personal_agent/run`。只更新前端工程内部 `src/backend-connection.json` 中实际被 Agent 读取的对话地址，不修改历史、附件等其他接口。

只读取 YAML 顶层名称，不使用嵌套的模型服务地址，也不复制提示词、密钥或 YAML 原文到前端。YAML 不合法、缺少有效名称或存在多个顶层 Agent 时会明确报错，不猜测目标。没有提供 YAML 时保留模板原来的 `/chat`。

后端创建、启动命令继续预留，等待明确接入；读取已有 YAML 不代表创建或启动了后端。Creator 的临时预览连接与应用自己的正式对话接口相互独立。

## 环境检查

只创建前端时不检查 Python 或后端包。`--backend-config` 只用于读取已有 YAML 并替换前端对话接口，也不会触发后端环境检查。

选择后端时才执行准备检查：

```sh
za38 create my-app --backend
za38 create my-backend --frontend none --backend
```

第一条选择前端和后端，第二条仅选择后端。后端要求 Python 3.12 或以上。

- 默认优先使用当前进程 `PATH` 中的第一个 `python`，包括 Windows 的 `.bat` 和 `.cmd`。仅在它不可用或低于 3.12 时，再查找虚拟环境、Conda、其他 PATH 解释器、Windows `py` 启动器、常见安装目录和已安装的 uv 解释器。版本探测使用 `-I -S`，不加载当前目录和用户启动配置，不主动下载解释器。
- 可用 `za38 create my-app --backend --python /path/to/python` 指定解释器，也可设置 `ZA38_PYTHON`。`--python` 优先。指定命令名时只检查 PATH 中第一个匹配项，指定路径时只检查该路径。终端别名或函数不会传给脚手架，可用 `python -c "import sys; print(sys.executable)"` 查看并指定实际路径。
- 确定解释器后，只用该解释器的 `-P` 读取发行包元数据，保留虚拟环境和已启用的用户安装目录。找不到包也不会切换环境。只有明确返回 `PackageNotFoundError` 才提示缺包。探测异常时显示无法确认，不提示安装。
- 配置官方 `pip install ...` 或 `python -m pip install ...` 后，缺包时会显示选定解释器完整路径和 `-m pip install` 参数，Windows 使用 PowerShell 语法。检查过程不执行安装或创建命令，不导入后端业务代码，不访问包仓库。

后端包名、安装命令和创建命令集中预留在 Creator 内部的 `src/scaffold/backend-environment.ts`，当前均为未配置状态，不包含虚构的包名或可执行占位命令。因此当前选择后端会显示待提供的信息，并在创建任何工程文件之前停止；这不影响仅前端创建。实际后端创建、启动入口仍待后续接入。

生成失败时保留已创建文件并报告原因，不自动删除工程，也不运行安装、构建或测试。
