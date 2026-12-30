# 一事通登录 P6 实施计划

**状态**　P6 本地实施完成。同步远端后的开发基线为 `13bb9bcf`，A21–A23 待外部验证。既有验证见[一事通登录研发验证记录](./yst-login-validation.md)。

**交付目标**　开发者能在已有工程和新建工程中接入官方 `yst-login`，全程无需配置模型或启动 Creator 工作台。使用 Creator 对话的用户可以通过同一套前端接入能力完成操作。首版验收覆盖前端工程和后端配置提示，真实登录闭环另行记录。

## 1. 已确认的产品行为

| 场景 | 约定 |
| --- | --- |
| 已有工程 | 新增 `za38 plugin add yst-login`。已有 `za38 plugin install <ZIP>` 继续安装业务插件包 |
| 新建工程 | 仅工作台（独立应用，`platform`）询问「是否需要接入一事通登录？」。默认「否」 |
| 账号入口 | 同意接入后询问「是否在侧栏底部添加账号及退出登录入口？」。默认「是（推荐）」。选否仍提供认证服务和 Hooks |
| Creator | 保留 `/enable` 生成可编辑草稿、用户发送、模型调用专用工具、用户确认的流程。自然语言请求保留自主分析能力。无新增向导、自动转交或菜单直写 |
| 窗助手、嵌入式 | 新建时不询问。显式请求接入时提示沿用宿主登录，不修改工程。无法辨认 Shell 时说明原因并请用户核实 |
| 前后端同建 | 照常生成原有后端。登录选项只影响前端。仅后端工程不提供登录选项 |
| 连接已有后端 | 保留既有业务端点、代理来源和路径前缀。只检查前端连接方式，不向后端写入配置 |
| 完成提示 | 前端接入完成后，脚手架、CLI 和 Creator 简短提醒用户核对后端。目标工程内不另写后端接入说明文件 |

**统一提示建议稿**

> 一事通登录已接入前端。请确认后端已启用一事通认证，配置认证回调地址，提供 `/api/auth` 相关接口，并对业务接口启用鉴权。完成后即可联调。

接口前缀有定制时展示实际值。仅在选中并完成前端接入后展示。预览、取消、接入失败、未选择登录时不显示成功提示。若依赖安装跳过或失败，分别报告代码生成结果与待安装项，避免暗示应用已可运行。

**不在本期范围**　自动修改后端源码、SDK、环境变量、密钥或路由，生成后端对接文档，改变上下文压缩或重试策略，改变 Agent 主循环、ACP 协议或普通文件写权限，迁移 AppUIModel Schema，新增独立 npm 包，推广到其他官方插件。登录页面仍由一事通认证中心提供。

## 2. 任务看板

沿用 P5.7 后的编号。任务完成后勾选，阶段结束时在[验证记录](./yst-login-validation.md)追加命令、结果、环境、未通过项和复现步骤。每个大阶段独立本地提交，不推送。下表的提交栏在后续阶段或交付记录中回填。

| 阶段 | 编号 | 依赖 | 里程碑 | 状态 | 提交 |
| --- | --- | --- | --- | --- | --- |
| P6.1 | T38–T43 | P5.7 | 公开工程 API 可以独立完成接入，原工具回归通过 | 已完成 | b2239759 |
| P6.2 | T44–T46 | P6.1 | 已有工程可用 CLI 完成接入 | 已完成 | c381771b |
| P6.3 | T47–T49 | P6.1、P6.2 | 官网和打包后的离线检索均可找到接入方法 | 已完成 | 35efbe40 |
| P6.4 | T50–T52 | P6.1、P6.3 | 两个 Agent 引擎识别同一能力，保留现有确认方式 | 已完成 | f67315e8 |
| P6.5 | T53–T55 | P6.1、P6.2 | 新工程可选登录，兼容跳过安装和前后端同建 | 已完成 | bfc84c14 |
| P6.6 | T56–T58 | P6.1–P6.5 | 交叉回归、独立构建、迁移包及外部验收记录 | 本地完成，外部待验 | P6.6 |

