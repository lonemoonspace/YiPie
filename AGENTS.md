# AGENTS

一瞥 YiPie：用用户自己配置的 OpenAI 兼容模型服务总结当前网页的 Chrome / Edge 扩展。

路线图、技术决定与验收标准的唯一权威来源是 `docs/development-plan.md`。本文件只写日常开发需要遵守的约定；两者冲突时以计划为准，并同步修正本文件。

## 调试约定

- **不要运行 `npm run dev`**：它是常驻进程。需要时请用户手动运行。
- 真实 API Key 的调用由用户手动验证。不要读取、保存或写入用户的密钥。

## 常用命令

| 命令                     | 作用                                                                          |
| ------------------------ | ----------------------------------------------------------------------------- |
| `npm run gate`           | compile + test + lint + format，每次提交前必须全绿                            |
| `npm run build`          | 生产构建到 `.output/chrome-mv3`（Chrome「加载已解压的扩展」用这个目录）       |
| `npm run build:e2e`      | E2E 构建到 `.output/chrome-mv3-e2e`：多了对 127.0.0.1 的主机权限与触发入口   |
| `npm run check:manifest` | 比对构建产物的 manifest 与计划附录 C（先 build）                              |
| `npm run check:bundle`   | 按入口检查计划 §9 的体积预算、列出各项还剩多少，写出 `.output/bundle-report.json`（先 build） |
| `npm run check:models`   | 对照公开目录 models.dev，核对新手引导推荐的模型还在服务（要联网，不要 Key；发版前手动跑，不进 CI） |
| `npm run zip`            | 构建并打包到 `.output/yipie-<版本>-chrome.zip`（发版用）                      |
| `npm run verify:release` | 按计划 §4.7 第 6 步检查发布包（先 zip）：版本、权限、图标、无 source map / `.env` / 测试残留 / E2E 钩子，且 zip 与构建目录逐字节一致 |
| `npm run test:e2e`       | Playwright 在真实 Chromium 里加载 E2E 构建（先 build:e2e）                   |
| `npm run eval:citations` | 用真实模型服务量出处覆盖率（`scripts/eval/`，环境变量见文件头；要 Key，由用户手动跑，不进 CI） |
| `npm run format`         | 用 Prettier 改写格式（Markdown 不在格式检查范围内）                           |

CI（`.github/workflows/quality.yml`）在每个 PR 上跑，合并到 main 之后再跑一次（发版要看这一次的结果）。分支的推送只经它的 PR 检查，没开 PR 的分支不跑。两个任务并行：

- **quality**：依赖审计 → gate → `npm run zip`（构建并打包）→ check:manifest → check:bundle → verify:release。打包在前，所以三项检查看的就是要发布的那份文件；check:manifest 还会确认 E2E 专用的主机权限和触发入口没有混进来，check:bundle 会确认 SW 与内容脚本里没有扩展页面的消息。通过后，生产构建作为测试包上传（运行页面上的 artifact `yipie-chrome-<提交>`，保留 14 天）：给用户的测试包从这里取，不必从会话里发文件；整次运行是绿的才算全部通过。
- **e2e**：在声明的最低版本（140）和当前稳定版的 Chrome 上各跑一遍 E2E，都用 Chrome for Testing（正式版 Chrome 从 137 起不接受 `--load-extension`）。改最低版本时，矩阵一起改。

工作流的规矩由 `tests/scripts/workflows.test.ts` 核对：actions 固定到提交、注释里写版本；装依赖的任务只有读权限，也不留下令牌（依赖的安装脚本会运行）；能写仓库的任务不装依赖。

## 目录与分层

```
src/contract     schema、类型、存储信封版本、RPC 方法表（含允许的调用方）
src/domain       纯函数，不碰浏览器 API
src/platform     唯一调用浏览器 API 的层：storage、rpc、settings、llm、inject、panel-host、extract 等
src/features     界面逻辑：React 组件、hooks、Markdown 渲染、主题 token
src/entrypoints  薄壳：background、options、panel、injected（内容脚本）
tests/           Vitest 单测，路径与被测文件同构
e2e/             Playwright；fixtures.ts 负责加载扩展
scripts/         check-manifest.ts、check-bundle-budget.ts、check-models.ts；判定逻辑在 scripts/lib，有单测
```

依赖只能从上往下：contract → domain → platform → features → entrypoints。反向依赖会被 ESLint 拦下。

## 硬约束（ESLint / CI 会拦）