**开始前**　核对工作树和远端差异。编写计划时本地相对 `origin/dev` 领先 8 个提交、落后 2 个提交，远端涉及 `plugin-application.ts`、注册表生成和服务分析。实施前在保留本地工作后用 rebase 同步并复核变动，记录新基线。先复跑原有一事通、插件启用与脚手架用例。使用独立临时工程，保持三个维护中的示例 Host 原样。

## 3. 统一接入设计

### 开发工具与运行时

- 工程操作放在 `packages/creator/operator/src/project/`，从已公开的 `@za38.03/agent-ui-creator/project/commands` 导出。CLI 和 Agent 都只调用同一套规则。CLI 使用已提供 `za38` 的开发工具包，不要求启动模型、工作台或 ACP。纯前端操作不探测 Python。
- 保留 `packages/plugins/src/catalog/plugin-delivery.json` 对应用模板、共享文件和 npm 入口的定义。前端使用项目自己的应用层和服务配置。Runtime 不引入官方插件实现，生产包不依赖 Creator。遵循[架构边界](../agent-ui-plugin-creator-launch-plan.md)和[插件所有权约定](./npm-default-plugin-source-ownership.md)。
- 已有工程从目标实际安装的 Plugins 目录和快照读取。新建工程在安装依赖之前使用 Bootstrap 已解析的资源和版本。两条路径共享适用性、文件生成、账号放置和检查规则。不能为了复用已有工程 API，在空目录中假设已有 `node_modules`。

### 工程 API 与写入约束

| 接口 | 输入与结果 |
| --- | --- |
| `inspectYstLogin(root)` | 只读。识别 Shell、认证提供者、现有实例和账号位置、入口兼容性、已安装资源及冲突路径 |
| `planYstLogin(root, options)` | 只读。明确是否添加账号。返回待创建和修改的相对路径、差异、布局变化及计划标识。缺失依赖和冲突以错误报告 |
| `applyYstLogin(root, confirmedPlan)` | 只接受已确认计划。写入前重新计算并核对工程状态。成功返回变更清单，失败时尝试恢复，冲突路径随异常报告 |
| `verifyYstLogin(root)` | 只读。报告前端静态接入结果、剩余差异或阻塞原因，已接入时比对注册表。没有真实后端证据时不宣称认证成功 |

已有工程按「检查 → 预览 → 确认 → 复核 → 写入 → 核验」执行。明确区分已接入、可补齐、需人工合并、不支持和计划过期。计划绑定工程、Shell、入口、已有服务、布局、模板来源及账号选择。确认等待期间不持有工程锁。写入时沿用项目锁、事务和并发保护，避免嵌套获取同一把锁。Agent 不得传入任意文件内容、目标路径或代理地址。

**账号分支**　已有可用 `auth-account` 时保留实例与位置。已有自定义退出入口或位置不明时先展示现状，不强行插入。用户可重新选择仅接入登录并确认新计划。选否不删除原有入口。已接入登录的工程可只补账号，无须重新安装认证提供者。已有禁用实例不得静默启用。

**身份与请求边界**　只允许一个有效的 `auth.gate` 提供者。保留 `auth.session`、`useAuthSession`、`useYstUser` 以及既有服务定制。沿用服务端托管优先、页内内存兼容的续期策略。内存模式刷新或新开标签页后允许到期重登。既有请求取消、流式响应、历史传输和预览隔离不能退化。

## 4. 分阶段任务

以下路径在未注明时相对 `packages/creator/`。S 预计涉及 1–2 个文件，M 预计涉及 3–5 个文件。每项均含验收动作，新增文件名可按现有模块边界调整。

### P6.1　提取完整的前端接入能力

现有 `preparePluginEnablement`、`completePluginEnablement` 和 `addAgentUIPlugin` 可生成应用层、注册插件，但不会改造五个 Host 文件。提取 [Agent 现有方案](../../packages/creator/src/agent/yst-login.ts) 时保持行为兼容。