- **分层**：`import-x/no-restricted-paths`。
- **单一写入口**：只有 `src/platform/storage/**` 能引用 `wxt-store.ts`。其它代码通过 repo（`createRepo(...).update`）写入，写入都在 SW 的唯一写队列里执行。扩展页面要改数据就发 RPC，不要自己写存储。
- **SW 不含界面**：background 入口不能引用 `features/**`；contract / domain / platform / background 不能在运行时引用 `react`、`react-dom`（`import type` 可以）。React 只出现在 features 和扩展页面入口里。
- **内容脚本只带外壳、提取与定位**：`src/entrypoints/injected.ts`、`platform/panel-host/**`、`platform/extract/**`、`platform/locate/**`、`platform/rpc/lite-client.ts` 不能在运行时引用 React、zod、`platform/storage`、`platform/llm`、`platform/settings`、`features`，也不能在运行时引用 contract 下定义 schema 的文件（一个常量就会把 zod 带进来）；只有 `@/contract/rpc-wire`、`@/contract/commands` 这两个纯常量文件例外，其余只能 `import type`。
- **schema 用 `zod/mini`**（计划 §9）：写 `import * as z from 'zod/mini'`，`zod` 的其它入口（`zod`、`zod/v4`、`zod/v3`、`zod/locales` 等）ESLint 都拦（完整的 zod 一处引用就让 SW 和扩展页面各多约 60 kB）。写法是函数而不是链式：`z._default(z.string(), '')`、`z.optional(X)`、`z.string().check(z.trim(), z.minLength(1))`，`check` 里按先后顺序执行。它自己的报错只有一句「Invalid input」：要写进回复或日志的，经 `contract/issues.ts` 的 `describeIssues`，不要直接显示 `error.message`（那是一大段 JSON）。
- **消息表按上下文拆分**（计划 §9、§4.5）：扩展页面用 `@/domain/i18n` 的 `t`（全部消息）；SW 会运行的代码用 `@/domain/i18n/background`，内容脚本用 `@/domain/i18n/content`，各自的 `t` 只认自己那张表的键名。新文案放进用到它的上下文的表，中英文各一条（`domain/i18n/{zh,en}/{background,content,pages}.ts`；英文表用 `satisfies` 对齐中文表的键，单测另核对参数一致）。ESLint 拦整张表进入 SW 会运行的代码（platform、background 入口、domain/prompt）与内容脚本；check:bundle 另查 `background.js`、`injected.js` 里有没有扩展页面的键名。
- **界面语言**（计划 §4.7）：设置里的 `interfaceLanguage` 可以是 `auto`，由后台按 `i18n.getUILanguage()` 解析成 `zh-Hans` / `en`（`domain/i18n/locale.ts`），其它上下文只拿解析后的 `locale`：设置页经 `settings.get`、面板经 `settings.current`、内容脚本经注入槽与 `content.hello`。每个上下文的 `t` 有自己的当前语言，由 `setLocale` 设置；SW 在第一次读完设置之前不处理 RPC，设置变了就换语言并改右键菜单标题。浏览器自己显示的名称、描述、图标标题与快捷键说明走 `public/_locales`，跟随浏览器语言，没有对应语言时用英文（`default_locale: en`），不受设置影响。
- **内容脚本可能比扩展活得久**：扩展更新或重载后，旧版本的内容脚本留在已注入的页面里、与扩展断开，再次注入的脚本在新的隔离世界里。挂在 `globalThis` 上的重复注入保护要记下创建它的 runtime，换了就重建；页面里旧版本留下的宿主由新宿主移除（`platform/panel-host/orphan.ts`）。
- **内容脚本按需注入，不进 manifest**：入口文件叫 `injected.ts` 而不是 `content.ts`（WXT 会把 `content.ts` 当成 manifest 声明的内容脚本），由 `platform/inject/inject.ts` 在用户触发、隔离闸门通过之后 `executeScript`。触发信息（整页还是选区、菜单报告的选区文字）在注入文件之前经 `executeScript` 的 `func` 写进隔离世界的 `TRIGGER_SLOT`（`contract/rpc-wire.ts`），内容脚本读完即清。
- **不用 `eslint-disable`、不用 `any`**：`noInlineConfig` 让 `eslint-disable` 注释无效并报告，`--max-warnings 0` 让它失败。
- **图标**：`public/icon/{16,32,48,128}.png`，WXT 自动写进 manifest 的 `icons`；`check:manifest` 核对每张存在且像素等于声明的尺寸。128 px 那张四周各留 16 px 透明边（商店规范），小尺寸铺满。
- **manifest 与计划附录 C 一致**：新增权限或 manifest 键，先改附录 C，再在同一提交里改 `scripts/lib/manifest-policy.ts`。
- **体积预算**（计划 §9）：超出时先找原因，不要直接调高预算；确需调高，在计划附录 F 写明理由。