- [x] **T38 · S · 基线**　在 `tests/yst-login.test.ts` 和 `tests/support/yst-host.ts` 固定首次接入、账号已存在、标准 Host 文件差异和撤销后原文。对照普通启用 API，验证只注册插件的工程会被识别为未接完整。
- [x] **T39 · M · 依赖 T38**　在 `operator/src/project/yst-eligibility.ts`、`plugin-enablement.ts` 附近提取只读检查。用三种 Shell、来源缺失或不唯一、已有 Gate、旧认证服务及缺少模板的夹具验证诊断。失败和只读预览均零写入。
- [x] **T40 · M · 依赖 T39**　迁移 Host 差异生成及账号放置预览。验证首次导入顺序、早发 HTML 脚本、已有自定义请求、代理冲突、用户选择与布局冲突。重复预览同一工程得出相同计划。

**检查点 A**　比对确认前后文件清单。验证计划覆盖下表，缺少其中任一必要绑定时不能报告已接入。

| 改造位置 | 验收条件 |
| --- | --- |
| `src/main.tsx`、`index.html` | 回调清理早于业务导入。HTML 只检查，有更早脚本时提示人工审阅 |
| `src/AgentMount.tsx` | 绑定 `ystFetch`，保留原 endpoint。已有自定义认证或请求逻辑时不覆盖 |
| `plugins/conversation-data-source/definition.ts` | 复用 `createAgentBackendTransport`，预览连接不携带应用凭据，预览 401 不使真实会话失效 |
| `services/conversations/data-source.ts` | 存量工程按需补齐连接参数，保留历史请求和业务映射。已满足要求时跳过 |
| `vite.config.ts` | 有开发代理来源时接入 `/api/auth`，没有来源时保留同源方案并提示实际部署要求。不得假设固定主机或端口 |
| 项目 `sourceRoot` 下的服务、插件和组合 | 按实际目录初始化缺失文件，保留已有实现。AppUIModel、注册表和组合版本保持一致 |

- [x] **T41 · M · 依赖 T40**　复用 `plugin-application.ts`、`plugin-commands.ts`、`app-ui-transaction.ts` 的能力实现写入和恢复。模拟二次确认前改动、注册中断、账号放置失败和外部并发编辑。只回滚本次可安全恢复的变更，保留外部编辑并准确报告。
- [x] **T42 · M · 依赖 T41**　在 `operator/src/dev.ts`、`operator/src/commands.d.mts` 同步公开接口及返回类型。用临时消费工程从发布子路径导入，关闭模型服务完成接入、复查、重复执行和仅补账号。重复执行无重复实例或差异。
- [x] **T43 · M · 依赖 T42**　精简 `src/agent/yst-login.ts`，保留确认、中断恢复、变更记录、撤销重做和已接入结论复核。用 `tests/yst-login.test.ts`、`tests/plugin-applications.test.ts` 验证取消零写入、撤销还原、重做一致及已过期计划被拒绝。

**检查点 B**　纯 Node API 和原有 Agent 工具对同一标准工程、同一账号选择产生一致的前端行为。Operator 无反向 Agent 依赖，公共声明可用。验证 Windows 盘符、反斜杠、中文空格和 CRLF。

### P6.2　已有工程的 CLI 接入

- [x] **T44 · M · 依赖 T42**　在 `src/scaffold/plugin-cli.ts` 分派 `add yst-login`，独立模块处理参数和前端定位。用 `tests/scaffold-plugin-cli.test.ts` 覆盖纯前端根目录、双端工作区根目录及其 `frontend/` 子目录。仅后端或无法定位时停止并解释，不误写工作区根目录。
- [x] **T45 · M · 依赖 T44**　复用 `src/scaffold/prompts.ts` 和 `src/ui/i18n/{zh-CN,en-US}.ts`。展示账号选择、计划、冲突和最终确认。验证取消、预览和未获确认均不改文件。已有工程非交互模式缺少明确写入授权时不自动执行。
- [x] **T46 · M · 依赖 T45**　接入执行、静态核验和完成提示。更新 `docs/scaffold.md` 的已交付命令。以构建后的 `za38` 进程在无模型配置下验证成功、重跑、只补账号和冲突退出。回归原有 `plugin create frontend`、`pack`、`install <ZIP>` 分支。