## 存储约定

- 每个 key 存 `{ version, data }`。键常量写在 `src/contract/**`，带 `local:` / `session:` 前缀。
- 读取是三态：ok / missing / invalid。不要把 invalid 当成 missing 处理。
- 覆盖无法识别的值之前，repo 会先把原值备份到 `<area>:quarantine:<key>`（每个 key 保留最近 3 份）。
- 存储里的版本比代码新：只读，repo 拒绝写入。列表只读时，它的默认项也不能改（`setDefault` 同样拒绝）。
- **加字段**：给默认值，不升版本（schema 用 `z.looseObject`，未知字段原样保留）。**改名、删字段、改语义**：升版本，在 `RecordDefinition.upgrade` 里写纯函数升级，并补幂等测试。
- patch schema 逐字段 `z.optional()`，不要用 `z.partial()` 从存储 schema 派生：那样会带上默认值，保存一个字段就会静默重置其它字段。编辑表单只发送改过的字段（`domain/patch.ts` 的 `changedFields`），别的标签页同时改的字段不会被改回去。
- **列表记录**用 `createListRepo`（`platform/storage/list-repo.ts`）：一行通不过 schema、或者 id 与前面的行重复，就放进 `unrecognized`，不参与业务、界面不显示，写回时原样放在已识别的行之后。只有整个值不是数组才算 invalid。
- 设置页的列表（`useConfigList`）监听自己的存储键与默认项 `local:selection`，别处（导入、别的标签页）改了就重读；编辑表单从打开时的那一版取值并据此算改动（`editable-list.tsx` 的 `original`），列表重读不会把别处的改动当成用户的修改发回去。
- **几条记录一起变**（列表与默认项）时，在一个 `queue(...)` 任务里依次调用各自的 `updateUnqueued`。在队列任务之外调用它，写入会交错、丢更新。
- **删除整条记录**用 repo 的 `removeUnqueued`，只给扩展按设计管理寿命的记录（对话快照：被驱逐、随标签页关闭而删除）；用户自己的数据只由用户的显式操作删除。
- **对话快照**（`platform/snapshot/store.ts`，`storage.session`）：每段对话一个键 `session:snapshot:<id>`，另有索引 `session:snapshots`：条目记下这一页的对话在哪个键、最后存下的那次保存来自哪个面板文档、序号多少，另有待删的键（`garbage`）。保存不碰它要替换的东西：先把新 id 记进待删、再写新键，然后一次索引写入把条目指向新键、把旧键和被驱逐的键记为待删，最后才删除。id 不复用。这样任何一步失败或 SW 停下，读到的都是保存前或保存后的完整状态，存储里的每个键都在索引里，下一次保存先清掉待删的键；清理自己从不失败，删不掉的留在待删里（#79）。改这里的写入顺序时，`store.test.ts` 里逐个写入点失败 / 停下的测试必须仍然通过。快照只放回答与追问，不放正文、Prompt 和任何凭据。`storage.session` 随扩展更新清空，这里的格式变了不需要升级函数。
- **默认项**（`local:selection`）里的 id 找不到时，以列表首项为默认。只在一次变更会让默认项变化时才写它，规则是 `domain/list-mutations.ts` 的 `defaultAfterChange`；设置页删除前的确认也用它预告默认项的去向。
- 扩展页面想知道存储变了，用 `platform/storage/watch.ts` 的 `onStoredChange` 当信号，值仍经 RPC 读：存储只由后台解读。

## RPC 约定

- `src/contract/rpc.ts` 的方法表是唯一权威：每个方法声明 input / output schema 和允许的调用方（options / panel / content）。
- 调用方由浏览器提供的 sender 判定（`src/platform/rpc/caller-policy.ts`），不看消息内容。
- **凭据隔离 fail closed**：浏览器确认 `storage.local` 只对扩展页面开放之前，dispatcher 不运行任何 handler；确认失败时一律返回 `storage-not-isolated`，下一次请求再重试。闸门是 `ensureLocalStorageIsolated()`（`src/platform/storage/access-level.ts`），只记住成功。注入内容脚本（`src/platform/inject/inject.ts`）也先 `await` 它，失败就不注入，只在图标上提示。
- **面板必须先接上**：调用方是面板时，除方法表里标了 `beforeAttach` 的 `panel.attach`，dispatcher 还要求发送方就是本 tab 登记表里已接上的文档（`sender.tab.id` + `sender.documentId`），否则返回 `forbidden`。`panel.html` 是 web 可访问资源，任何得知其 URL 的页面都能加载它，所以「是面板页」本身证明不了什么。新增的面板方法自动受这条约束，不要给它加 `beforeAttach`。
- 新增方法的顺序：方法表登记 → background 的 handlers 里实现（类型会强制补齐）→ 给 dispatcher 写测试，尤其是应被拒绝的调用方。
- 列表只暴露变更面（add / update / remove / move / setDefault），没有「把整个数组存回去」。返回的视图（`contract/rpc.ts` 的 `listView`）带着全部判断：默认项、认不出的行数、读取状态、这次是否回退了默认项。界面只渲染，判断放在 domain。
- 面板只拿它要用的东西：读模型用 `models.current`，只有菜单（名称）和正在用的那个模型的配置；`models.list` 带着全部 Key，只给设置页。给面板新增方法时同样收窄输出：不要直接复用存储 schema（`z.looseObject` 会让未知字段穿透），逐字段映射到专门的 `z.object`（如 `PanelModelConfig`），它会丢掉 handler 多塞的字段。
- 首次使用引导是设置页的 `#welcome` 视图（`features/settings/welcome/`，计划 §4.8），调用方仍是设置页，没有自己的 RPC 方法。免费服务名单（`domain/onboarding.ts`）只放在扩展里，**不要写进商店文案**（商店曾因罗列服务商名被拒）。那里的模型按系列名匹配（`families`，`*` 代表版本号），不要写死某一代的型号；`model` 只在服务不列模型时填入，用 `check:models` 核对。SW 只能引用不带消息表的 `domain/welcome-hash.ts`。
- 面板能调用的配置变更只有三个（计划 §8 的例外）：`models.choose`（换默认模型）、`prompts.choose`（换默认 Prompt）与 `models.disableStreamUsage`（服务拒绝 `stream_options` 后关掉这个模型的用量请求，只能关）。Prompt 的增删改、备份的读取与删除只接受设置页。面板读通用设置用 `settings.current`（`PanelSettings`：裁剪策略、主题、字号、回答语言、自动总结与解析后的 `locale`，逐字段映射），`settings.get` 只给设置页。
- 面板的对话快照经 `snapshot.get` / `snapshot.save`，参数里没有标签页和页面：后台按发送方的标签页、登记表里挂载时的页面键取（页面键在 `content.hello` 时由浏览器报告的标签页 URL `sender.tab.url` 算出，`domain/page-key.ts`；`sender.url` 是文档载入时的 URL，不随 `pushState` 变化，不能用来认页面）。不要给它们加页面参数。页面没有重新载入就换成了另一页（SPA），内容脚本关闭面板（`panel-host/host.ts`，Navigation API 的 `currententrychange`），挂载时也核对 `content.hello` 返回的页面键。
- 结果取决于到达顺序的 RPC 在面板里经 `features/panel/latest-only.ts` 发送（目前是换默认模型与默认 Prompt，各一个队列，两边都存好才开始请求）：一次一个，只认最新的。后台先检查发送方再入队，两个同时发出的请求可能以任意顺序进写队列。停止只结束对话的请求，不收回已发出或排队中的切换；切换之后用户又做了别的（停止、提问、停止后再切换），这次切换失败只把菜单放回已存的默认，不报错，也不接管更新的切换或「重试」（#57）。
- 保存对话（`snapshot.save`）不排队，而是带着本面板的序号 `revision` 立即发出：后台按发送方的面板文档与序号只留最新的一次，晚到的旧保存返回 `stored: false`。来自另一个面板文档的保存，只在写队列里轮到时它仍是这个标签页接上的面板才存（`createSnapshotStore` 的 `attached`）：调度器的核对发生在请求排队之前，排队期间新面板可能已经接上。以后新增「以面板已接上为前提」的写入，同样在队列任务里再核对一次。每一轮回答完就保存。重做最近一轮、换模型、换 Prompt、重新总结，都等新回答完整了才代替旧的（`transcript.ts` 的 `begin` / `finish`，状态里是 `replaced` 与 `putBack`）：在那之前旧的仍是对话，也仍是存下的那份，出错或停止时放回面板（#90）。不要在开始重做时就去掉旧回答。
- 引用定位经 `page.locate`（只给已接上的面板）：后台请内容脚本在页面里查找（`platform/locate/scroll-to-text.ts`），高亮用 CSS Custom Highlight API，样式经 `scripting.insertCSS` 注入，不改页面 DOM。
- 导入经 `config.import`（只接受设置页）：文件在设置页里读、按表单的规则逐条校验（`domain/config-transfer.ts`），只把认得的条目发给后台。后台在一个队列任务里先确认两张表都能写、再依次追加并分配新 id（`platform/settings/config-import.ts`）：被只读拒绝时两张表都不动；Prompt 写入本身失败（配额、I/O）时把刚追加的模型撤回，撤回也失败就报 `ImportHalfDoneError`，不让用户以为什么都没导入。
- 扩展页面用 `callRpc`，它会校验返回值。内容脚本用 `callRpcLite`（`src/platform/rpc/lite-client.ts`），不引入 zod；通道名和请求 / 回复的形状在不依赖 zod 的 `contract/rpc-wire.ts` 里（从 `rpc.ts` 取常量会把全部 schema 带进内容脚本）。