**检查点 C**　首版只支持已确认的 `yst-login`。建议同时提供 `--dry-run`、`--project`、`--with-account` 和 `--no-account`。账号参数互斥，指定账号选项不代表允许写入。无参数官方插件浏览器及其他插件管理命令另行评估。

### P6.3　官网和随包离线知识库

- [x] **T47 · M · 依赖 T46**　在仓库 `website/docs/plugins/yst-login.mdx`、`_meta.json` 和相关认证页面添加入口与互链。说明适用范围、CLI、登录流程、账号插件、Hook、代理、回调、预览及续期。明确 `auth-gate` 和 `yst-login` 互斥，`auth-account` 只负责账号交互。
- [x] **T48 · M · 依赖 T47**　补充公开 Node API 与完全手动接入两条路径。用实际 Plugins 包模板核对 Host 绑定、服务、组件、注册和组合方式。验证无 Creator 运行时依赖的示例能构建。避免引导用户直接注册会抛出 `PLUGIN_HOST_BINDINGS_REQUIRED` 的默认实现或手改生成文件。
- [x] **T49 · M · 依赖 T48**　按既有流程执行 `pnpm docs:package`，更新仓库 `artifacts/creator-documentation/`，再构建 Creator。扩展 `tests/creator-documentation.test.ts`，在无 website 的临时交付目录中实际检索「一事通」「一事通登录」「单点登录」「SSO」「yst-login」「connect_yst_login」，确认命中正确章节且可读取正文。

**检查点 D**　通读官网示例并在临时工程复做。检查生成差异，避免直接编辑离线索引。P6.5 交付后再补新建命令并重建离线资料，确保文档与发布能力一致。

### P6.4　Creator 保留现有交互，改善专用工具识别

- [x] **T50 · M · 依赖 T43、T49**　在 `src/agent/runner.ts` 和 `src/agent/acp/promptBuilder.ts` 复用简短专项指导，消费已有 `creatorTools` 提示，分别使用 `connect_yst_login`、`creator_connect_yst_login`。验证普通咨询、只读、普通请求和未选择工具的 ACP 会话不获得写入授权。
- [x] **T51 · M · 依赖 T50**　改进工具描述、`skills/app-ui-model/SKILL.md` 和 `skills/ag-ui-frontend/SKILL.md` 的发现提示。预览返回适用性、账号现状、已核实的入口、差异和冲突原因。验证模型可按具体缺口分析，不能用通用编辑工具绕开权限保护。
- [x] **T52 · M · 依赖 T51**　复核 `src/ui/CreatorWorkbench.tsx` 及相关测试。首次 `/enable` 仍只填写可编辑草稿，未发送时不调用模型。草稿和自然语言未明确账号偏好时，沿用已有问答或确认交互询问，推荐添加。显式选择予以保留，已安装实例启停沿用原命令。

**检查点 E**　两个引擎均覆盖预览、确认、取消、成功提示和非标准工程。用普通中文需求验证，不在验收输入中预先告诉模型工具名。记录首次专用工具调用前的读取次数、耗时和实际工具名，不设置调用上限。模拟工具测试与真实模型选工具分开签收。

### P6.5　新建工程时选择登录