## 凭据与日志

- 展示给用户的错误详情一律经 `redactError(error, requestSecrets(config))`（`src/domain/llm/`）：Key、每个请求头的值、base URL 的查询参数都算凭据，不论长短。分类器（`fromHttpStatus`、`interpretEventData` 等）给出未脱敏、未截断的完整原话，`redactError` 先脱敏再截断；不要在原始 JSON 上脱敏（短的凭据会改坏 JSON，#49），也不要在脱敏之前截断（#48）。
- 日志里不写凭据，也不写完整 URL：base URL 的查询参数可能带 key，页面 URL 可能带 token。只记 origin（或权限模式）。模型请求的详情（服务原话、请求体）不进日志，所以脱敏规则只有 `redact` 一处（计划 §4.5 决定 4）。
- 离开扩展的数据（目前是备份导出）默认经 `withoutCredentials`（`src/domain/credentials.ts`）剔除 `apiKey`、`headers` 与 `baseURL` 的查询参数，用户勾选后才包含；设置页显示原始数据时一律经过它。
- 主机访问权：申请必须在设置页的点击 / 提交回调里、任何 `await` 之前调用 `requestOriginAccess`（浏览器只在用户手势里弹出提示）。回收由 SW 的模型列表服务在变更写入后、同一个队列槽内完成，只回收不再被任何行（含认不出的行）使用的 origin。测试连接、获取模型、导入、欢迎页检测在保存前申请的权限，由 `platform/permissions/tidy-up.ts` 在没有设置页开着时（关标签页、浏览器启动、扩展更新）全量对账交还（#50）：`permissions.getAll()` 减去已存配置需要的，manifest 自带与带通配符的不动。

## 测试约定

- 单测在 node 环境跑，不加载浏览器 API；存储用 `tests/helpers/memory-store.ts`，它每次操作都让出事件循环，能复现并发交错。
- 新增行为必须有测试。测自己的语义，不重复测 zod、React 这些第三方库本身。
- E2E 要断言存储里的数据或刷新后的状态，不能只看界面。
- E2E 跑的是 E2E 构建；打开面板用 `openPanel` fixture（等同点工具栏图标），本地页面与假服务由 `e2e/fake-llm/` 提供。面板的宿主是 closed shadow root，Playwright 的定位器进不去：面板内容通过 `panelFrame` 拿到 iframe 再找，宿主外壳的按钮按坐标点。外壳的标题栏浮在面板工具栏两端，工具栏用 `--shell-start` / `--shell-end` 给它留位置，改外壳宽度时两边一起改（`platform/panel-host/shell-css.ts`、`entrypoints/panel/style.css`）。面板的「复制正文」「打开设置」和设置页列表行的「设为默认」「删除」在「⋯」按钮后面，E2E 先点开它。
- E2E 的浏览器默认说中文（fixture 选项 `browserLanguage`，默认 `zh-CN`；页面用 Playwright 的 `locale`，SW 的 `getUILanguage()` 在 Linux 上只认 `LANGUAGE` 环境变量、在 Windows 上认 `--lang`，fixture 都设），所以 `auto` 下界面是中文。浏览器没有按要求的语言启动时，`serviceWorker` fixture 直接报错说明（例如 Debian 的 chromium 没装 `chromium-l10n`），不会变成一串找不到中文的失败。要英文浏览器用 `test.use({ browserLanguage: 'en-US' })`，见 `e2e/language.spec.ts`。
- E2E 里预置数据用 `e2e/fixtures.ts` 的 `storeModels`（可带 `contextWindow`）/ `storePrompts` / `storeDefaults` / `storeSettings`（可带 `theme`、`fontSize`、`answerLanguage`、`interfaceLanguage`），读回存储用 `stored`（`storage.local`）与 `session`（`storage.session`：面板登记与快照）。删除前的确认框用 `page.once('dialog', …)` 接受或拒绝。
- Playwright 的视口模拟下，离视口底部约 100 px 以内对跨站 iframe 的鼠标点击会丢（普通跨站 iframe 也一样，与面板无关）。面板底部的追问框用键盘操作（`fill` 后 `press('Enter')`）；非点不可时先把视口调高。
- 面板的对话逻辑不依赖 React，单测用假的 RPC 与流，分三处：`features/panel/conversation.ts` 管用户什么时候能做什么、菜单与切换；`transcript.ts` 管已完成的轮次与保存；`answer-turn.ts` 管回答一轮（读设置与正文、裁剪、请求、收流），不碰对话的状态。`use-panel.ts` 只负责接线：它监听通用设置、模型配置、默认项与 Prompt 列表的存储键，菜单要显示的东西变了就调 `menusChanged`（模型配置是 `modelsChanged`），只刷新菜单、不发请求；有请求或切换在路上时等它结束再刷新，菜单始终说的是这一轮用的（#73）。控制器里每个 `await` 之后的继续都要确认自己仍属于最新的那次操作（`action`），面板离开（`dispose`）后的结果不再派发；新增等待步骤照此办理，并补「中途用户做了别的 / 已经 dispose」的测试。假服务的场景：`scenario:chat`（追问的回答写出问题）、`scenario:no-usage`、`scenario:context-limit`（超过约 2,000 字就以超长拒绝）、`scenario:busy-once:<任意>`（同一个名字的第一次请求返回 429 与 `Retry-After: 1`，所以每条测试用自己的名字）、`scenario:no-stream-options`（带 `stream_options` 就 400）、`scenario:reasoning`（先推理再回答）、`scenario:cite`（带 `[[…]]` 引用，一处能在 `/article.html` 找到、一处找不到）；`GET /v1/models` 列出几个场景名，`/no-models/v1/models` 返回 404（测试连接的两条路）。长文页面是 `/long.html`，正文只在 open shadow root 里的是 `/shadow.html`。选区触发用 `openPanelOnSelection(serviceWorker, page, 菜单报告的文字?)`；再次触发会换掉已开的面板，取新 iframe 前先等旧的 `isDetached()`（`panelFrame` 跳过已分离的，但 Playwright 可能稍晚才知道）。
- 全新配置加载扩展时会触发安装事件，后台打开欢迎页（`options.html#welcome`，计划 §4.8）：每个测试的浏览器里都多一个这样的标签页。测试一律用 `context.newPage()` 开自己的页面，不要拿 `context.pages()[0]`。
- 点引用后的滚动有两个专门的页面：要引用的那句在一个比窗口高的元素里的是 `/lines.html`，在自带滚动条的 `<pre>` 里、竖向横向都要滚才看得到的是 `/log.html`（#88）。还有一条测试在滚动途中再点一次同一处引用：Chrome 会丢掉第二次平滑滚动，页面停在半路，绕法见 `platform/locate/scroll-into-view.ts`。
- 模拟扩展更新用 `reloadExtension(context, serviceWorker)`，它返回新的 SW；之后用 `openPanelWith(worker, tabId)` 触发（`openPanel` 绑着旧的 SW）。
- E2E 里通过 `serviceWorker` fixture 拿 SW，不要自己取 `context.serviceWorkers()`：Playwright 可能在浏览器装好扩展 API 之前就报告这个 worker（此时 `chrome` 里只有 `csi`、`loadTimes`，约 1/20 的概率），fixture 会等到 `chrome.storage.local` 可用再交给测试。
- **模型请求**（`platform/llm/client.ts`）的错误分类在 `domain/llm/errors.ts`：每类带下一步建议（`adviceFor`），自动重试只在还没收到内容时、只一次（`automaticRetryWait`）。遇到新的兼容差异，先把服务的原样输出放进 `tests/fixtures/sse`（Prettier 不碰这里）、在 `tests/platform/llm/corpus.test.ts` 加一条，再改代码；那里有一条测试核对附录 D 的每一行都有语料。客户端（client.ts 与 domain/llm）的体量是计划 D2 推翻条件的一部分，加代码时留意。
- **无障碍**（计划 §4.7）：文字颜色在所在底色上 ≥ 4.5:1，表单控件的边框与焦点框 ≥ 3:1；`tests/features/theme/contrast.test.ts` 逐对核对 `tokens.css`，加颜色或新的「文字 / 底色」组合时把它加进表里。控件的边框用 `--color-control-border`，`--color-border` 只分隔区域。`e2e/accessibility.spec.ts` 用 axe-core 扫设置页与面板（面板在 closed shadow root 里，axe 直接注入 iframe），并用 Tab 走一遍，断言每个控件都能到达、焦点框看得见。新增界面时它们必须仍然通过。
- 模型输出只经 `src/features/markdown/render.ts` 变成 HTML，`dangerouslySetInnerHTML` 只用于它的结果。计划 §8 列出的注入回归用例在 `tests/features/markdown/render.test.ts` 里，改渲染器时它们必须仍然通过；要放行新的语法或属性，先补用例并更新测试里的白名单。