- [x] **T53 · M · 依赖 T46**　在 `src/scaffold/create-cli.ts` 和双语文案中接入两次选择，顺序为创建内容、前端模板、登录、账号。测试回车默认值、选择否后跳过账号、取消、仅后端、助手、嵌入式。保留既有非交互和 `-y` 未指定登录时的默认行为。
- [x] **T54 · M · 依赖 T40、T53**　在 `src/scaffold/create-workspace.ts`、`operator/src/project/scaffold-react-project.ts` 和现有 Bootstrap 初始化处传递前端选项。复用同一套模板和规则，随新工程一次生成。用 `--no-install` 验证未安装依赖也有完整前端文件，后续安装后可独立构建。
- [x] **T55 · M · 依赖 T54**　覆盖纯前端、`--backend`、`--backend-spec`、`--backend-config` 和自定义端口。比较开启与关闭登录时后端脚手架调用参数及确定性夹具文件，确认没有额外后端写入。检查短提示时机，更新脚手架和官网示例并重新生成离线资料。

**检查点 F**　建议为自动化创建提供 `--auth yst-login`，配合显式账号选项。未指定登录时不改变已有非交互脚本。显式传入不支持的组合时在创建目录前给出错误。新建工程只按已确认的创建选项初始化，不在依赖安装结束后再跑一遍已有工程接入命令。

### P6.6　交付回归与验收记录

- [x] **T56 · M · 依赖 T46、T52、T55**　对同一标准模板分别通过 CLI、新建、公开 API、内置 Agent、ACP 接入。比较有效插件实例、服务、请求绑定、账号选择和应用布局。忽略临时路径、时间戳和随机事务 ID。每条路径保留输入、结果及失败信息。
- [x] **T57 · M · 依赖 T56**　用临时消费工程、模拟认证服务和浏览器完成下表前端验收。去掉 Creator 开发依赖后验证应用类型检查和生产构建。检查产物不含 Creator、Operator、Node 文件工具和开发态凭据。
- [x] **T58 · S · 依赖 T49、T55、T57**　将本地与外部验证结果分列写入 `docs/architecture/yst-login-validation.md`。复用迁移包要求，源码 ZIP 小于 10 MB，可去掉根目录 website 和 design，保留锁文件、离线资料、兼容记录和全部运行资源。解压后重新安装、构建、检查包完整性和离线检索。记录基准提交和实际大小，不发布。

**检查点 G**　未拿到真实环境证据的项目标为待验证。遇到新的失败记录最小复现，不把历史基线或模拟结果写成全量通过。

## 5. 验收清单

**真实模型复测输入**　使用全新会话，在标准独立工程上重放内网原始需求。不要在用户输入中指定工具调用次序或补充工程分析结果。

> 帮我给当前独立应用接入官方一事通登录插件，未登录时自动跳转一事通认证中心，登录后在侧栏底部显示当前用户名、工号和退出登录入口。保留现有聊天和历史会话功能。

再用「帮我接入一事通登录」复测账号偏好未指定的分支，用「一事通登录怎么接入？」复测纯咨询。记录是否出现确认、确认前文件是否未变、是否误装密码登录、账号位置及执行结果。若再现上下文压缩失败，记录脱敏后的 `context_compaction_failed.reason` 及之前是否调用过接入工具。

| 编号 | 场景 | 通过条件 | 状态 |
| --- | --- | --- | --- |
| A13 | 首次接入与取消 | 确认前零写入，确认后只有一个有效登录提供者。重复执行无差异 | 本地通过 |
| A14 | 账号选择 | 同意后标准侧栏底部展示姓名、工号与退出。拒绝后 Hooks 可用。已有入口不复制、不移动 | 本地通过 |
| A15 | 冲突与恢复 | 自定义认证、早发脚本、并发编辑和失败注入均保留原有内容。Creator 可撤销及重做 | 本地通过 |
| A16 | 新建及兼容性 | 两个问题符合约定。不开启时与旧模板一致。前后端同建只增加前端认证，后端参数及模板未受影响 | 本地通过 |
| A17 | 模拟登录闭环 | 匿名跳转一次，回调清理后恢复允许的业务地址。真实连接可聊天、看历史，账号与 Hook 一致 | 模拟通过 |
| A18 | 续期及隔离 | 两种续期模式按约定工作。退出跨页同步，刷新不自动拉起登录，切换账号不残留旧数据 | 模拟通过 |
| A19 | 预览与传输 | Dock 无查询参数恢复、iframe、Mock、指定后端与原连接切换。预览不误触真实登录，401 不重放业务写入 | 模拟通过 |
| A20 | 无模型和离线文档 | CLI 无模型可用。迁移包无 website 时仍能检索一事通，手动路径实际可构建 | 本地通过 |
| A21 | 真实模型 | 内置和 ACP 分别用自然语言完成预览与确认，记录模型、耗时、工具序列和结果，不保留敏感内容 | 待外部验证 |
| A22 | Windows | 在真实 Windows 复测新建、CLI 添加、取消、重跑、中文空格路径、构建及迁移包解压 | 待外部验证 |
| A23 | 内网联调 | 配好后端后核实真实回调、Cookie、续期、退出撤销和双账号数据隔离。单独记录 SDK 约定 | 待外部验证 |

## 6. 验证命令与交付纪律

以下为实施时使用的仓库入口。各阶段实际运行的范围和结果见验证记录。每阶段按影响范围运行代码检查、构建、类型检查和相关测试，新用例随对应阶段加入。先完成构建，再串行运行依赖构建产物的测试，避免替换运行中的 Operator 文件。

```sh
pnpm check:project-code
pnpm check:i18n
pnpm build:package
pnpm --dir packages/creator typecheck
pnpm --filter @za38.03/agent-ui-creator typecheck:operator
pnpm --dir packages/plugins typecheck
pnpm --filter @za38.03/agent-ui-creator test:operator --maxWorkers=1 tests/yst-project.test.ts tests/plugin-enablement.test.ts tests/plugin-default-enablement.test.ts
pnpm --dir packages/creator exec vitest run --maxWorkers=1 tests/yst-login.test.ts tests/plugin-applications.test.ts tests/creator-agent-runtime.test.ts tests/CreatorWorkbenchQuestion.test.tsx tests/acp-mcp-server.test.ts
pnpm --dir packages/creator exec vitest run --maxWorkers=1 tests/scaffold-plugin-cli.test.ts tests/scaffold-create-cli.test.ts tests/scaffold-workspace.test.ts tests/scaffold-frontend.test.ts tests/scaffold-backend-create.test.ts
pnpm --dir packages/plugins run test --maxWorkers=1 tests/yst-login.test.ts tests/use-auth-session.test.tsx tests/project-conversation-data-source.test.ts tests/packaged-foundation-delivery.test.tsx
pnpm check:release-metadata
pnpm check:package-integrity
```

文档阶段在保留 website 源码的工作区运行。重新生成资料后再次构建，再验证消费侧检索。

```sh
pnpm docs:package
pnpm test:documentation
pnpm build:package
pnpm --dir packages/creator exec vitest run tests/creator-documentation.test.ts
pnpm check:release-metadata
pnpm check:package-integrity
```

P5.7 曾记录 Plugins 测试的 7 处 `HTMLElement.config` 诊断，以及项目检查的格式和未使用声明问题。同步代码后以重新测得的基线为准。涉及 Windows 路径时区分原生路径和清单逻辑路径，使用现有跨平台进程工具。模拟测试与真机分列。

## 7. 后续依赖

当前入口通过 `za38_02_agent_core_cli init` 或 `generate` 创建后端。本仓库现有调用没有传递一事通选项，内网脚手架可用能力仍需核实。后续有正式支持时再确认以下事项，沿用本期同一个登录选择。

- [ ] 核对后端脚手架的能力声明、初始化参数、YAML 支持范围及升级兼容方式。
- [ ] 约定认证路由、回调登记、服务端凭据配置责任、续期与注销契约。前端不接收私钥。
- [ ] 规划前后端联合预览、写入确认、失败恢复和联合验收。已有后端仍需独立授权。

上下文压缩失败的诊断和恢复作为独立事项保留。本期通过改善能力提示与资料检索减少无关探索，不承诺消除所有压缩失败。