## 依赖版本约束

| 依赖               | 版本            | 原因                                                                                    |
| ------------------ | --------------- | --------------------------------------------------------------------------------------- |
| TypeScript         | 6.0.x           | typescript-eslint 要求 < 6.1；TS 7 暂时用不了类型感知 lint（计划风险 1）                |
| ESLint             | 9.x             | eslint-plugin-jsx-a11y 还不支持 ESLint 10（计划风险 2）。npm 提示 9.x 不再维护，是已知取舍 |
| @playwright/test   | 1.56.1（固定）  | 要能驱动最低版本（140）到当前稳定版的 Chrome，而 Playwright 只保证自带的那一版（1194，即 141）。升级时两头的 E2E 都要过，并确认开发环境里的浏览器 |
| @types/node        | 22.x            | 跟随 CI 与 `engines` 的 Node 大版本                                                     |
| Node               | ≥ 22.18         | `scripts/*.ts` 依靠 Node 内置的类型剥离直接运行                                         |

依赖更新由 Dependabot 每周一提 PR（`.github/dependabot.yml`）：新版本发布满 7 天才提，小版本合成一个 PR，大版本各一个。上表里压着不升的，在那里用 `ignore` 拦住，两边一起改。它的 PR 标题是自动生成的英文，不必改成双语。

已知漏洞怎么处理、还剩哪些没有修复，记在 `docs/dependency-audit.md`：进发布包的依赖必须是 0 条（CI 会拦），只用来构建和测试的，有修复就升级，没有就写明影响面。

## 开发环境备注

- 不要运行 `playwright install`。云端开发环境预装的 Chromium 版本会随环境更新，不一定是 Playwright 1.56.1 要找的 1194（2026-11 时是 1243）。对不上时 `npm run test:e2e` 会报找不到浏览器，用 `E2E_CHROMIUM_PATH=/opt/pw-browsers/chromium npm run test:e2e` 指到预装的那一份。CI 也是用这个变量指到 Chrome for Testing 的 140 与稳定版；个别用例在别的版本上时序可能不同，以 CI 的结果为准。
- 在无 root 的沙箱里跑 E2E 的经验（自计划附录 G 迁入）：
  1. 容器的 `no new privileges` 让 Chromium 自带沙箱不可用，需要 `--no-sandbox`。Playwright 默认 `chromiumSandbox: false`，已经会带上。
  2. 缺 X11 / NSS 等约 16 个动态库时：把 deb 依赖解到可写前缀（例如 `/tmp/sysroot`），运行时用 `LD_LIBRARY_PATH` 指过去。
  3. 必须装字体并自建 fontconfig 配置，否则 Skia 直接 FATAL（`SkFontMgr_FontConfigInterface.cpp:163 Not implemented`），浏览器一开就崩。这一条最容易误判成「库没装齐」。
- Playwright 默认带 `--disable-extensions`，全新的浏览器配置也不在开发者模式：这时 `runtime.reload()` 之后扩展直接消失、不会重新加载。E2E 的 `context` fixture 因此用一个开启了开发者模式的临时配置。
- 沙箱恢复后 `node_modules` 等会被清空：`npm ci` → `npm run gate` → `npm run build`。

## 提交与分支

- 提交信息：`type(scope): 说明`，type ∈ `feat / fix / refactor / test / docs / chore / perf / ci`；正文写「为什么」，中文可。
- `main` 为主；开发在 `feat/<主题>` 分支。
- 用户可见的行为变化，同步 `CHANGELOG.md` 的 `[Unreleased]` 与 `README.md` 的「当前状态」；架构约束变化，同步本文件。

## 发版

GitHub Release 附件、Chrome 应用商店与 Edge 加载项商店，三处是同一个 zip（计划 §11）。固定步骤（计划 §4.7），一步都不跳：

1. `npm version <版本> --no-git-tag-version`：同时改 `package.json` 与 `package-lock.json` 里的版本，不要手改。
2. `CHANGELOG.md`：把 `[Unreleased]` 的内容移到新版本条目 `## [<版本>] - <日期>` 下，`[Unreleased]` 留空。
3. 完整闸门：`npm run gate && npm run build:e2e && npm run test:e2e`。
   - 另跑 `npm audit`，与 `docs/dependency-audit.md` 对照：有修复的升级，没有的更新记录。
   - 另跑 `npm run check:models`。它报的问题先到服务的官方页面核对，再改 `domain/onboarding.ts`；改了就把欢迎页的整理月份（`welcome.free.disclaimer`）一起更新。连不上 models.dev 的环境，可以把它的 `api.json` 存成文件传进去。
   - 把 `check:bundle` 打印的各入口体积、单测与 E2E 的条数同步到计划 §9 的「当前」一列（只改数字不必记附录 F）。计划曾因为没人同步而落后了好几个版本（#75）。
4. 清掉旧包：`rm -f .output/*-chrome.zip`（`verify:release` 发现不止一个包也会失败）。
5. `npm run zip`：先构建，再把这份构建打包。
6. `npm run check:manifest && npm run check:bundle && npm run verify:release`，都在打包之后跑，看的才是要发布的那份。`verify:release` 核对：zip 与 `.output/chrome-mv3` 的 manifest 版本都等于 `package.json`；权限、图标与 `_locales` 符合附录 C；没有 source map、`.env*`、测试残留与 E2E 钩子；zip 里的文件与构建目录逐字节相同。
7. 附录 H 的手工冒烟清单，Chrome 与 Edge 各一次（用户执行）；另从零克隆 → `npm ci` → `npm run build` → 在干净的 Chrome 里加载 → 一次真实总结。
8. 提交（`chore(release): v<版本>`）并把 Release 说明放进 `docs/releases/v<版本>.md`，随版本 PR 一起合并。main 上这个提交的 quality 跑绿后，在 main 上手动触发 `release` 工作流（`.github/workflows/release.yml`，输入版本号，不带 `v`；别的分支会被拒绝）：第一个任务只有读权限，检查版本号与说明文件、确认 quality 已通过，重新打包并跑第 6 步的三项检查；第二个任务才能写仓库，它不装依赖，只拿打好的 zip 打 tag `v<版本>`、建 Release。用户已同意由 Claude 触发这个工作流发 Release（2026-11-09）；上传商店仍由用户做，用 Release 上的那个 zip。
   - Release 说明按计划**附录 I** 的骨架写，不要把 CHANGELOG 段落直接贴上去：标题 `## YiPie v<版本> · 一瞥 v<版本>`、发布日期、中英各一句摘要，然后英文 `### What's new` / `### Verification / 验证` / `### Install`，`---` 之后是逐条对应的中文 `### 本版本更新内容` / `### Verification / 验证` / `### 安装`。链接用仓库绝对地址，安装包名照附件写（`yipie-<版本>-chrome.zip`，不带 `v`），最低浏览器版本等按这个版本的真实情况写。
   - 事后修正用 `gh release edit <tag> --notes-file <文件>`，只换正文，不动 tag、附件与 Latest 标记。
9. Chrome 应用商店与 Edge 加载项商店：用户分别在 Chrome 开发者后台和微软合作伙伴中心上传同一个 zip、提交审核。商店文案、权限理由、截图与宣传图在项目文件 `store/`（Edge 的逐项文案与表单答案在 `store/edge-listing.md`）；界面有变化时重拍截图（`store/tools/` 里有截图用的 Playwright 脚本，临时放进 `e2e/` 跑完再移走）。隐私政策链接指向仓库里的 `PRIVACY.md`，数据处理方式变了要同步改它和两个商店后台的隐私表单。
