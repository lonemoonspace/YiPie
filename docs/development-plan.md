# 一瞥 YiPie · 开发计划

> **版本**：v4.31（2026-12-31），历次改动见附录 F
> **状态**：阶段 0–6 的自动化部分全部完成，阶段 3–5 留给你的手工项见 §3 的表格。v0.1.0（2026-10-16）起已发布，最新是 v0.2.3（2026-12-26），GitHub Release、Chrome 应用商店与 Edge 加载项商店用同一个包。之后按 GitHub 里程碑推进：v0.2.4 可靠性、腾出 SW 体积与费用显示、v0.2.5 打磨、v0.3.0 证据与导出，逐条见 issue #68
> **权威性**：本文档是路线图的唯一权威来源。`README.md` 的路线图表格、`CHANGELOG.md` 的条目都是摘要，与本文冲突时以本文为准。
> **维护规则**：调整阶段划分、交付物、验收标准、§1.3 的技术决定或 §11 的已决事项，必须在本文内改，并在附录 F 记一行；不要只改 README。

## 1. 产品定义

把当前网页交给**你自己配置的 OpenAI 兼容模型服务**，在页面上的浮动面板里拿回一份可以直接读的总结，并能就这一页继续追问。

| 项目     | 决定                                                                                                                                                                                         |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 形态     | Chrome / Edge（Manifest V3）浏览器扩展；界面是嵌在页面里的浮动面板（扩展 iframe）                                                                                                            |
| 模型接口 | 只支持 OpenAI Chat Completions 兼容接口：`POST {baseURL}/chat/completions` + SSE 流式。OpenAI、DeepSeek、OpenRouter、Ollama、vLLM 等一律以「base URL + Key + 模型名」接入，不为任何一家写专用分支 |
| 数据流向 | 浏览器 →（用户自己的）模型服务。没有中间服务器                                                                                                                                               |
| 凭据     | API Key 只存在 `browser.storage.local`，且该存储区只对扩展自己的页面开放（内容脚本读不到）；不入日志、不入快照、导出时默认剔除                                                                |
| 界面语言 | 中文与英文，设置里可切换                                                                                                                                                                     |
| 分发     | GitHub Release 附件（zip）、Chrome 应用商店与 Edge 加载项商店，三处是同一个 zip；两个商店由你提交（Chrome 应用商店 v4.8 起，Edge 加载项商店 v4.15 起）                                        |
| 许可证   | MIT，公开仓库                                                                                                                                                                                |
| 遥测     | 无。不埋点、不上报崩溃；错误只在面板与设置页可见                                                                                                                                             |
| 成本     | 零服务端成本；token 由用户自付                                                                                                                                                               |

### 1.1 可验证的目标（不是口号）

1. **安装时零站点权限**：manifest 里没有 `host_permissions`，也没有静态 `content_scripts`；`web_accessible_resources` 只有面板页面；`permissions` 与附录 C 的清单逐项一致，由 CI 比对构建产物。模型服务的访问权在用户保存配置时按 origin 运行时申请。
2. **service worker 保持小**：`background.js` < 110 kB（原定 150 kB，v4.24 改用 `zod/mini` 后收紧，实测 88.46 kB，见 §9）。SW 里既没有 UI，也没有模型请求代码（D4），这条才能长期成立。
3. **用户数据不会被静默改写或删除**：每个持久化值都有 schema 与版本信封；坏数据先隔离备份、再让用户看见；删除只来自用户的显式操作。
4. **端到端可测，且不依赖真实 Key**：阶段 1 起，E2E 在真实 Chromium 里跑通「打开页面 → 触发 → 流式输出 → 停止 / 完成」；阶段 3 起再覆盖「刷新后再次触发 → 恢复上次对话」。模型一侧由本地假服务提供（§6）。Playwright 点不了工具栏图标和右键菜单，这几条触发路径由手工冒烟清单覆盖（附录 H）。
5. **用量如实**：服务返回 `usage` 时显示真实值；拿不到时显示带「≈」的本地估算，绝不把估算当成真实值。

### 1.2 非目标

- 账号体系、云同步、团队协作、分享链接
- 服务端代理（不代付 token、不隐藏来源 IP）
- OpenAI 兼容以外的接口（Anthropic Messages、Gemini 原生、OpenAI Responses 等）。需要时由用户自己的兼容网关转换
- 工具调用 / function calling / 让模型联网：页面内容会影响模型输出，给模型任何工具，都等于让被总结的页面驱动外发请求
- 精确分词。将来若确有需要，在面板页面里按需加载词表，绝不放进 SW
- popup、浏览器侧边栏、多开面板：界面只有页面内的浮动面板（D4）
- 常驻或全站的站点权限，以及依赖它们的「换页自动总结」「新页面自动打开面板」（D3）
- Firefox、Safari
- 从其他扩展导入配置
- 移动端 / 桌面端 / 浏览器以外的形态

### 1.3 关键技术决定

每条决定都写明代价和推翻条件。推翻时在附录 F 记录。

**D1　只支持 OpenAI 兼容接口。** 一个协议覆盖绝大多数服务，服务之间的差异收敛成三个可配置项：base URL、headers、extraBody。代价是各家原生接口的独有能力用不了，总结场景用不到它们。

**D2　不用 Vercel AI SDK，自写最小客户端。** 只有一个协议时，真正需要的只有四件事：构造请求、解析 SSE、把 delta / usage / 错误归一、取消。SSE 帧解析交给 `eventsource-parser`，其余自写。

依据（2026-10-13 实测，rolldown minified）：

- 自写原型 110 行，连同 `eventsource-parser` 打包后 5.4 kB。它对着本地假 SSE 服务跑通了：SSE 注释行、`reasoning_content`、被网络分块切开的 UTF-8 字符、带缓存 token 的 usage、401 错误、流中错误事件、用户中止；
- AI SDK 全套（`streamText` + `@ai-sdk/openai-compatible` + `useChat`，不含 React）323 kB；
- 客户端跑在面板页面里，体积不是决定性因素。决定性的是：兼容差异的处理完全在我们手里（附录 D），不受 SDK 大版本改接口的牵连，也不用逐个覆盖与我们需要不符的默认值（`maxRetries` 默认 2、`includeUsage` 默认关、`maxOutputTokens` 会被映射成 OpenAI 推理模型不接受的 `max_tokens`）。

代价：边界情况要自己负责，靠 SSE 语料单测和本地假服务兜住；完整版预计 400–600 行（不含测试）。
推翻条件：阶段 4 结束时，客户端仍有语料覆盖不了的兼容问题，或代码超过约 800 行（不含测试）→ 改用 `@ai-sdk/openai-compatible`，并相应上调面板入口的预算。

阶段 4 结束时的实测：客户端（`platform/llm/client.ts` 与 `domain/llm/*`）共 898 行，其中注释与空行约三成，代码 622 行；附录 D 每一行都有语料，语料发现的问题已修（§4.5 细节 5）。真实服务的结果还要等你的手工验证（附录 D 之后），在此之前不推翻。

**D3　按需注入，不常驻。** 触发方式有三种：点工具栏图标（直接在页面里打开面板并开始总结，没有 popup）、右键菜单、快捷键。这三种手势都会授予当前页的 activeTab，SW 借此用 `scripting.executeScript` 注入内容脚本。由此带来的后果（已写进各阶段的验收）：

- 刷新后，注入的脚本已经不在，而我们不持有该站点的常驻权限，所以面板不会自己回来。用户再触发一次，面板再从快照恢复。**已定**：不做「允许读取所有网站」开关，也不做按站点授权；
- 不做「换页自动总结」「新页面自动打开面板」——它们都需要全站权限；
- Playwright 点不了工具栏和右键菜单，E2E 改用只存在于测试构建里的 host 权限和触发入口（§6）。

**D4　面板是嵌在页面里的扩展 iframe，模型请求在面板文档里发起。** 内容脚本只负责三件事：宿主外壳（closed Shadow DOM 里的拖拽、缩放、关闭）、正文提取、页面内定位。面板 UI 和模型请求都在 `panel.html`（扩展 origin）里运行。这样：

- 模型请求不经过 SW。SW 的回收规则（30 秒无活动、fetch 响应超过 30 秒才到达）和长时间流式无关，不需要 port 桥、帧协议和保活；
- 关闭面板或离开页面时 iframe 销毁，请求随之结束，没有孤儿请求；
- 用户在面板里输入的追问位于独立文档，页面脚本监听不到这些键盘事件；页面 CSS 也影响不到面板；
- 凭据只出现在扩展进程里，内容脚本和页面进程都拿不到；
- React 只出现在扩展页面（面板与设置页共享一个 chunk），内容脚本不带 React。

代价：

- `panel.html` 要列入 `web_accessible_resources`（开 `use_dynamic_url`，并且面板只在后台登记过的标签页里工作）。若 `use_dynamic_url` 下出现兼容问题，退回静态 URL，代价是网站可以借此探测到扩展已安装；
- 每个打开的面板多一个扩展进程帧；
- iframe 首次加载需要时间，所以外壳先由内容脚本立即画出。

阶段 1 必须先验证两件事：

- 带 COEP 或严格 CSP 的页面能否嵌入；
- 嵌在公网页面里的扩展 iframe 请求 `localhost`（Ollama 等）时，是否受 Chrome「本地网络访问」限制。Chromium 扩展团队在 chromium-extensions 论坛答复过：有对应 host 权限的扩展不受影响；但没有专门说明嵌入式 iframe 的情况。

推翻条件：

- 本地网络验证不通过且无法规避 → 本地地址的请求改为经 SW 代发（只对 loopback / 私网 origin 启用，并配心跳保活）；
- 相当一部分页面无法嵌入 iframe → 这些页面改用浏览器侧边栏显示同一个面板页面。面板本来就是扩展页面，换容器的成本很小。

被否决的方案：

- 页面内 Shadow DOM 面板 + SW 代发请求（v1）：需要流式桥与保活，每次注入的内容脚本要带 React 等全套 UI，页面能监听到面板里的输入；
- 浏览器侧边栏：工程上最干净，但面板不再浮在页面上、还会挤窄页面。按你的偏好不选，只保留为上面的退路。

**D5　不做精确分词。** 预算用保守近似（`domain/token-estimate.ts`）；显示用量时优先用服务商返回的 `usage`。

## 2. 架构基线

### 2.1 一次总结的完整路径

1. 用户手势：点工具栏图标、右键菜单或快捷键（都会授予当前页的 activeTab）。
2. SW 先等隔离闸门（`storage.local` 关上之前不注入，失败就不注入），再用 `executeScript` 注入内容脚本。受限页面不注入，在工具栏图标上给出提示。
3. 内容脚本立即画出宿主外壳，经 `content.hello` 取得一个新 nonce（每挂载一次面板 iframe 换一个，登记在 `storage.session`），在外壳里嵌入 `panel.html#<nonce>`。iframe 带 `credentialless`，带 COEP 的页面也能加载（附录 F）。后台同时记下这次挂载的页面键（阶段 3 起，由浏览器报告的标签页 URL `sender.tab.url` 算出，不信任内容脚本自己报的 URL；`sender.url` 是文档载入时的 URL，单页应用的 `pushState` 改变不了它），并告诉内容脚本。页面没有重新载入就换成了另一页时，内容脚本关闭面板（§4.4 细节 12）。
4. 面板的第一个 RPC 是 `panel.attach(nonce)`。SW 核对「nonce + 发送方标签页」一致，把 nonce 绑定到这个面板文档（`documentId`）。之后后台只为它服务：除 `panel.attach` 外，面板的每个调用都要求发送方就是这个文档，没接上的面板文档（例如页面自己加载的）什么也拿不到。
5. 面板经 RPC 请求正文：SW 用 `tabs.sendMessage` 问内容脚本（frameId 0），用 schema 校验回复，再转交给面板。
6. 阶段 3 起，面板接上后先读本页的对话快照（`snapshot.get`，后台按发送方的标签页和登记的页面键取）：有就恢复，不发请求；没有才总结。
7. 每次请求，面板经 RPC 并行读取模型菜单与正在用的模型（`models.current`，只带这一个模型的 Key）、Prompt 列表（`prompts.list`）和裁剪策略（`settings.current`），按上下文窗口把正文裁到预算内，用默认 Prompt 的模板渲染消息，后接已有的对话与新问题，`fetch` 用户的服务，流式渲染。阶段 1 起改为经后台读，不直接读 `storage.local`：解读存储的只有一处，读也走隔离闸门（附录 F）。
8. 写入（快照、配置变更）一律经 RPC，交给 SW 的写队列。回答完成后，面板把整段对话（只有回答与追问）经 `snapshot.save` 存进 `storage.session`。

面板、SW、内容脚本之间不用 `window.postMessage`，因为页面可以伪造它。

### 2.2 硬约束及其强制手段

这些不是建议，是 CI 会拦下来的东西。改动前先读 `AGENTS.md`。

| 约束                     | 落地位置                                                   | 由什么强制                                                                                                                                                                                                       |
| ------------------------ | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 契约优先                 | `src/contract/**`                                          | zod schema 同时推导类型、读写校验、存储信封版本。只能从 `zod/mini` 引用，`zod` 的其它入口（`zod`、`zod/v4`、`zod/v3`、`zod/locales` 等）由 ESLint 拦下；schema 报错的文字由 `contract/issues.ts` 写（v4.24） |
| 分层单向依赖             | `contract → domain → platform → features → entrypoints`    | ESLint `import-x/no-restricted-paths`（反向依赖直接报错）                                                                                                                                                        |
| 运行上下文边界           | 附录 A 中每个 platform 模块都标注了允许的上下文            | ESLint（纯类型导入放行）。**SW**：background 入口不得引用 `features/**`；contract / domain / platform / background 不得在运行时引用 React，所以 SW 能触及的代码里没有 React。**内容脚本**（`entrypoints/injected.ts`、`platform/{panel-host,extract}/**`、`platform/rpc/lite-client.ts`）：不得在运行时引用 React、zod、定义 schema 的 contract 文件、`platform/{storage,llm,settings}`、`features`（内容脚本侧的 RPC 客户端不做 zod 校验，校验在服务端）。都已落地，并用故意违规的临时文件自测过 |
| 单一写队列               | `src/platform/storage/tx.ts`                               | `createRepo(...).update` 在队列内完成读改写；几条记录一起变（列表与默认项）时，在同一个队列任务里用 `updateUnqueued`；`wxt-store` 只允许 `platform/storage/**` 引用（ESLint）                                    |
| RPC 全校验 + 调用方策略  | `platform/rpc/server.ts`；方法表在 `contract/rpc.ts`       | 每个方法声明允许的调用方（设置页 / 面板 / 内容脚本）。服务端统一校验：发送方是本扩展、调用方类型在白名单内、入参通过 zod；未声明即拒绝。调用方是面板时，除 `panel.attach` 外还须是本 tab 已接上的文档 |
| 凭据隔离                 | SW 启动时调用 `storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })`，经 `ensureLocalStorageIsolated()` 闸门使用，失败即关闭（fail closed） | 单测：浏览器确认隔离之前不运行任何 RPC handler、不注入内容脚本，确认失败时 RPC 一律返回 `storage-not-isolated`、注入改为图标提示。E2E：在内容脚本的隔离世界里读 `storage.local` 失败 |
| 模型请求只在扩展页面发起 | `src/platform/llm/**`                                      | 只允许 `features/{panel,settings}` 引用（ESLint，阶段 1 落地）                                                                                                                                                   |
| 权限最小化               | `wxt.config.ts` 的 `manifest`                              | `scripts/check-manifest.ts` 比对产物 manifest 与附录 C（清单在 `scripts/lib/manifest-policy.ts`），多一项或少一项都失败；并扫描产物，确认 E2E 构建专用的触发入口没有混进生产构建                             |
| 体积预算                 | `scripts/check-bundle-budget.ts`                           | 阶段 0 起进 CI，按入口断言（§9）；判定在 `scripts/lib/bundle-budget.ts`                                                                                                                                          |
| 不做精确分词             | `src/domain/token-estimate.ts`                             | 保守近似 + 服务商 `usage`                                                                                                                                                                                        |
| 只读控制面可测           | `platform/storage/types.ts` 的 `StorageLike`               | 业务逻辑依赖窄接口，测试用内存实现（`tests/helpers/memory-store.ts`）                                                                                                                                            |

## 3. 阶段总览

规模是相对量级（S ≈ 一个纵切片，M ≈ 数个纵切片，L ≈ 需要多轮迭代），不是工时承诺。

| 阶段 | 主题                   | 关键交付物                                                                                                                             | 规模 | 需要你手工验证                         | 状态   |
| ---- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------- | ------ |
| 0    | 走骨架（在本仓库重做） | 分层架构、契约层、存储层（信封、写队列、读取三态、隔离备份）、带调用方策略的 RPC 控制面、凭据隔离、工具链与 CI（含 manifest 与体积检查）、E2E 冒烟 | S    | 否                                     | 已完成 |
| 1    | 最小可用纵切片         | 技术验证；单个模型配置 + 权限申请；点图标在页面里打开面板并流式总结；自写客户端；安全 Markdown；本地假服务 E2E                           | L    | 是（真实 Key 总结一次 + 触发路径冒烟） | 已完成（Edge 复核与冒烟并入阶段 3） |
| 2    | 配置管理               | 多模型 / 多 Prompt 的增删改、排序与默认项；列表的数据语义（`unrecognized` 行、隔离备份的查看与删除）；权限生命周期；面板里的模型切换     | M    | 否（附录 H 有一项可选检查）            | 已完成 |
| 3    | 对话与恢复             | 追问；快照与恢复；右键菜单；预算与裁剪；用量显示                                                                                       | M    | 是（触发路径冒烟）                     | 已完成，待手工冒烟 |
| 4    | 兼容与健壮性           | 完整错误分类与重试策略；兼容差异矩阵（附录 D）与语料；推理内容；受限页面；扩展更新后的接管                                              | M    | 是（几个真实服务各一次）               | 自动化部分已完成，待真实服务验证与手工冒烟 |
| 5    | 阅读体验与设置完整化   | 引用定位原文；选区总结；提取降级；主题与字号；测试连接；导入导出；通用设置                                                             | L    | 部分                                   | 自动化部分已完成，待手工冒烟 |
| 6    | 硬化与分发             | 无障碍；英文界面与语言切换；权限与体积终审；发版流程；GitHub Release                                                                   | M    | 是（发布前冒烟）                       | 已完成；v0.1.0（2026-10-16）起发布，每次发版前按附录 H 冒烟（`AGENTS.md`「发版」第 7 步） |

依赖顺序是线性的：0 → 1 → 2 → 3 → 4 → 5 → 6。从阶段 1 起，每个阶段结束时产品都能日常使用。

每个阶段结束时必须能回答三个问题：这阶段证明了什么？怎么复现？还剩什么没做？

## 4. 阶段详情

### 4.1 阶段 0 —— 走骨架（在本仓库重做）

**目标**：证明这套架构能跑通一根真实纵切片，而不是先铺一堆空目录。原型环境里做过一次，代码没有保留下来，在本仓库按本文的约束重做。2026-10-13 完成，实测数据见附录 E。

**交付物**

```
src/contract/      storage.ts（键与信封）· general-settings.ts · rpc.ts（含每个方法允许的调用方）
src/domain/        token-estimate.ts · patch.ts
src/platform/      storage/{types,tx,repo,quarantine,wxt-store,access-level,index}.ts
                   rpc/{messaging,caller-policy,server,client}.ts
                   settings/general-settings-service.ts · logger/index.ts
src/features/      settings/（设置页与 hook）· theme/（颜色 token、应用主题）
src/entrypoints/   background/index.ts（启动时限制 storage.local 的访问级别）· options/*
tests/             契约、领域、存储（队列防丢更新、读取三态、隔离备份）、RPC（调用方策略、分发、客户端）、
                   设置服务、两个检查脚本的判定逻辑
e2e/               fixtures.ts（加载扩展）· smoke.spec.ts（真实 Chromium）
scripts/           check-manifest.ts · check-bundle-budget.ts · lib/（判定逻辑，有单测）
.github/workflows/ quality.yml（gate + build + 两项检查 + E2E）
```

与原计划的出入（附录 F 有记录）：

- 隔离备份（`quarantine.ts`）从阶段 2 提前到这里：读取三态里的 invalid 一旦被下一次保存覆盖，原值就没了，不能等到阶段 2；
- 不做 `contract/index.ts` 汇总导出：按文件引用，免得一处运行时引用把所有 schema 连同 zod 带进不该有它们的入口；
- 检查脚本用 TypeScript 写，由 Node 22 内置的类型剥离直接运行，不再是 `.mjs`。

**验收标准**

- [x] `npm run gate`（compile + test + lint + format）与 `npm run build` 全绿，并在 CI 中可重复
- [x] E2E：扩展能加载 → SW 起得来 → 设置页渲染 → 改一个设置，经后台 RPC 落盘 → **刷新页面后仍在**（排除「只活在 React state 里」的假通过）。另断言了存储里的信封原文，并覆盖了「坏数据 → 设置页提示 → 保存前备份」
- [x] 单测：保存一个设置字段不会重置其它字段（patch 必须逐字段显式 optional，原型环境里抓到过这个缺陷）
- [x] 单测：token 估算按码点计数（用 100 个 emoji 断言；单个 emoji 区分不了「按码点」和「按 UTF-16 单元」，原型环境里也抓到过）
- [x] 单测：未在方法表里声明的调用方被拒绝（包括内容脚本调用不属于它的方法）
- [x] `check-manifest`：产物里只有附录 C 中阶段 0 引入的项
- [x] 体积检查跑出第一份基线：`background.js` 100.88 kB，整包 407.85 kB

**阶段小结**

- **证明了什么**：
  - 分层、唯一写入口、SW 不含界面代码，都由 ESLint 强制，且用故意违规的临时文件验证过会报错；
  - 存储的信封、读取三态、隔离备份、「版本更新的数据只读」，在单测和真实 Chromium 中都成立；
  - RPC 只认浏览器提供的 sender，未登记的调用方被拒绝；
  - 凭据隔离 fail closed：浏览器确认 `storage.local` 只对扩展页面开放之前，RPC 不运行任何 handler，确认失败时一律拒绝（单测；E2E 能读到设置，说明真实 Chromium 里确认成功了）；
  - 「设置页 → RPC → SW 写队列 → 存储 → 刷新后仍在」这条往返在真实浏览器里跑通，CI 可重复。
- **怎么复现**：`npm ci && npm run gate && npm run build && npm run check:manifest && npm run check:bundle && npm run test:e2e`
- **还没做**：
  - 凭据隔离的 E2E 断言（需要内容脚本，阶段 1）；内容脚本的 lint 边界（阶段 1）；
  - 隔离备份在设置页的查看与删除（阶段 2）；
  - 调用方判定目前要求 `sender.url` 的 host 等于扩展 id。面板在 `use_dynamic_url` 下的 `sender.url` 是什么形态，由阶段 1 的技术验证第 1 项确认，必要时调整 `caller-policy.ts`；
  - zod 占 `background.js` 的 84%（见 §9）。目前离预算还远，先记下来。

### 4.2 阶段 1 —— 最小可用纵切片

**目标**：用最短路径做出一个每天能用的版本，同时尽早验证 D3 / D4 的风险点。

**本阶段结束时你能做的事**：在设置页填好一个模型，然后在任意网页点工具栏图标或按快捷键，页面里出现面板并流式输出总结，随时可以停止。

**第一步：技术验证**（结论写进附录 F；任何一项不通过，都先按 §1.3 的推翻条件处理）

1. **iframe 嵌入**：在普通页、带严格 CSP 的页、带 `Cross-Origin-Embedder-Policy: require-corp` 的页上，`use_dynamic_url` 下的 `panel.html` 能否加载；同时记录面板发出的消息里 `sender.url` 是什么形态，调用方判定依赖它。
2. **跨域与本地网络**：面板嵌在 `https` 公网页面中，确认两件事：
   - 对已授权的 `http://localhost:<端口>` 发起的流式请求不被拦截（当前 Chrome 稳定版）；
   - `use_dynamic_url` 下，面板的跨域请求仍享有 host 权限带来的 CORS 豁免。
3. **Edge**：以上两项在 Edge 当前稳定版上是否一致。
4. **就绪耗时**：记录「外壳可见」与「面板可交互」两个时间点的基线。
5. **体积**：按 §9 的口径出第一份实测数，校准预算。

**技术验证结论**（2026-10-14，Playwright 自带的 Chromium 141；详细记录见附录 F 的 v4.2 一行）：

| 项 | 结论 |
| --- | --- |
| 1. iframe 嵌入 | 普通页、严格 CSP（含 `frame-src 'none'`）的页都能加载。**带 COEP 的页不能**，manifest 里声明 COEP 也没用；给 iframe 加 `credentialless` 后能加载，`chrome.storage`、消息和跨域豁免都照常，已采用。面板消息的 `sender.url` 用的是扩展的固定 id（不是动态 GUID），调用方判定无需改动。页面用固定 URL 自行嵌入 `panel.html` 只会得到错误页 |
| 2. 跨域与本地网络 | 让测试页被当作公网页面（`--ip-address-space-overrides`），面板对 `http://localhost` 的流式请求不被拦截；同一个页面自己的脚本去请求 localhost 则被「本地网络访问」拦住，说明该限制是开着的，只是不作用于有主机权限的扩展面板。不带 CORS 头的响应也能读到，主机权限的跨域豁免在 `use_dynamic_url` 下成立。**这是 Chromium 141 的结果，当前 Chrome 稳定版需要你复核** |
| 3. Edge | 需要你在 Edge 当前稳定版上手工验证（附录 H） |
| 4. 就绪耗时 | 外壳可见：脚本里约 4 ms，E2E 里约 18–22 ms（含 Playwright 往返）；面板就绪（接上并读完模型配置）：E2E 里约 150–175 ms |
| 5. 体积 | 见 §9：各入口都远低于预算，预算不变 |

**交付物**

| 文件 | 内容 |
| --- | --- |
| `src/contract/model-config.ts` | `ModelConfig`：id / 名称 / baseURL / apiKey / model / headers / extraBody / contextWindow / 是否请求流式 usage。`contextWindow` 只用于预算，不发送。存储一开始就是列表信封，本阶段界面只编辑其中一条，避免阶段 2 再改 schema |
| `src/contract/page-context.ts` | 提取结果：title / url / lang / text / 是否截断 |
| `src/contract/rpc.ts`（扩展） | 本阶段的方法及其允许的调用方：`content.hello`（内容脚本）、`panel.attach` / `page.getContext`（面板）、`models.add` / `models.update`（设置页） |
| `src/contract/rpc-wire.ts` | 通道名与请求 / 回复的形状，只有常量和类型、不依赖 zod。阶段 0 里它们和 schema 同在 `rpc.ts`，内容脚本若从那里取通道名，会把 zod 和全部 schema 一起带进去 |
| `src/platform/rpc/{server,caller-policy}.ts`（扩展） | 新方法纳入调用方策略 |
| `src/domain/llm/request.ts` | 构造请求。请求体只含 `model`、`messages`、`stream: true` 和可选的 `stream_options`，再合并 extraBody，保留键 `model` / `messages` / `stream` 不可覆盖。头部为 `Authorization`（有 Key 时）加用户 headers |
| `src/domain/llm/stream.ts` | 把 SSE 事件归一为 `content` / `usage` / `error` / `done`（纯函数，用语料单测） |
| `src/domain/llm/errors.ts` | 错误分类 v0：鉴权 / 未授权访问 / 网络 / HTTP / 已取消 / 未知 |
| `src/domain/url.ts` | base URL 规范化（去尾斜杠、去掉误贴的 `/chat/completions`）；origin → 权限匹配模式；可注入 URL 判定 |
| `src/domain/prompt/default-prompt.ts` | 内置的一套总结 Prompt（阶段 2 前不可配置） |
| `src/domain/i18n/**` | 取词函数与中文消息表（纯数据 + 纯函数，各上下文都能用；英文在阶段 6 加入） |
| `src/platform/llm/client.ts` | `fetch` + `eventsource-parser` + `AbortSignal`；空闲看门狗（首字节与流中各一个阈值） |
| `src/platform/permissions/origin-access.ts` | 按 origin 申请与查询；必须在点击回调里、任何 `await` 之前调用 |
| `src/platform/triggers/{action,commands}.ts` | SW 侧：图标与快捷键的回调 |
| `src/platform/inject/inject.ts` | SW 侧：nonce 登记、`executeScript` 注入、受限页面判定与图标提示。注入前先 `await ensureLocalStorageIsolated()`，失败就不注入并在图标上提示：内容脚本只能出现在 `storage.local` 已经关上之后 |
| `src/platform/extract/readability.ts` | 基于 `@mozilla/readability` 的正文提取（降级方案在阶段 5） |
| `src/platform/panel-host/host.ts` | 内容脚本侧：closed Shadow DOM 外壳、iframe 挂载、重复注入守卫。宿主挂在 `<html>` 下，页面重建 body 碰不到它；页面删掉宿主则重挂 |
| `src/features/markdown/**` | 安全渲染管线（规则见 §8） |
| `src/features/panel/**` | 面板 UI 与状态机：`idle → extracting → requesting → streaming → done / stopped / error` |
| `src/entrypoints/{content,panel}/**` | 薄壳 |
| `src/entrypoints/options/**`（扩展） | 单个模型的新增 / 编辑表单 |
| `wxt.config.ts` | 权限、`web_accessible_resources`、`commands`、`extension_pages` CSP（附录 C） |
| `e2e/fake-llm/**` | 本地假 OpenAI 兼容服务 + fixture 页面（§6） |

与上表的出入（附录 F 有记录）：

- 内容脚本的入口叫 `src/entrypoints/injected.ts`（产物 `injected.js`），不是 `content/`：WXT 会把 `content.ts` 当成要写进 manifest 的内容脚本；
- 面板经 `models.list` 从后台读模型配置，不直接读 `storage.local`；为此 RPC 多了 `models.list`（设置页、面板可调用）；
- nonce 在 `content.hello` 时签发（`platform/inject/registry.ts`，登记表的契约在 `contract/panel-registry.ts`），页面删掉宿主后重挂时也能换新的；
- 错误分类 v0 多了「超时」和「流中错误」两类：本阶段就有看门狗，流中错误也要和网络错误分开说；
- 另加：`contract/commands.ts`（快捷键命令名）、`domain/model-form.ts`（设置页表单解析）、`platform/settings/model-configs-service.ts`、`platform/rpc/{lite-client,errors}.ts`、`platform/inject/page-context.ts`、`platform/extract/listener.ts`、`platform/runtime/settings-page.ts`；
- 页面正文的长度上限（6 万字符）放在 `platform/extract`，不在 contract：内容脚本只能从 contract 引用类型。

**关键设计决定**

1. **请求只发协议必需的字段。** 默认不发 `temperature` 和 `max_tokens`：OpenAI 的推理模型不接受 `max_tokens`（要求 `max_completion_tokens`），也不接受自定义温度，而很多兼容服务只认识 `max_tokens`。需要时由用户写进 extraBody——服务是用户的，参数也由用户定。
2. **权限申请不阻塞保存。** 保存时对 base URL 的 origin 调 `permissions.request`；用户拒绝也照样保存，配置标为「未授权」，面板遇到相应错误时给出「去授权」入口。服务本身允许浏览器跨域时，未授权也可能可用，所以「未授权」只是提示，不拦请求。
3. **触发即总结。** 图标、快捷键触发时，面板出现后直接对当前页开始总结（阶段 3 起：本页已有对话就先恢复）。v4.9 起这是默认值：设置「打开面板时自动总结」关掉后，整页面板先停在「总结此页」按钮（模型菜单已可用，换模型只改默认、不发请求），点了才请求；恢复已有对话、右键菜单的选区总结不受影响。
4. **面板只在登记过的标签页工作。** 页面自己嵌入 `panel.html` 时，`attach` 失败，面板什么也不做。后台也不依赖面板代码自律：没接上的面板文档，除 `panel.attach` 外的调用一律拒绝。
5. **取消是一等公民。** 停止 → `AbortController.abort()` → 停止读取并取消响应体；已收到的内容保留，状态为「已停止」（重新回答时例外：原来完整的回答留下，§4.4 细节 6）。关闭面板或离开页面时，iframe 销毁，请求随之结束。
6. **重复注入幂等。** 同一文档里多次触发只会复用已有面板：守卫是隔离世界里的标志，加上自己持有的宿主引用，不查 DOM，所以页面预先放置的同名元素挡不住挂载。
7. **本阶段不自动重试。** 重试策略在阶段 4 和完整的错误分类一起定。

**验收标准**

- [ ] 技术验证五项都有结论，已写进附录 F（第 1、2、4、5 项已在 Chromium 141 上有结论；第 3 项 Edge 和第 2 项在当前稳定版上的复核没有单独反馈，并入阶段 3 的手工轮次）
- [x] `npm run gate`、`npm run build`、`npm run test:e2e` 全绿（E2E 连续跑 3 遍全部通过）
- [x] 单测覆盖：
  - 请求体构造：extraBody 合并、保留键不可覆盖、headers 非字符串值被拒；
  - SSE 归一，语料覆盖：普通、分块边界切在多字节字符中间、注释行、`[DONE]`、流中错误、无 usage、末尾 usage；
  - base URL 规范化、可注入 URL 判定、错误分类 v0；
  - 注入等待隔离闸门：闸门未确认时不调用 `executeScript`，确认失败时不注入；
  - 面板必须先接上：未接上的面板文档调用 `models.list`、`page.getContext` 被拒，handler 不运行；
  - 错误详情脱敏：Key（再短也算）、自定义请求头的值、base URL 的查询参数在回显时都被替换；浏览器不会发送的请求头在保存时被拒；日志里的 URL 只记 origin。
- [x] Markdown 安全回归（用例清单见 §8；三处防线分别故意破坏，测试都会失败）
- [x] E2E：fixture 页 → 触发 → 面板出现 → 文本逐步流出 → 停止后内容保留；另有一条正常完成的路径
- [x] E2E：在内容脚本的隔离世界里调用 `storage.local.get` 失败
- [x] E2E：直接打开 `panel.html`（无从接上）时，从面板里发出的 `models.list`、`page.getContext` 都被拒，回复里没有 Key
- [x] E2E：页面预置同名元素时面板仍能挂载；页面清空并替换 body 时面板原样不动、不用重挂（宿主挂在 `<html>` 下）；页面删掉宿主后面板重新挂载并换新的 nonce；页面自行嵌入 `panel.html` 时连页面都加载不出来，也就无从 `attach`
- [ ] 手工冒烟：附录 H 中阶段 1 的各项（日常试用里没有发现问题，但没有逐项反馈；与阶段 3 的冒烟一起跑）
- [x] 手工：你用真实 Key 在真实页面上总结一次，结论写进 CHANGELOG（2026-10-14：装上试用，没有大问题，启动速度好）

**阶段小结**（自动化部分）

- **证明了什么**：
  - D3 / D4 的主要风险在 Chromium 141 上都过了：按需注入、页面内扩展 iframe（含严格 CSP 与 COEP 页面）、本地模型、主机权限的跨域豁免；
  - 完整路径「触发 → 外壳 → 面板接上 → 读正文 → 流式请求 → 安全渲染 → 停止 / 完成」在真实浏览器里跑通，假服务不带 CORS 头，请求靠的就是主机权限；
  - 凭据隔离 fail closed：内容脚本读不到 `storage.local`，闸门不通过就不注入；
  - 后台只为已接上的面板服务，错误详情和日志里不出现凭据（PR #2 审阅后补上，见附录 F）；
  - 模型输出注入不了标记，也让面板加载不了图片。
- **怎么复现**：`npm ci && npm run gate && npm run build && npm run check:manifest && npm run check:bundle && npm run build:e2e && npm run test:e2e`
- **还没做**：
  - Edge 与当前 Chrome 稳定版上的复核、附录 H 的逐项冒烟（并入阶段 3 的手工轮次）；
  - 扩展更新后，页面里残留的旧宿主（阶段 4）；
  - 正文上限是固定的 6 万字符，按上下文窗口裁剪在阶段 3；
  - 面板主题只跟随系统，跟随设置在阶段 5。

### 4.3 阶段 2 —— 配置管理

**目标**：把「用户配置」这个领域补齐——多个模型、多个 Prompt、默认项，以及它们的存储语义，让 UI 只负责渲染，不含业务判断。

**本阶段结束时你能做的事**：在设置页管理多个模型与多个 Prompt（新增、编辑、删除、排序、设为默认）；在面板里切换模型；数据无法识别时，在设置页查看、导出、删除覆盖前留下的备份。2026-10-14 完成。

**新增文件**

| 文件 | 内容 |
| --- | --- |
| `src/contract/prompt-config.ts` | `PromptConfig`：id / 名称 / system 模板 / user 模板 |
| `src/contract/selection.ts` | 默认模型 id、默认 Prompt id |
| `src/contract/mutations.ts` | 变更入参：`add` / `update`（显式 patch）/ `remove` / `move` / `setDefault` |
| `src/domain/list-mutations.ts` | 列表变更的纯函数（含默认项回退） |
| `src/domain/prompt/render.ts` | `{{var}}` 渲染器 |
| `src/platform/settings/{model-configs,prompt-configs,selection}-service.ts` | 读取；变更（走写队列）；首次安装时播种内置 Prompt |
| `src/platform/storage/quarantine.ts`（扩展） | 阶段 0 已就位（整值损坏时备份）；本阶段接上列表，并让设置页能查看、导出、删除备份（§7） |
| `src/features/settings/**` | 模型列表、Prompt 列表的基本 CRUD 界面 |
| `src/features/panel/**`（扩展） | 模型下拉 |

与上表的出入（附录 F 有记录）：

- 没有单独的 `selection-service.ts`：默认项跟着它的列表走。模型与 Prompt 共用 `platform/settings/config-list-service.ts`，每次变更在写队列的同一个槽里改列表、（需要时）写默认项、回收访问权；两个列表的默认项同在 `local:selection` 一条记录里；
- 「首次安装时播种内置 Prompt」改为：Prompt 列表还没写过时，它的内容就是内置 Prompt，第一次变更时连同变更一起写下。从阶段 1 升级的用户（从没存过 Prompt）同样有它，也不需要监听 `runtime.onInstalled`；
- `mutations.ts` 只放更新、删除、移动、设为默认的入参；新增用各自的草稿 schema（`ModelConfigDraft`、`PromptConfigDraft`）；
- 面板不用 `models.list` 读模型，改用新增的 `models.current`（菜单只有名称，外加正在用的那个模型的完整配置），模型菜单用 `models.choose` 设默认项；`models.list`、`models.setDefault` 只给设置页（见下面第 8 条）；
- 另加：`contract/backups.ts`；`domain/{origins,credentials,prompt-form}.ts`、`domain/prompt/messages.ts`；`platform/storage/{list-repo,watch}.ts`；`platform/settings/backups-service.ts`；设置页的 `features/settings/{editable-list,list-parts,fields,model-form,prompt-form,prompt-section,backups-section,use-config-list,use-origin-access,download}.*`。

**关键设计决定**

1. **只暴露变更面，不暴露整表覆盖。** 后台在写队列内「读全量 → 改 → 写全量」，任何上下文都没有「把整个数组传回去」的能力，并发期间新增的行不可能被覆盖掉。
2. **宽容读取 + 原样保留。** 认不出的行被隔离在 `unrecognized`，不参与业务、UI 不显示，写回时原样保留在末尾。
3. **Prompt 渲染器自写，不引入 Mustache。**
   - 变量白名单：`{{title}}` `{{url}}` `{{content}}` `{{selection}}` `{{language}}`；
   - 只替换一遍，替换进来的值不再解析；
   - 不做 HTML 转义（这是给模型的纯文本）；
   - 未知变量原样保留，并在编辑器里标出；
   - 没有任何变量能读到配置或凭据。
4. **默认项回退。** 删除当前默认模型 / Prompt 时，回退到列表首项并明确告知；列表为空时就没有默认项，面板引导用户去设置页。
5. **权限生命周期。** 新增配置或改 base URL 时申请对应 origin；删除配置或改 URL 后，只回收不再被任何配置引用的 origin（引用计数）。测试连接、获取模型列表、导入和欢迎页的本机检测在保存之前就申请，没保存的那些在没有设置页开着时交还（v0.2.1，#50，见下面细节 5）。
6. **写路径封口。** ESLint 禁止 `platform/storage/**` 以外的代码引用 `platform/storage/wxt-store`（阶段 0 已落地，并用故意违规的临时文件自测过）；本阶段新增的服务也只通过 repo 写入。
7. **面板里的模型下拉写全局默认项**，切换即生效；Prompt 只在设置页改，减少误改默认项的机会。v4.10 起面板另有 Prompt 下拉（列表多于一条时显示），同样只写全局默认项（`prompts.choose`）；Prompt 的增删改仍只在设置页。

实现中定下的细节：

1. **认不出的行**：一行通不过 schema，或者它的 id 与前面某行重复，就放进 `unrecognized`（`platform/storage/list-repo.ts`）；写回时原样放在已识别的行之后。只有整个值不是信封、或者不是数组时才算 `invalid`。设置页只说「另有 N 条记录当前版本无法识别，已原样保留」。
2. **默认项**：选中的 id 不在列表里（被删了、那一行损坏、从阶段 1 升级还没选过）时，以首项为默认，不会出现「有模型却没有默认项」。默认项只在一次变更会让它变化时才写下：被删时回退到首项并告知；把别的项移到最前时，把原来隐含的默认项钉住（`domain/list-mutations.ts` 的 `defaultAfterChange`）。默认项记录是更新版本写的（只读）而这次变更又要写它时，在写任何东西之前拒绝，不留半截状态。列表本身是更新版本写的（只读）时，设默认项也拒绝：那个版本对默认项的理解可能不同（PR #3 审阅意见）。
3. **移动是相对的**（上移 / 下移一步）：列表在别处变了，移动的仍是用户指的那一项。
4. **编辑只发送改过的字段**（`domain/patch.ts` 的 `changedFields`）：另一个标签页同时改了同一项的其它字段，不会被这一页改回去。
5. **回收访问权在 SW 里做**，在变更写入之后、同一个队列槽内：比较变更前后全部行（含认不出的行）引用的 origin，只回收不再被引用的；逐个回收，浏览器拒绝的（E2E 构建里的必需权限）只记日志，不影响变更本身。已知限制：另一个设置页标签页恰好在这之间为同一个 origin 申请权限并新增配置时，权限会被收回；那一行会显示「未授权」与「授权访问」，点一次即可恢复。v0.2.1 起另有一次**全量对账**（#50，`ModelConfigsService.releaseUnneededAccess` 与 `platform/permissions/tidy-up.ts`）：`permissions.getAll()` 里没有任何已存配置（含认不出的行）用到的 origin 一律交还，manifest 自带的（只有 E2E 构建有）和带通配符的（扩展从不申请，只可能是用户在浏览器里给的）不动；不带端口的授权覆盖同一主机的所有端口，用到其中任一端口的就保留。对账在写队列里读列表、交还，列表整体读不出（损坏或更新版本写的）时什么都不交还。时机是关闭标签页、浏览器启动、扩展更新，而且只在没有设置页（含欢迎页）开着时：开着的设置页可能正在测试还没保存的服务。SW 用 `clients.matchAll({ type: 'window', includeUncontrolled: true })` 找设置页，实测（Chromium 1243）关闭标签页的事件到达时，被关掉的那一页已经不在其中；最低支持的 Chrome 140 上顺序未知，所以关标签页后先等 500 ms 再查（`TAB_CLOSE_SETTLE_MS`，PR #69 审阅意见）。设置页被导航离开而不是关闭时没有事件，留到下一次关标签页、启动或更新（不监听 `tabs.onUpdated`：那样每次页面加载都会唤醒 SW）。
6. **模板**：占位符是双花括号之间的任何文字，前后可以有空格；白名单之外的都算未知，原样发送，编辑器里逐条列出，两个模板都不含 `{{content}}` 时也提示（都不阻止保存）。`{{language}}` 是回答用的语言，阶段 5 之前固定为简体中文；`{{selection}}` 在阶段 5 之前总是空的。正文被截断时，说明附在 `{{content}}` 末尾，任何 Prompt 都会带上。系统模板渲染后为空时不发 system 消息。
7. **备份**：只列用户自己的四条记录（模型、Prompt、默认项、通用设置）的备份；`storage.session` 里的面板登记表是扩展自己的簿记，不列。设置页预览一律不显示凭据；导出文件默认剔除 `apiKey`、`headers` 与 `baseURL` 的查询参数，勾选后才包含（§8）。其它区块的保存刚备份了旧数据时，备份区块经 `storage.onChanged` 得到信号，再经 RPC 重新读取（存储仍只由后台解读）。
8. **面板只拿到它要用的那个 Key**：面板经 `models.current` 读模型，得到菜单（只有名称）和正在用的那个模型的配置；`models.list` 带着全部 Key，只给设置页。这份配置是只含请求所需已知字段的 `PanelModelConfig`：`forPanel` 逐字段复制，schema 是 `z.object`，存储行上的其它字段（更新版本加的、异常数据里的）都带不过去，handler 多塞的字段也会被丢掉（PR #3 审阅意见）。面板本身是扩展页面，本来就能直接读 `storage.local`，所以这挡不住面板里的 XSS；它做的是数据最小化：面板代码出错（例如把配置写进了错误信息）时，最多牵连正在用的那一个 Key。阶段 1 的 PR 里说过阶段 2 这样做。
9. **面板的模型菜单**：选另一个模型时，当前请求立即结束、之后的报告不再显示，经 `models.choose` 写全局默认项，再用它重新总结。这是面板的第一个例外（§8）；v4.10 起 Prompt 菜单是第三个（见下一段）。快速连续切换时一次只发一个 `models.choose`，按点选的顺序：两个同时发出的选择可能以任意顺序进写队列（后台先要检查发送方）。轮到时已被更新的选择取代的不再发送，只有最新的选择会触发总结或报错（`features/panel/model-switcher.ts`；PR #3 审阅意见）。
   **一个服务的多个模型**（v4.12）：模型配置新增 `menuModels`（「面板里可切换的模型」，加字段不升版本，默认空），设置页逐行填写，也可从「获取模型列表」拉回的列表里加入。有任何一条配置列了不止一个模型时，面板的模型菜单改为按配置分组（`optgroup`，组名是配置的名称），列出各自的模型名（`menuModelNames`：`menuModels`，缺了正在用的 `model` 就把它放在最前），收起时显示正在用的模型名，悬停显示「配置名 · 模型名」；都只有一个时菜单与之前完全一样。选了某条配置下的另一个模型名，`models.choose` 带上 `model`：后台在同一个队列任务里先核对它是菜单里的名字之一（不是就以 `not-found` 拒绝、什么都不写），再把配置的 `model` 改成它、`menuModels` 写成菜单上的完整名单（原来的模型名不会从菜单里消失），最后设默认项。设置页保存时如果改了模型名，名单上的旧名字换成新名字（`followModelRename`；名单已有新名字或本来没有旧名字时不动），所以改名不会让旧名字留在菜单上（PR #16 审阅意见）。这仍是第一个例外的一部分：面板只能在设置页给出的名字之间切换，不能写入任意模型名。排版比较过四种：默认 420px 宽时一行放不下三个完整的下拉框，所以没有另加一个框。
   **面板的 Prompt 菜单**（v4.10）：选另一个 Prompt 时同样结束当前请求，经 `prompts.choose` 写全局默认项，然后用它重新总结，新总结完整了就代替这一页的整段对话（换了总结方式，旧的追问不再适用；v4.26 前是一开始就清空）；面板在等用户点「总结此页」时只改默认项。Prompt 的选择与模型的选择各走自己的「一次一个、只认最新」队列，两者都存好之后才开始请求，所以同时换两个只发一次请求，用的是两个新默认项；任何一个存失败都报错，另一个之后不再触发请求。面板拿到的仍是 `prompts.list`（Prompt 不含凭据），菜单只显示名称。

**验收标准**

- [x] 列表里塞一条 `{"foo":1}` 的脏行后：读取不炸、UI 不显示它、写回后它仍在（单测：`list-repo` 与两个列表服务；E2E：`settings.spec.ts`）
- [x] 整个值损坏时：读取降级、设置页有可见提示；下一次保存覆盖前，原值已备份到隔离键（单测覆盖模型、Prompt 列表与默认项；E2E 覆盖模型列表与通用设置）
- [x] 设置页能看到隔离备份，可以导出、可以删除（E2E 断言了导出文件的内容：默认不含凭据，勾选后原样；删除后隔离键消失）
- [x] 保存单个字段不影响其它字段（服务单测扩展到列表；E2E：另一个标签页改了 Key，这一页改名后 Key 仍在）
- [x] 删除默认项后回退正确，且有提示（删除前的确认就说明默认项会改成谁；单测 + E2E）
- [x] 删除一个配置时，仍被其它配置使用的 origin 不被回收（单测；认不出的行也算引用）。E2E 做不到：E2E 构建里 127.0.0.1 是必需的主机权限，回收不了，可选权限的授权提示 Playwright 也点不了；附录 H 加了一项可选的手工检查
- [x] 渲染器：未知变量保留；值里含 `{{…}}` 不被二次替换；特殊字符不被转义（另有：原型链上的名字算未知、`$&` 等替换模式原样插入）
- [x] 并发：设置页和面板同时发起变更，没有更新丢失（队列测试：改名、新增与面板设默认同时发生；模型与 Prompt 的默认项同时设置）
- [x] `wxt-store` 只在 `platform/storage/**` 被引用（ESLint；本阶段在 `features/settings` 与 `platform/settings` 各放一个故意违规的临时文件自测，都被拦下）

**阶段小结**

- **证明了什么**：
  - 列表的数据语义在单测与真实 Chromium 里都成立：认不出的行不显示、不丢；整值损坏先备份再覆盖；备份能看、能导出（默认不含凭据）、能删，删除只来自用户；
  - 只暴露变更面：设置页与面板同时变更不丢更新；列表与默认项在同一个队列槽里写，默认项只读时不会写出半截状态；
  - 默认项的回退、钉住与提示由 domain 的同一条规则决定，设置页删除前的确认也用它；
  - Prompt 渲染器的注入面（二次替换、原型链名字、替换模式）有回归用例；面板用默认 Prompt 与默认模型，模型菜单写全局默认项；
  - 面板只拿到正在用的那个模型的 Key：单测，加上 E2E 里从已接上的面板文档内部发出的请求；
  - 面板就绪时间没有变化（E2E 里 144–164 ms，两张列表并行读取）。
- **怎么复现**：`npm ci && npm run gate && npm run build && npm run check:manifest && npm run check:bundle && npm run build:e2e && npm run test:e2e`
- **还没做**：
  - 访问权回收的端到端验证只能手工做（附录 H，可选）；
  - 消息表整张打进了 SW 与内容脚本（见 §9），阶段 6 加英文表之前按上下文拆分；
  - 完整的 Prompt 编辑器（变量提示、渲染预览）、测试连接、导入导出都在阶段 5。

### 4.4 阶段 3 —— 对话与恢复

**目标**：从「一次性总结」变成「可以就这一页继续聊，刷新后还能接着看」。

**本阶段结束时你能做的事**：总结之后在面板底部继续追问；刷新或关掉面板后再触发一次，上次的对话原样回来，不会重新总结；右键菜单也能打开面板；正文太长时按设置里的策略裁剪，面板说明保留了多少；每个回答下面有用量和「复制」。2026-10-15 完成自动化部分，手工冒烟待你验证。

**新增文件**

| 文件 | 内容 |
| --- | --- |
| `src/contract/snapshot.ts` | 快照：pageKey / 消息（只含 assistant 回答与用户追问）/ updatedAt / 字节数 |
| `src/domain/page-key.ts` | 去掉页内锚点后的 URL（`#/`、`#!` 开头的 hash 路由保留） |
| `src/domain/budget.ts` | 输入预算 = contextWindow − 输出预留 − Prompt 与历史开销；四种裁剪策略 |
| `src/platform/snapshot/store.ts` | SW 侧：全局字节预算 + 跨标签页 LRU；标签页关闭时删除 |
| `src/platform/triggers/context-menu.ts` | 右键菜单「总结此页」 |
| `src/features/panel/**`（扩展） | 追问输入、历史、复制总结、用量显示、裁剪提示 |

**关键设计决定**

1. **快照存在 `storage.session`**（只在内存里，扩展更新或浏览器重启即清空），只存 assistant 回答与用户追问，不存带整页正文的 system / user 消息。恢复后再追问时，重新提取正文。
2. **配额按全局算。** `storage.session` 的 10 MB 由所有标签页共享，所以快照预算也是全局的（例如 6 MB），超出时跨标签页按最近使用时间驱逐。单页另设上限，超出时截断最早的消息，并在面板中标注。写失败要在面板里可见，不静默吞掉。
3. **恢复需要用户再触发一次**（D3）：刷新 → 再次触发 → 注入 → 面板读取本页快照并恢复。触发时本页已有对话就先恢复，没有才开始新的总结。
4. **裁剪策略是可见的用户设置**（`front` / `middle` / `back` / `nothing`）。发生裁剪时，面板显示「已按某策略保留约 N tokens」。`nothing` 是「原样发送」的显式选择：服务以超长拒绝时，面板给出「裁剪后重试」按钮，不自动重试。
5. **用量**：有 `usage` 就显示真实值，没有就显示「≈」估算，两者不混用。
6. **同一面板同时只有一条流**：新的总结或追问会先终止旧请求。

与上表的出入（附录 F 有记录）：

- 快照的字节数记在索引里，不在快照本身：每段对话一个键（`session:snapshot:<id>`），另有一个小索引 `session:snapshots` 记标签页、页面键、对话所在的键、最近使用时间、字节数和「已驱逐」标记，以及待删的键。全部快照放在一个键里，每保存一次就要重写几 MB，`storage.onChanged` 还会把新旧两份广播给每个扩展页面；
- 页面键不由面板提供：内容脚本 `content.hello` 时，后台用浏览器报告的标签页 URL（`sender.tab.url`）算出页面键，记在面板登记表里；`snapshot.get` / `snapshot.save` 不带标签页和页面参数，后台按发送方的标签页和登记的页面取。面板碰不到别的标签页或别的页面的对话；
- 另加：`features/panel/{conversation,latest-only,clipboard}.ts`（对话控制器从 hook 里独立出来，可在 node 里测试；串行、只认最新的发送从 `model-switcher` 抽出）、`domain/llm/usage.ts`、`platform/snapshot/tab-closed.ts`；RPC 新增 `settings.current`（面板只拿到裁剪策略，逐字段映射）、`snapshot.get`、`snapshot.save`；repo 加 `removeUnqueued`（只给扩展按设计管理寿命的记录用）；
- 右键菜单的标题是「用一瞥总结此页」：页面的右键菜单里有别的扩展，带上名字才分得清；
- 提取上限从 6 万字放宽到契约允许的 20 万字：裁多少改由面板按预算决定，「截掉开头」「截掉中间」需要完整的正文。

实现中定下的细节：

1. **预算**：输入预算 = 上下文窗口 − 为回答预留的部分（窗口的四分之一，至少 1,024、至多 8,192 tokens，只是余量，不发送 `max_tokens`）− Prompt、对话历史与新问题。只裁正文，Prompt 与历史不裁；连它们都放不下时不发送，说明原因并建议重新总结。模型没填上下文窗口时按 64,000 tokens 估算，面板和设置页都写明这是估算。裁剪按 `estimateTokens` 的同一套计费逐码点进行（`fitTokens`），不会切开一个字符；截断处写明少了什么（结尾、中间或开头），模型知道正文不完整。多处 `{{content}}` 平分预算；整条消息的估算偶尔比各部分之和多一点，裁完再量一次，不够就继续收缩。
2. **策略名表示截掉哪一部分**：`back` 截掉结尾（默认，与阶段 1、2 一样保留开头）、`middle` 截掉中间、`front` 截掉开头、`nothing` 不裁剪。加字段不升版本（§7）。
3. **「裁剪后重试」**：只在「不裁剪」的请求被服务以超长拒绝时出现，这一次按截掉结尾裁，设置不变。超长的识别：400 / 413 / 422 加上下文长度的措辞（OpenAI 的 `context_length_exceeded` 与「maximum context length」、Anthropic 网关的「prompt is too long」、Gemini 的「exceeds the maximum number of tokens」），流中错误同样识别；429 提到 token 是限流，不算。阶段 4 再并入完整的错误分类。按预算裁过仍被拒时，提示去设置页改上下文窗口。
4. **对话怎么拼**：每次请求都用当前的默认 Prompt 和重新读取的正文渲染，后面接已完成的回答与追问，再接新问题；正文与 Prompt 都不进快照。内置 Prompt 加了一句：之后的追问只依据正文直接回答，不必再写一遍总结。
5. **哪些轮次算数**：回答完成，或停止时已有内容（重新回答的那一轮见下一条），才进入对话历史并保存；失败的、停止时还没有内容的不算，可以重试，或直接问下一个问题（它被替换）。模型返回空回答算失败。
6. **换模型 = 用新模型重做最近一轮**：只有总结时就是重新总结（阶段 2 的行为不变）；有追问时只重做最后一个回答，之前的对话保留。「重新总结」和换 Prompt 重新开始，代替整段对话。
   **新回答完整了才代替旧的**（v4.26，#90）：重做期间旧的那几轮不显示，但仍在对话历史和存下的快照里。
   - 出错：旧的放回原处，错误显示在它们下面，并写明「原来的回答没有变」；「重试」和换模型接着重做没成的那一次，直接追问则接着旧的对话。
   - 停止：旧的里面只要有一个是写到自己结束的，就全部放回，新的半截不要；旧的都是用户停在半路的，才留下新的半截。另一种做法是留下半截、给一个「恢复」按钮；没有选它，因为半截可以再生成，丢掉的整段对话找不回来，而且面板一关就没有按钮可点了。
   - 到了长度上限、或可能不完整的新回答照旧代替旧的：有的服务从不说明回答结束（附录 D），不这样就永远换不掉。
   - 关掉面板或刷新：恢复出来的是旧的对话。
7. **保存**：存下的始终是已完成的对话，每一轮回答完就立即保存；重做的那一轮完成之前，存下的仍是旧的（v4.26；之前在重做一开始就保存去掉旧回答的对话，PR #4 审阅意见，中途出错或关掉面板就再也找不回来）。每次保存都是整段对话，立即发出，带着本面板的序号（revision）；后台按发送方的面板文档与序号只留最新的一次，晚到的旧保存被忽略，所以保存之间不必排队，也不会让刷新恢复出已经清掉的内容。调度器核对「面板已接上」在请求进入写队列之前；保存在写队列里轮到时，后台再核对一次发送方仍是这个标签页接上的面板，否则不存：排队期间页面刷新、新面板接上，或者标签页关了，旧面板的保存都不能盖掉新面板存下的对话，也不能给关掉的标签页留下对话（PR #4 第三次审阅）。保存失败、保存时截掉了最早的消息、恢复时发现最早的部分没有保存、上次的对话被驱逐了、读取失败，都在面板里说明，只说最新那次保存的结果。
8. **生命周期**：要等待的步骤（恢复上次的对话、换模型时写默认项）只属于发起它的那次操作，之后用户做了别的（总结、追问、重试、换模型、再次打开），或面板已离开，就不再继续。面板离开后，在途请求结束，在途保存的结果也不再显示；已发出的保存照常存下，那就是对话本身（PR #4 审阅意见）。
9. **存储一侧**：全局 6 MB、单页 512 kB（按 UTF-8 JSON 计）。驱逐跨标签页按最近使用时间，恢复也算使用；被驱逐的对话在索引里留下记号（最多 200 条），面板据此说明，而不是悄悄重新总结。单页超限时从最早的问答开始丢，保证对话仍以回答开头；连最新的回答都放不下时报错。每次保存都写一个新键（id 不复用），写好之后，一次索引写入把这一页指向它，同时把被它替换的旧键和为它驱逐的键记为待删，然后才删除；新键在写入之前就先记进待删（PR #4 补充审阅）。所以保存在哪一步失败、SW 在哪一步停下，读到的都是保存前或保存后的完整状态：不会因为驱逐了别人、自己又没存上而丢掉对话，也不会用新的索引条目读出旧的内容。存储里的每个键都在索引里（某一页指向它，或者待删），下一次保存先删掉上次没删完的。保存时新旧两份同时存在，全局预算给它留了余量（6 MB 加一页 512 kB，`storage.session` 有 10 MB）。关闭标签页时，一次索引写入去掉它的条目、把它的键记为待删，再删除；面板登记同时删除（每次关标签页都会唤醒 SW）。`storage.session` 随扩展更新清空，存储格式变了也不需要升级函数。
10. **面板界面**：每轮一个区块（问题、回答、用量、「复制」）；追问框固定在面板底部，Enter 发送、Shift+Enter 换行，输入法选词时的 Enter 不发送；追问的回答流式输出时视图跟随，除非用户自己滚走了；只有总结时不自动滚动，从开头读；重做失败、旧总结放回来时滚到末尾，错误写在那里（v4.26）。
11. **复制**：面板 iframe 的 `allow="clipboard-write"` 默认只授予 `src` 的 origin，也就是 `use_dynamic_url` 的动态 origin，而面板文档以扩展的固定 origin 提交，所以阶段 1 起这个授权一直没生效；改为写明扩展的 origin。页面用 Permissions-Policy 禁止时，按钮显示「复制失败」。
12. **换页**：面板属于打开它的那一页，对话按这一页保存和恢复。页面没有重新载入就换成了另一页（单页应用的 `pushState` / `replaceState`、hash 路由、它们之间的前进后退），内容脚本从 Navigation API 的 `currententrychange` 得知，面板随即关闭，和普通网页跳转时一样；在新页面上再触发一次，按新页面恢复或总结。页内锚点、文本片段不算换页（页面键相同）。不自动按新页面总结：那等于没有触发就发出请求（PR #4 补充审阅）。后台的页面键改用浏览器报告的标签页 URL（`sender.tab.url`，跟随 `pushState`）。E2E 发现 `sender.url` 是文档载入时的 URL，不随 `pushState` 变化，所以原先说的「关掉面板再触发一次就按新页面处理」并不成立：再触发也会绑到载入时的那一页。`content.hello` 把登记的页面键告诉内容脚本，挂载期间页面又换了（当前页面键与登记的不同）就不挂面板。整页面板在 `content.hello` 返回之前就已换页的，后台登记的已经是新页面，面板就属于新页面，不会绑到原来那一页；选区面板另外比对触发时的页面，不同就不挂（选区属于做出它的那一页，#29）。E2E 接受两种结果：关闭，或绑到当前页（v4.22 按审阅核对后写清）。

**验收标准**

- [x] 预算与裁剪测试：四种策略 × 「放得下 / 放不下 / 连 Prompt 都放不下」的边界（`tests/domain/budget.test.ts`，另有保留哪一部分、多处 `{{content}}`、继续收缩、放不下注释时放弃）
- [x] 快照：全局预算触发跨标签页驱逐；单页超限时截断并标注；写失败可见；保存在任何一次写入失败、或在任何一次写入处停下，都只留下保存前或保存后的完整状态，下一次保存清掉剩下的键（`tests/platform/snapshot/store.test.ts`；面板一侧的提示在 `tests/features/panel/conversation.test.ts`）
- [x] E2E：总结 → 追问 → 刷新 → 再次触发 → 面板恢复两轮对话（没有新请求；存储里没有正文和 Key；恢复后接着追问，请求带上两轮对话和重新读取的正文）
- [x] E2E：重做回答时服务中途断开、点停止、刷新页面，旧的对话都原样还在；新回答完整了才代替它，存下的也一样（v4.26）
- [x] E2E：关闭标签页后，该标签页的快照被删除（它的面板登记也删除，别的标签页的不动）
- [x] E2E：单页应用换页（`pushState`、后退、hash 路由）时面板关闭，再触发按新页面总结，回到原来那页再触发恢复原来的对话；页内锚点不关闭；挂载途中换了页就不挂
- [x] 用量：语料覆盖「有 usage」「无 usage」两种，分别显示真实值和 ≈ 估算（单测与 E2E）
- [ ] 手工冒烟：附录 H 中阶段 3 的各项（另有阶段 1 留下的 Edge 与当前 Chrome 稳定版复核）

**阶段小结**（自动化部分）

- **证明了什么**：
  - 对话与恢复的完整路径在真实 Chromium 里跑通：总结、追问、刷新、再次触发、恢复、接着追问；关掉标签页后它的对话随之删除；
  - 快照里只有回答与追问，没有正文、Prompt 和凭据；面板只能读写自己标签页、自己页面的对话，单页应用换了页面板就关闭；
  - 快照的保存在任何一次写入处失败或停下，都不丢已有的对话、不读出半新半旧的内容（逐个写入点测过）；
  - 预算按计划的边界逐一测过，裁剪不切开字符、标明缺了哪部分；「不裁剪」被拒后可以裁剪重试；
  - 用量真实值与估算分开显示，从不混用；
  - 同一面板只有一条流：迟到的片段不会混进新的回答（单测里故意让旧请求在新请求进行中吐出文字）；
  - 面板就绪时间没有变化（E2E 里热启动 139–152 ms；浏览器里第一次打开约 350–400 ms，`main` 上同样如此）。
- **怎么复现**：`npm ci && npm run gate && npm run build && npm run check:manifest && npm run check:bundle && npm run build:e2e && npm run test:e2e`
- **还没做**：
  - 手工冒烟（附录 H 阶段 1、3 的各项，含右键菜单、真实页面上的复制，以及鼠标点面板底部的追问框，见下一条）；
  - Playwright 的视口模拟下，离视口底部约 100 px 以内对跨站 iframe 的鼠标点击会丢（普通的跨站 iframe 也一样），追问框正好在那里，E2E 改用键盘发送，点按钮的那条把视口调高。真实浏览器里应当没有这个问题，需要你在附录 H 里确认一次；
  - 消息表又涨了约 2.5 kB，SW 到了预算的 93%（§9）：拆分消息表提前到阶段 4 开头做，不等阶段 6（阶段 4 已完成）；
  - 扩展更新后页面里残留的旧宿主（阶段 4 已完成）。

### 4.5 阶段 4 —— 兼容与健壮性

**目标**：让「OpenAI 兼容」在真实世界的各种实现上都稳定，出错时给出人话。

**新增 / 扩展**

| 文件 | 内容 |
| --- | --- |
| `src/domain/llm/errors.ts`（完整版） | 鉴权 / 未授权访问 / 限流 / 额度不足 / 超长 / 请求无效 / 服务端错误 / 超时 / 网络 / 已取消 / 未知；每类给出用户文案、是否可重试、建议动作 |
| `src/domain/llm/stream.ts`（扩展） | 推理内容的几种形态归一（附录 D） |
| `tests/fixtures/sse/**` | 兼容差异语料：附录 D 的每一行至少一条 |
| `src/platform/panel-host/orphan.ts` | 扩展更新后的接管：旧实例发现上下文失效就移除宿主；新注入的实例替换残留宿主 |
| `src/domain/url.ts`（扩展） | 受限页面清单：`chrome://`、`edge://`、其他扩展页、应用商店、内置 PDF 查看器、`view-source:` 等 |
| `src/domain/i18n/**`（拆分） | 按运行上下文拆分消息表：SW 与内容脚本只带自己用到的几条（从阶段 6 提前到本阶段开头，见 §9 阶段 3 的观察） |

**关键设计决定**

1. **不做自动重试风暴。** 只有在尚未收到任何内容时，429（遵守 `Retry-After`，上限 10 秒）、5xx 和网络错误才自动重试，且只重试一次。鉴权、未授权、超长、请求无效一律不重试。
2. **`stream_options` 自动降级。** 默认请求流式 usage；服务以 400 拒绝这个字段时，关闭该配置的这一项并重试一次。结果持久化，设置页可见、可改。
3. **推理内容**折叠显示，不进快照，复制总结时也不包含。
4. **凭据脱敏**：错误信息与日志共用一处脱敏规则，避免两套规则漂移。
5. **受限页面**：不尝试注入；没有 popup 可以显示说明，所以在该标签页的工具栏图标上显示角标，并把「此页面无法总结」写进图标的悬停文字，页面跳转后清除。

与上表的出入（附录 F 有记录）：

- 错误类别多了「模型或接口不存在」（404）：模型名写错和 Base URL 漏了 `/v1` 都是 404，提示里两样一起说；
- 消息表按上下文拆成 `domain/i18n/zh/{background,content,pages}.ts`，`zh/index.ts` 合起来给扩展页面；`format.ts` 的 `translator` 为每张表生成只认它自己键名的 `t`（SW 用 `@/domain/i18n/background`，内容脚本用 `@/domain/i18n/content`）。ESLint 不许 SW 会运行的代码和内容脚本引入整张表；`check:bundle` 另查 `background.js` 与 `injected.js` 里有没有扩展页面的键名；
- 新增 RPC `models.disableStreamUsage`：面板的第二个例外（§8），只能把一个模型的 `streamUsage` 关掉；
- 语料放在 `tests/fixtures/sse`（原样保存，Prettier 不碰），跑语料的是 `tests/platform/llm/corpus.test.ts`；
- E2E 的浏览器配置改成开发者模式：Chromium 只在开发者模式下才会在 `runtime.reload()` 之后重新加载解压的扩展，否则扩展直接消失。

实现中定下的细节：

1. **错误分类**（`domain/llm/errors.ts`）：鉴权（401 / 403）、未授权访问（没有主机权限，浏览器拦下）、限流（429）、额度不足（402，或 429 里说到 quota / balance / credit / billing）、超长（413，或 400 / 422 加上下文长度的措辞）、请求无效（其余 400 / 422）、模型或接口不存在（404）、服务端错误（5xx）、超时（我们的看门狗，或 408）、网络、已停止、未知（其余状态码、不合协议的数据）。流中的错误事件按它带的 `code` / `status` 分类，没带就看 `type` 与措辞，都看不出算服务端错误；`event: error` 也认。每类在面板上给出下一步：重试（限流、额度不足、服务端错误、超时、网络、未知），或打开设置（鉴权、未授权访问、请求无效、模型不存在、网络）。主文案不夹状态码，状态码与服务原话另起一行（「服务返回 HTTP 429：……」）；网络与未授权访问的原话来自浏览器，标为「浏览器报告」。本地地址（localhost、127.0.0.0/8、`[::1]`；127.0.0.0/8 只认四段数字的 IPv4，`127.evil.com` 这种域名不算，#51）返回 403 时，另提示 `OLLAMA_ORIGINS=chrome-extension://*`。
2. **自动重试**：只在这次请求还没收到任何内容（回答或推理）时，限流、服务端错误、网络错误重试一次；等待按 `Retry-After`（秒数或日期），没给就等 2 秒，要等 10 秒以上就不自动重试，面板写明服务建议多久后再试。流中的错误事件同样适用。等待期间面板显示「请求没有成功，N 秒后自动重试一次…」，停止按钮照样有效。
3. **`stream_options` 降级**：开着「请求用量」时，服务以 400 / 422 拒绝、且原话提到 `stream_options` 或 `include_usage`，就去掉这个字段重发一次；服务接受了，才经 `models.disableStreamUsage` 记进这个模型的配置（之后的请求一开始就不带），设置页勾选框下面说明了这一点，可以再打开。用户自己写在 extraBody 里的不动。这次重发不占上一条的自动重试。
4. **推理内容**：`delta.reasoning_content`（DeepSeek、vLLM）、`delta.reasoning`（OpenRouter、Ollama）归一为推理流，两个字段都有时只取一份；写在回答最开头的 `<think>…</think>`（较早的 Ollama 跑 R1 蒸馏模型）逐片拆出来，标签被网络分块切开也认得，不在开头的 `<think>` 是回答自己的文字。面板把推理折叠在回答上方（「思考过程」），只收到推理时状态为「正在思考」。推理不进快照、不进复制、不随追问发回；估算用量时算作输出（服务按输出计费）。只有推理、没有回答，仍算「模型没有返回任何内容」。
5. **首字节超时管到正文的第一个字节**：语料发现，原来收到响应头就换成 60 秒的流中空闲超时，而很多服务立刻回响应头、第一个 token 要等读完 Prompt 或加载完模型，附录 D「首字节很慢」那一行其实没做到。改为首字节超时（120 秒）一直管到正文的第一个字节，之后才是空闲超时。
6. **凭据脱敏一处规则**：日志不记请求的任何详情；展示给用户的详情一律经 `redactError(error, requestSecrets(config))`。所以只有一套规则，不会漂移。顺序是先从服务的原话里取出消息（JSON 按原样解析）、再脱敏、最后截断到 300 字：先截断会让跨过截断点的 Key 只剩前半截、脱敏认不出（#28、#48）；在原始 JSON 上脱敏，短的请求头值或查询参数（如 `error`、`429`）会改坏 JSON 的键或数字，吞掉错误或把可重试的 429 变成协议错误（#49）。
7. **受限页面**：只注入普通的 `http(s)` 页面；浏览器页、其他扩展、`view-source:`、`about:`、`data:`、`blob:`、`file:`、两家扩展商店都不注入；路径以 `.pdf` 结尾的也不注入（浏览器自带的 PDF 查看器）。没有 `.pdf` 的 PDF 照常注入，面板说没有可总结的正文。角标与悬停文字由浏览器在跳转时清除（阶段 1 已验证）。
8. **扩展更新后的接管**（`platform/panel-host/orphan.ts`）：E2E 证实，旧版本的内容脚本留在页面里、与扩展断开，再次注入的脚本在新的隔离世界里运行，碰不到旧实例，只看得到它的元素；不处理时新宿主叠在旧宿主上。宿主创建时带上标记属性 `data-yipie-host`，新宿主放进页面时只移除 `<html>` 下标签名为 `yipie-panel-` 加 8 位十六进制、且带这个标记的其它元素，页面自己名字相近的元素不动（PR #5 审阅：只看标签名前缀会误删页面元素。标记页面也能仿造，但那只会让我们删掉页面本来就能自己删的元素）；阶段 3 的宿主没有标记，不再被移除，阶段 3 没有发布过，只影响更新前已经开着的测试标签页；旧宿主被移除后可能把自己放回去（阶段 3 的宿主就会，每分钟最多 5 次），所以新宿主在变动观察里继续移除，每分钟至多 10 次，页面一直放回去就由它去，不陷入互相移除的死循环。旧实例在页面重新可见、获得焦点、用户点到外壳时读一次 `runtime.id`，发现断开就移除自己的宿主，不唤醒任何东西。重复注入的保护记下创建它的 runtime，页面请求的监听同样按 runtime 重装。
9. **消息表拆分**：SW 带 3 条（受限页面提示、右键菜单标题、内置 Prompt 的名称），内容脚本带 3 条（扩展名、关闭、连接失败），其余在扩展页面。`background.js` 与 `injected.js` 各小约 11.8 kB。（v4.22 核对：SW 的表现在是 4 条，受限页面提示、图标标题与两条右键菜单标题；内置 Prompt 的名称和全文在 `domain/prompt/default-prompt.ts`，整份打进 SW，约 9.9 kB。）

**验收标准**

- [x] 错误映射：401 / 403 / 404（模型不存在）/ 429 / 5xx / 超时 / 网络中断 / 超长，各有独立断言（`tests/domain/llm/errors.test.ts`；超时与网络中断另在 `tests/platform/llm/client.test.ts`）
- [x] 附录 D 每一行至少一条语料测试（`tests/platform/llm/corpus.test.ts`，有一条测试核对每一行都有）
- [x] E2E：
  - 假服务先返回 429 再成功 → 只重试一次；
  - 返回 `stream_options` 相关的 400 → 降级后重试成功，且该设置被记住。
- [x] E2E：重载扩展（`runtime.reload()`）后再次触发，面板能正常挂载，没有残留的旧宿主（另有：断开的旧宿主在页面重新可见时自己移除；会把自己放回去的旧宿主最终让位；一直放回去的页面拖不住面板）
- [ ] 手工：你用 3–4 个真实服务（例如 OpenAI、DeepSeek、OpenRouter、本地 Ollama）各总结一次，结果追加到附录 D

**阶段小结**（自动化部分）

- **证明了什么**：
  - 附录 D 的每一行都有原样的服务输出作语料，整块、7 字节分块、CRLF 三种送法都通过；语料发现并修掉了首字节超时的问题；
  - 错误按用户能做什么分类，每类给出下一步；本地 Ollama 拒绝扩展时直接给出要设的环境变量；
  - 自动重试只在没收到内容时发生、只发生一次，长等待交给用户；`stream_options` 被拒时自动降级并记住；
  - 推理内容与回答分开，不进快照、复制和追问；
  - 扩展更新或重载后，页面里不会叠着一个失效的旧面板；
  - SW 与内容脚本只带自己的消息，`background.js` 回到预算的 86%。
- **怎么复现**：`npm ci && npm run gate && npm run build && npm run check:manifest && npm run check:bundle && npm run build:e2e && npm run test:e2e`
- **还没做**：
  - 真实服务验证与附录 H 中阶段 1、3、4 的手工冒烟；
  - D2 的推翻条件按实测还没触发（客户端代码 622 行，见 D2），等真实服务的结果再定。

### 4.6 阶段 5 —— 阅读体验与设置完整化

**目标**：把常用的进阶能力和设置补齐，让用户不读文档也能把配置改对。

**阅读体验**

- **引用定位原文**：
  - 内置 Prompt 约定引用格式（照抄原文片段）；
  - 渲染为可点击的引用标记，占位符只在文本上下文里替换，跳过标签内部；
  - 点击后，面板经后台请内容脚本在页面中查找并滚动定位，用 CSS Custom Highlight API 高亮（样式经 `scripting.insertCSS` 注入，不改页面 DOM）；
  - 找不到时明确提示。
- **选区总结**：右键菜单「总结选中内容」，对应 `{{selection}}` 变量。
- **提取降级**：Readability 拿不到正文时，降级为启发式提取；正文仍然过短时，再尝试展开 open shadow root 与同源 iframe（有深度上限）。
- **主题与字号**：颜色、字体 token 只有一套（扩展页面共用 `:root`），只有一个主色；面板正文字号四档。
- **复制页面正文**：面板里的按钮。

**设置页**

- **模型**：列表、排序、设为默认、测试连接（先请求 `GET {baseURL}/models`；服务不支持时，提示可以做一次真实请求，会消耗少量 token）
- **Prompt**：编辑器（变量提示、未知变量标红、渲染预览）
- **通用设置**：主题、字号、裁剪策略、总结语言、日志级别
- **导入导出**：
  - JSON 格式；默认剔除 `apiKey` 与 `headers`，要带凭据须显式勾选；
  - 导入前预览「将新增 N 条 / 跳过 M 条无法识别」；
  - 导入的条目一律分配新 id 追加在末尾，不覆盖现有条目；
  - 全部无法识别时整体拒绝。
- **base URL 快捷填写**：常用服务只给名称 + URL，不带图标

与上面的出入（附录 F 有记录）：

- **引用不用占位符替换**：Markdown 渲染器（marked）加了一个行内扩展，只在文本上下文里识别 `[[原文片段]]`，代码、链接地址、HTML 里的不算；链接文字里的引用变成普通文字。标记是 `<button class="cite" data-quote>`，渲染器白名单只为它放行这几个属性。复制回答时引用变回「原文片段」；
- 定位经新的 RPC `page.locate`（只接受已接上的面板），后台请内容脚本查找（`platform/locate/scroll-to-text.ts`，属内容脚本，同样不许带 React 与 zod），高亮样式每次经 `scripting.insertCSS` 换新（先 `removeCSS`），只给顶层框架；
- 选区总结的触发信息（`page` / `selection`，以及右键菜单报告的选区文字）在注入前经 `executeScript` 的 `func` 写进隔离世界（`TRIGGER_SLOT`），内容脚本读完即清；面板模式记在面板登记表里，`panel.attach` 告诉面板；
- 测试连接、常用地址、Prompt 编辑器、导入导出都只在设置页，没有新的面板方法；导入是新的 RPC `config.import`（只接受设置页）；
- 「通用设置」新增面板字号（四档）与回答语言两项；裁剪策略、主题、日志级别阶段 2–4 已有。

实现中定下的细节：

1. **回答语言**：默认「界面语言」（目前是简体中文）；也可以固定为 8 种常用语言之一，或「跟随网页的语言」（取页面 `<html lang>`，写不成合法语言标签时退回界面语言，名称经 `Intl.DisplayNames` 写成中文）。v0.2.1 起（#47）只取语言标签的语言、文字与地区三部分，名称用 `fallback: 'none'`：浏览器不认识的子标签会被原样大写写进名称，而名称进的是 `<page>` 之外的 system 提示词；只认得语言时只写语言名，语言也不认得就退回界面语言。只影响 `{{language}}`，Prompt 里没用它就没有作用。
2. **字号与主题**：面板正文字号小 / 中 / 大 / 特大四档，经 `--font-size-reading` 只作用于回答与追问；面板挂载后、以及设置变化时（`onStoredChange`）重新读 `settings.current` 应用。页面里的外壳（标题栏）经 `content.hello` 拿到主题，与面板一致。
3. **提取降级**（`platform/extract`）：Readability 的正文不足 200 字时一律改用启发式结果（去掉导航、页眉页脚、侧栏、表单等，取最大的 `main` / `[role=main]` / `article`，没有就取 `body`），哪怕更短：Readability 在列表页上会挑出一小段无关文字。启发式仍不足 200 字、且页面有 open shadow root 或同源 iframe 时，在副本里展开它们（最多 3 层、10 万个节点；slot 按分配的节点展开；跳过我们自己的宿主），结果更长才采用。`extractText` 报告采用了哪种方法（测试据此断言），`PageContext` 不带它。
4. **选区总结**：右键菜单多一项「用一瞥总结选中内容」（只在有选区时出现）。触发时记下页面当时的选区（表单里的选区读不到，就用菜单报告的文字）。选区模式下 `{{content}}` 就是选区，面板写明总结的是选中的内容、这段对话不保存，不恢复对话，页面原有的对话不受影响；任何模式下 `{{selection}}` 都是触发时的选区。面板已开着时再选区触发，换成新面板；选区面板开着时再整页触发（图标、快捷键、右键「总结此页」），同样换成整页面板。
5. **引用定位**：内置 Prompt 要求逐字照抄原文、用 `[[…]]` 标出（单个引用最多 500 字）。查找对空白、全半角、大小写不敏感；各种引号（单双不分）、破折号、间隔号各算一个字符，软连字符、零宽字符这些看不见的不算（v4.23，#86），减号和范围号不会被忽略，因为它们改变数字的意思。引用里可以有一层短的方括号；照原样找过之后，再去掉两边的脚注标记（`[1]`、`[a]`、`[注 1]`）找一遍，补上只差标记的位置，去掉后不足 4 个字的不找（v4.23，#87）。可以跨元素边界，`…` 可以省略中间的部分；跳过脚本、样式、输入框和我们的宿主，原样出现的位置排在前面，取第一处可见的匹配，滚动到中间并用 CSS Custom Highlight API 高亮，不改页面 DOM。滚到哪里是先试出来的：在画面更新之前跳过去、量一量、再跳回来，然后平滑滚动。先试浏览器的 `scrollIntoView`，它把整个元素放到中间；这样还看不见引用时（元素比窗口高，例如整篇用 `<br>` 分段、一个长 `<pre>`，或者自带滚动条），按引用本身的位置由内到外逐层滚动，横向只在看不见时才动（`platform/locate/scroll-into-view.ts`，v4.23，#88）。找不到时面板写明「在网页中没有找到这段引用」。
6. **测试连接**：先 `GET {baseURL}/models`（15 秒超时），列出了模型就说明连通，并说出当前填的模型名是否在列表里；服务返回 404 / 405 / 501 表示不提供列表，此时给出「发送测试请求」按钮，发一次只有一句话的真实请求，收到第一个字就停（会消耗少量 token）。其它错误按阶段 4 的分类说明并脱敏。访问权与保存一样，在点击回调里先申请。v4.9 起表单的模型名下面另有「获取模型列表」：同一个 `GET {baseURL}/models`，只需要 Base URL（与可选的 Key、请求头），不要求已填模型名；列出的模型去重、按字母排序放进下拉框，选中即填入模型名。服务不提供列表或出错时照样说明，模型名仍可手填。
7. **常用地址**：OpenAI、DeepSeek、OpenRouter、阿里云百炼、智谱、Moonshot、硅基流动、Groq、Ollama、LM Studio，只填 Base URL，不带图标。
8. **保留字段**：`extraBody` 里的 `model`、`messages`、`stream` 在表单与 schema（`ModelConfigDraft` / `ModelConfigPatch`）两处拒绝；已存的数据里有，请求照旧忽略它们。
9. **Prompt 编辑器**：列出 5 个变量及其含义；模板里认不出的 `{{…}}` 标红并说明不会被替换；预览用一份示例页面渲染出系统消息与用户消息，原样显示（就是发给模型的文字）。
10. **导入导出**：文件是 `{ format: "yipie-config", version: 1, exportedAt, models, prompts }`，只写已知字段，不写 id；默认剔除 `apiKey`、`headers` 与 `baseURL` 的查询参数，勾选后才带上。导入在设置页里读文件、逐条按表单的规则校验并预览「将新增 N 个模型、M 个 Prompt；跳过 K 条无法识别的条目」，并说明是否带凭据；不是 JSON、不是我们的格式、来自更新版本、每类超过 200 条、或一条都认不出时整体拒绝。确认后经 `config.import` 一次追加一个列表，条目一律分配新 id，不覆盖、不改已有默认项（列表原本为空时首项自然成为默认）；所有模型服务的访问权在点击回调里一次申请。模型与 Prompt 区块监听各自的存储键，导入后或别的标签页改动后自动重读。

**验收标准**

- [x] 提取管线用固定的 HTML fixture（文章页 / 列表页 / 正文极短 / 无正文 / 正文在 open shadow root / 正文在同源 iframe）断言输出结构，不依赖网络（`tests/platform/extract/pipeline.test.ts`；shadow root 另有 E2E）
- [x] 引用定位：找到 / 找不到 / 跨元素边界 / 空白差异各有用例；高亮不修改页面 DOM（`tests/domain/citation.test.ts`、`tests/platform/locate/scroll-to-text.test.ts`；E2E 断言定位前后页面的 HTML 不变）
- [x] 表单校验在提交前拦下非法输入：headers 非字符串、base URL 非法、extraBody 含保留键、id 冲突（`tests/domain/model-form.test.ts`、`tests/contract/model-config.test.ts`；id 一律由后台分配，导入同样分配新 id，见 `tests/domain/config-transfer.test.ts` 与服务测试）
- [x] 删除 / 覆盖类操作有二次确认，确认文案说明后果（是否连同默认项一起回退）（阶段 2 已有；导入只追加、不覆盖，确认前有预览）
- [x] 导入导出往返测试：导出 → 导入 → 列表一致（凭据按选择保留或剔除）（`tests/domain/config-transfer.test.ts`；E2E 断言导出文件与导入后存储里的数据）
- [x] 键盘可达：所有控件可 Tab 到达、有可见 focus；`eslint-plugin-jsx-a11y` 无 error（控件都是原生的按钮、输入框与 `<details>`，focus 样式覆盖它们；引用标记也是按钮）
- [x] 主题 / 字号切换后，刷新仍然生效（`e2e/reading.spec.ts`，面板与外壳都断言）

**阶段小结**（自动化部分）

- **证明了什么**：
  - 正文提取在列表页、极短页、shadow root、同源 iframe 上都有合理的结果，判定逻辑有 fixture 覆盖；
  - 引用能在真实页面里找到并高亮，页面 DOM 不变，找不到时有提示；
  - 选区总结与整页总结互不干扰，选区对话不落快照；
  - 设置页能自己验证配置（测试连接、保留字段、未知变量、预览），配置能带着或不带凭据搬到别处；
  - 体积：扩展页面的共享 chunk 因 Markdown 渲染器同时被设置页用到而变大，仍在预算内（§9）。
- **怎么复现**：`npm ci && npm run gate && npm run build && npm run check:manifest && npm run check:bundle && npm run build:e2e && npm run test:e2e`
- **还没做**：附录 H 中阶段 5 的手工冒烟（点引用、右键总结选中内容）。

### 4.7 阶段 6 —— 硬化与分发

**目标**：把「能用」变成「可发布、可维护」。

- **i18n**：补齐英文消息表，设置里可切换界面语言
- **无障碍**：键盘走查 + 对比度检查 + `jsx-a11y` 全绿
- **权限与体积终审**：逐条复核附录 C 与 §9，每一条都要能回答「去掉它会怎样」
- **发版流程**：见下方固定步骤，写进 `AGENTS.md`
- **分发**：GitHub Release 附件；同一个 zip 上架 Chrome 应用商店（v4.8 起）与 Edge 加载项商店（v4.15 起，商店需要的图标、隐私政策 `PRIVACY.md` 在仓库里，商店文案与截图在项目文件 `store/`）

**发版固定步骤**

1. `npm version <version> --no-git-tag-version`：同时改 `package.json` 与 `package-lock.json` 里的所有版本字段，不要手改
2. `CHANGELOG.md` 增加对应版本条目
3. 跑完整闸门：`npm run gate` && `npm run build:e2e` && `npm run test:e2e`（E2E 跑的是 E2E 构建，先 `build:e2e`）。另跑 `npm audit`，与 `docs/dependency-audit.md` 对照。另跑一次 `npm run check:models`，核对新手引导推荐的模型还在服务（§4.8）
4. 清掉 `.output/*-chrome.zip`，避免旧包被误拷进新版本目录
5. `npm run zip`（先构建，再把这份构建打包）
6. `npm run check:manifest` && `npm run check:bundle`，再由 `scripts/verify-release.ts` 校验产物。都在打包之后，看的才是要发布的那份文件（v4.25 前两项检查在打包重新构建之前跑，#61）：
   - 解开 zip，`manifest.json` 的 `version` 等于 `package.json`；
   - `.output/chrome-mv3/manifest.json` 也是目标版本；
   - 权限与附录 C 一致，图标都在、像素对；
   - 不含 source map、`.env*`、E2E 钩子与测试构建才有的 host 权限；
   - zip 里的文件与 `.output/chrome-mv3` 逐字节相同。
7. 跑一遍附录 H 的手工冒烟清单（Chrome 与 Edge 各一次）
8. 提交、打 tag `v<version>`、推送，用 `gh release create` 发 Release，说明取自 `CHANGELOG.md`，按附录 I 的格式写（中英各一半，`--notes-file` 传文件）
9. Chrome 应用商店与 Edge 加载项商店：分别在 Chrome 开发者后台和微软合作伙伴中心上传同一个 zip 并提交审核（你来做）；界面有变化时重拍截图

**验收标准**

- [x] 体积闸门与 manifest 比对在本地和 CI 中都能失败、也能通过（各用一次故意违规的改动验证它真的会拦）：见下方阶段小结
- [ ] 从零克隆 → `npm ci` → `npm run build` → 在干净的 Chrome 里加载 → 完成一次真实总结（发布前的手工冒烟，你来做）
- [x] 发布产物里不含源码映射、`.env*`、测试残留和 E2E 钩子：`npm run verify:release`，CI 每次都跑

**阶段小结（2026-10-15，自动化部分）**

*这阶段证明了什么*

- **英文界面**：通用设置新增 `interfaceLanguage`（`auto` / `zh-Hans` / `en`，默认 `auto`；加字段不升版本）。`auto` 只在后台解析一次（`i18n.getUILanguage()`，任何 `zh` 为中文，其余为英文，`domain/i18n/locale.ts`），设置页、面板、内容脚本拿到的都是解析后的 `locale`。三张消息表各有英文版，键由 `satisfies` 对齐、参数由单测逐条核对；每个上下文的 `t` 有自己的当前语言（`translator` 返回 `t` / `setLocale` / `locale`）。SW 在第一次读完设置之前不运行 RPC handler（与隔离闸门一起等），设置变了（不论谁写的，`storage.onChanged`）就换语言并改右键菜单标题；内容脚本从注入槽（`TriggerSlotWire.locale`）和 `content.hello` 得知语言。设置页在语言确定后才渲染，换语言时整页重渲；面板跟着设置变化即时切换。
- **内置 Prompt 的英文版**：列表还没写入前随界面语言（`builtinPrompt(locale)`），写入后就是用户的数据，换语言不改它；新建 Prompt 从当前界面语言的模板开始。英文界面复制回答时引用写成 “…”。
- **浏览器自己的文字**：manifest 的名称、描述、图标标题与快捷键说明走 `_locales`（`default_locale: en`，v4.17 前是 `zh_CN`），跟随浏览器语言，没有对应语言（如德语、日语）时显示英文；`check:manifest` 核对每个 `__MSG_*__` 在每种语言里都有（附录 C 新增一行）。
- **无障碍**：
  - `jsx-a11y` 全绿（一直在 `npm run lint` 里，`--max-warnings 0`）。
  - 对比度：`tests/features/theme/contrast.test.ts` 逐对核对 `tokens.css`（文字 4.5:1，控件边框 3:1；浅色、深色、跟随系统的深色）。查出两处：浅色强调色在卡片底色上 4.40:1（改 `#2f6fdb` → `#2b6ad6`），输入框边框约 1.3:1（新增 `--color-control-border`，浅色 `#878e99`、深色 `#6b7280`）。
  - 页面扫描：`e2e/accessibility.spec.ts` 用 axe-core（`@axe-core/playwright` 4.13.0，开发依赖）按 WCAG 2.1 A/AA 扫设置页（浅 / 深 × 中 / 英，展开表单）与面板（浅 / 深，含引用、用量）。面板在 closed shadow root 里，AxeBuilder 进不去，改为把 axe 注入 iframe 直接运行。修之前它抓到的正是上面那个强调色；修之后零违规。
  - 键盘走查：同一文件里用 Tab 走完设置页与面板，断言每个可用控件都能到达、到达时 `:focus-visible` 且焦点框可见，再只用键盘完成编辑保存、定位引用、追问与重新总结。
- **发版流程**：`scripts/verify-release.ts`（判定在 `scripts/lib/release-check.ts`，读 zip 用自写的 `scripts/lib/zip.ts`，都有单测）做第 6 步的全部检查，另外核对 `.output` 里只有一个当前版本的包、zip 里的文件与 `.output/chrome-mv3` 逐个相同。CI 在两项检查之后跑 `zip` + `verify:release`。固定步骤写进 `AGENTS.md` 的「发版」。
- **闸门真的会拦**：本地分别加 `tabs` 权限、往 `background.js` 塞约 80 kB，`check:manifest`、`check:bundle` 都以非零退出并指出原因，撤销后通过；CI 上用两个故意违规的提交各跑一次（PR #7 的提交历史里，随后各自撤销），对应的步骤失败、撤销后变绿。
- **权限与体积终审**：见附录 C 末尾与 §9 阶段 6 的结果。

*怎么复现*：`npm ci && npm run gate && npm run build && npm run check:manifest && npm run check:bundle && npm run zip && npm run verify:release && npm run build:e2e && npm run test:e2e`。

*还剩什么没做*

- 发布前的手工冒烟（附录 H，Chrome 与 Edge 各一次）与「从零克隆到一次真实总结」，需要你来做；阶段 3–5 遗留的手工项一并跑
- 版本号与 Release：本阶段没有改版本（仍是 `0.0.0`），也没有发 Release；第一次发版按上面的固定步骤做，版本号由你定
- 已知限制：正文被裁剪时插进正文、给模型看的截断说明仍是中文（`domain/prompt/messages.ts`），模型读得懂，不影响回答语言；扩展没有图标，浏览器显示默认的字母图标

### 4.8 v0.2 —— 首次使用引导与引用核验（2026-11）

**目标**：装上之后一分钟内接上第一个模型；让用户一眼看出回答里的引用是不是网页原文。背景见方向文档「一瞥：接下来做什么」（2026-11-17）：瓶颈是用户而不是功能。

**首次使用引导**

1. 安装（`runtime.onInstalled` 的 `reason === 'install'`，更新不算）时打开欢迎页。欢迎页是设置页的一个视图：`options.html#welcome`，`#welcome/<key|free|local>` 直接打开其中一条路（`domain/welcome-hash.ts`）。不新增入口页面、不新增 RPC 方法，调用方仍是设置页；打开标签页用的 `tabs.create` 不需要权限。
2. 三条路（`features/settings/welcome/`）：
   - **已有 Key**：选服务（`domain/onboarding.ts` 的 `KEY_SERVICES`，或「其他」自填地址）、粘贴 Key、「连接并列出模型」→ `GET /models`，按 `pickModel` 预选；没有模型列表时填入 `model` 写着的那个名字。型号几个月就换一代，所以预选按系列名（`families`，`*` 代表版本号，例如 `gpt-*-luna`）取列表里最新的一代，不写死型号。列表里没有认得的系列时：收费的服务不替用户选（别的型号可能贵上百倍），免费的服务和自填地址取第一个通用的聊天模型。「测试并保存」发一次最短的请求（拿到第一个字就停），通过后保存并设为默认模型；失败显示原因，并给「仍然保存」。
   - **先免费试用**：`FREE_SERVICES`，每个服务一行免费额度说明和申请 Key 的链接，注明整理日期、以服务商页面为准。之后同上；只有部分模型免费的服务（`free: 'some'`）只在免费的里面选，选不出就请用户自己选。**这份名单只在扩展里，不进商店文案**（商店曾因罗列服务商名被拒，见 §11）。
   - **本地模型**：点「检测」才在点击回调里一次申请 `http://localhost:11434/*`、`http://localhost:1234/*` 两个 origin，然后列出 Ollama、LM Studio 已下载的聊天模型；Ollama 拒绝扩展来源（403）时给出 `OLLAMA_ORIGINS` 的提示。保存时同一服务的其他模型放进面板菜单（`menuModels`）。
3. 面板没有模型（`no-model`）时给出同样三个按钮，打开欢迎页的对应一条路；面板监听模型配置的存储键，设置好后自动重跑（`Conversation.modelsChanged`）。设置页的模型列表为空时显示「打开新手引导」。
4. 权限：没有新增必需权限，`optional_host_permissions` 照旧按 origin 在用户点击时申请；附录 C 不变。

**引用自动核验**

1. 回答写完（完成或停止且有文字）后，面板用这次读到的正文（选区模式下是选区加正文）跑 `domain/citation.ts` 的 `checkCitations`：与 `findQuote` 同样的宽容匹配，整段正文只规整一次。结果放在这一轮上（`Turn.citations`），不进快照。
2. 引用标记加 `data-found="yes|no"`，名称里带「原文里有 / 原文中没找到」；没找到的用提示色虚线框和「?」。回答下方显示「N 条引用，M 条在原文中找到」。渲染器只写入固定的属性值，不写入回答里的文字（§8）。
3. 恢复的对话里有引用时，再读一次正文核对；读不到就不标。核对结果到达时，这一轮的文字已经变了（用户重新总结）就丢弃。

**验收**：单测覆盖 `checkCitations`、`pickModel`、欢迎页哈希、安装事件、对话控制器的核验与 `modelsChanged`、状态归约的丢弃条件、渲染器的标记与白名单；E2E 覆盖安装后打开欢迎页、「已有 Key」走通并设为默认、测试失败后仍可保存、免费名单、设置页入口、面板三个按钮与设置好后自动总结、核验标记与恢复后的再核验。本地检测依赖固定端口，E2E 不覆盖，由手工冒烟验证。

### 4.9 v0.2.2 —— 每条要点都给出处（2026-12）

**目标**：「会给出处的网页总结」名副其实：内置 Prompt 的每条要点都带一处能在原文里找到的引用，并且能量出各个模型做到了多少。

**诊断**（v0.2.1 的内置 Prompt）：

1. 引用是可选的：规则写的是「可以在要点后附上原文……没有就不附」，模型偷懒或拿不准时就不附，这是出处时有时无的主因。
2. 格式示例里没有引用：三个预设的格式行写的是「- **关键词**：一句说明」，模型照格式行写，引用规则排在后面的通用规则里，容易被忽略，小模型尤其如此。
3. 追问只要求「先用 `> ` 一句话给答案」，没有提引用，所以追问的回答几乎不带出处。
4. 解析与核验：`[[…]]` 的识别本身没问题；模型偶尔把原文套上「」或 “” 再放进 `[[ ]]`，核验时因为网页里没有这对引号而判成「没找到」。

**改动**：

1. 三个预设（中英文）的格式行直接写成「- **关键词**：一句说明 [[原文片段]]」，深度笔记的「核心观点」「论据与数据」同样带出处。
2. 引用规则改为必需：每条「- 」要点句末附一处，逐字照抄一段连续的句子或半句（中文 10–60 字，英文 3–30 词），不用省略号拼接，优先选带关键数字或结论的句子，不抄标题或地址；找不到原文支撑的要点不写。第一行结论、「正文被截断」这类关于正文本身的说明不用附。
3. 追问：开头那句答案的末尾附上依据的原文，补充的要点同样附；正文没有答案时不附。
4. 规则最后加一条自检：写完逐条检查每条要点都以 `[[…]]` 结尾、括号里的文字能在正文里原样找到，补不上就删掉这条。
5. 核验与定位（`domain/citation.ts`）：整段原文被「」『』“”‘’ 和 "" 包住、网页里又没有这对引号时，去掉引号再找；去掉后不足 4 个字（不算空白）就不再找，免得一两个字到处都能命中；书名号和直单引号 `'`（常是撇号）不动。
6. 代价是 Prompt 变长：中文「网页总结」的 system 约 900 tokens（原来约 770），英文约 1,000（原来约 860）。第一版写得更长（中文约 970），E2E 里 2,048 tokens 窗口的「过长裁剪」两项因此连 Prompt 都放不下而失败，于是把引用规则与自检压短到现在的长度；小窗口的本地模型能留给正文的部分会少一些。
7. 只影响还没改过 Prompt 列表的用户：列表写入之后就是用户的数据（§4.7），已改过的用户可以在设置页「从预设开始」重建。

**测量**：`npm run eval:citations`（`scripts/eval/`，单独的 Vitest 配置，不进单测与 CI）。它用真实服务跑 `scripts/eval/pages/` 里的页面（四篇虚构的中英文样例，可换成自己的文件夹），每页先总结、再问一个追问，按 `domain/citation.ts` 的 `citationCoverage` 与 `checkCitations` 打分，打印「要点带出处的比例、完全没有出处的回答数、追问首句带出处数、引用在原文中找到的比例」，所有回答写进 `.output/citation-eval/`。`YIPIE_EVAL_PROMPT_FILE=scripts/eval/baseline-v0.2.1.json` 用 v0.2.1 的旧 Prompt 跑同一组页面作对照。真实请求要 API Key，由你手动运行（AGENTS.md：真实 Key 的调用由用户验证）。

**实测（2026-12-04，用户提供的测试 Key，两个小型 flash 模型，4 篇样例 × 3 个预设 × 中英文 × 2 次，总结后各追问一次）**：

| 模型 | 提示词 | 总结：要点带出处 | 总结：完全没出处的回答 | 引用在原文中找到 |
| --- | --- | --- | --- | --- |
| A | v0.2.1 | 13%–100%，中文「网页总结」13%、深度笔记约 30% | 2/24 | 100% |
| A | 本节 | 全部 100% | 0/24 | 约 100% |
| B | v0.2.1 | 0%–92%，中文三个预设都在 0%–2% | 13/24 | 100% |
| B | 本节 | 97%–100%（英文「网页总结」4 次加跑 99%） | 0/24 | 94%–100% |

第一轮新提示词后，英文深度笔记只有 74%–77%：编号步骤不算「- 」要点、模型把小节说明连同 `[[原文片段]]` 抄进标题、英文模型用引号代替 `[[ ]]`。于是规则改为「要点和编号步骤」、小节标题只写冒号前的名字、写明把占位词换成真实原文、自检写明引号不算，第二轮都到 97%–100%。追问首句带出处的比例仍不稳定（约 25%–100%），但补充要点都带出处，回答至少有一处出处。

**与 v0.3.0 的关系**：#64（E1，提取与定位）与 #63（S6，隐藏元素进入正文）管的是「正文与定位是否准确」，本节管的是「模型是否给出处」，互不重叠；#64 里「核验通过却定位不到」会让带出处的回答更常见地暴露这类问题，届时可用本节的测量页面复现。#65（代码块里的 `[[…]]`）与本节无关，`citationCoverage` 已跳过代码块。

**验收**：单测覆盖三个预设的新规则（格式行带引用、必需、追问、自检、不用省略号）、去引号匹配、`citationCoverage` 与测量脚本的打分与汇总；测量脚本用本地模拟服务跑通。真实模型上的对比由你用自己的 Key 跑。

## 5. 通用完成定义（DoD）

每个阶段、每个提交都必须满足的底线：

- [ ] `npm run gate`（compile + test + lint + format）与 `npm run build` 全绿；**新增行为必须有测试**，而不是「以后补」
- [ ] 涉及 SW / 面板 / 内容脚本之间往返的改动，`e2e/` 有覆盖，或在本文里写清为什么没有
- [ ] 涉及触发路径（图标、右键菜单、快捷键）的改动，附录 H 的冒烟清单同步更新
- [ ] 契约有变化 → 改过 `contract/**`；新的 RPC 方法已在 `contract/rpc.ts` 登记，并声明了允许的调用方
- [ ] 持久化结构有变化 → 版本号与升级函数同时到位，且有幂等测试
- [ ] 新增 manifest 权限 → 先在附录 C 写好理由，同步 `check-manifest` 清单
- [ ] 用户可见行为有变化 → 同步 `README.md` 的「当前状态」与 `CHANGELOG.md` 的 `[Unreleased]`
- [ ] 架构约束有变化 → 同步 `AGENTS.md` 的硬约束表（否则下一个人会照着旧规则写）
- [ ] 不留 `eslint-disable`、不用 TODO 注释代替实现、不用 `any` 逃逸类型
- [ ] 提交信息说明「为什么」，而不只是「改了什么」

## 6. 测试策略

| 层       | 工具                                                 | 覆盖什么                                                         | 门槛                                                |
| -------- | ---------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------- |
| 契约单测 | Vitest（node 环境）                                  | 默认值、patch 语义、升级函数幂等、脏数据兼容                     | 每个 contract 文件必配；测自己的语义，不测 zod 本身 |
| 领域单测 | Vitest（node 环境）                                  | 估算、预算、裁剪、URL、SSE 归一、错误分类、Prompt 渲染           | 关键分支全覆盖，边界值优先                          |
| 平台单测 | Vitest + 内存 store / 假 fetch                       | 服务层（读改写、队列、三态、隔离备份、快照驱逐）、模型客户端     | 不加载任何浏览器 API，保证能在 node 里跑            |
| 组件测试 | Vitest + jsdom（逐文件 `@vitest-environment jsdom`） | Markdown 安全管线、面板状态机                                    | 每个安全分支一个用例                                |
| E2E      | Playwright + 真实 Chromium + 构建产物 + 本地假服务   | 注入、面板、流式、停止、快照恢复、凭据隔离、调用方策略、权限面；界面语言；axe-core 的 WCAG AA 扫描与键盘走查（阶段 6） | 不依赖真实 API Key                                  |
| 手工     | 你 + 真实 Key                                        | 触发路径与 Edge（附录 H）、真实服务的连通性、错误提示是否人话    | 阶段 1、3、4、6 各一轮，结论写进 CHANGELOG          |

**本地假服务（`e2e/fake-llm/`）**：一个 Node HTTP 服务，监听 `127.0.0.1` 的随机端口，每个 Playwright worker 一个。响应**不带** CORS 头：面板的请求靠主机权限的跨域豁免，和生产环境一样。

- `POST /v1/chat/completions`：按请求里的场景名（把 `model` 设为 `scenario:<名字>`）返回脚本化的 SSE，并记下收到的请求头、请求体，以及客户端是否提前断开。阶段 1 有：正常（含注释行与末尾 usage）、慢速流、流中错误、不安全的 Markdown、回显 Key 的 401；阶段 3 加了不带 usage 的、按问题作答的对话（追问的回答写出问题本身）、超过约 2,000 字就以 `context_length_exceeded` 拒绝的小上下文服务。首字节延迟、推理内容、429（含 `Retry-After`）/ 500、拒绝 `stream_options` 的 400 随阶段 4 加入；
- `GET /v1/models`：给测试连接用（阶段 5）；
- `GET /*.html`：fixture 页面（普通文章、严格 CSP、COEP、预置同名元素、自行嵌入面板；阶段 3 加了约 6,000 字的长文）。

它走的是真实客户端代码路径（请求构造、SSE 解析、错误映射），生产包里也没有任何测试专用的 provider 代码。

**测试构建与生产构建只有两处差别**（`npm run build:e2e`，即 `wxt build --mode e2e`，产物在 `.output/chrome-mv3-e2e`）：

1. manifest 增加 `host_permissions: ["http://127.0.0.1/*", "http://localhost/*"]`，因为 Playwright 点不了工具栏和右键菜单，拿不到 activeTab；
2. SW 在 `globalThis.__yipieE2E.openPanel(tabId)` 上暴露与图标、快捷键相同的触发入口（只在该模式编译进去）。

`check-manifest` 断言生产产物里这两样都不存在（扫描全部脚本）；`verify-release` 在阶段 6 再查一遍。

**在内容脚本的上下文里断言**：E2E 通过 SW 调用 `chrome.scripting.executeScript({ func })`，函数运行在与内容脚本相同的隔离世界，用来验证「读不到 `storage.local`」这类约束。

**不做的事**：不为「覆盖率数字」写测试；不用测试去验证第三方库；不用 E2E 覆盖本该用单测覆盖的纯逻辑。

## 7. 数据契约、升级与兼容

**信封**：每个 key 独立存 `{ version, data }`。版本跟着 payload 走，没有全局迁移计数器——一个 key 的升级不会被另一个 key 卡住，也不会出现「全局版本对了，但某个 key 还是旧形状」。

**读时升级**：每个 key 有一串纯函数升级器（v1 → v2 → …）。读取时在内存里升级到当前版本；下一次写入时（在写队列内）才把新版本写回。升级器是纯函数，天然幂等，不需要单独的迁移执行器。现在所有 key 都是 v1，没有升级器；第一次真实的 schema 变更时再写第一个（挂在 `RecordDefinition.upgrade` 上）。

**什么时候升版本**：

- **加字段不升版本**：存储 schema 用 `z.looseObject`，新字段带默认值。旧数据读出来自动补上默认值；认不出的字段原样保留，所以装回旧版本再升级回来，新字段也不会丢；
- **改名、删字段、改语义才升版本**，同时写升级器和幂等测试。

**部分更新**：patch 的 schema 逐字段写 `.optional()`，不带默认值，也不从存储 schema `.partial()` 派生。派生出来的 patch 会带上默认值，保存一个字段就会把其它字段静默重置成默认值（原型环境里抓到过，阶段 0 有回归测试）。

**读取三态**：`ok` / `missing` / `invalid`。把 `invalid` 当成 `missing` 处理正是数据丢失的起点。`invalid` 必须被记录（含 zod issues），并让用户可见地降级。

| 情形                       | 处理                                                                                                                                                                         |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 单条记录坏（列表里的一行） | 隔离到 `unrecognized`（id 与前面某行重复的也算），不参与业务、设置页不显示，写回时原样放在已识别的行之后（阶段 2 起，`platform/storage/list-repo.ts`）                       |
| 整个值坏（不是信封，或不符合 schema） | 本次降级为默认值，写日志（含 zod issues），设置页给出提示。用户下一次保存要覆盖它之前，先把原值连同时间追加到隔离键 `<区域>:quarantine:<key>`（例如 `local:quarantine:general-settings`，一个列表，同一个 key 只保留最近 3 份；隔离键本身损坏时，它的原值也作为一份留在列表里）；设置页可查看、导出、手动删除（阶段 2） |
| 存储里的版本比当前代码新   | 该 key 只读：不覆盖、不猜测，提示用户（可能是降级安装）。repo 拒绝写入，RPC 返回 `read-only`                                                                                 |
| 未知 / 已废弃的 key        | 不自动删除；清理必须是显式的升级步骤，并记在 CHANGELOG                                                                                                                       |
| 导入时全部无法识别         | 整体拒绝并报错，不做「部分成功」                                                                                                                                             |

**原则**：任何路径都不允许静默删除或覆盖用户数据。删除只有一种来源——用户的显式操作。

**存储分区**（键常量定义在 `contract/**`，业务代码不写裸字面量）

| 区域              | 内容                                                   | 谁能读 / 谁能写                                                  |
| ----------------- | ------------------------------------------------------ | ---------------------------------------------------------------- |
| `storage.local`   | 通用设置、模型列表、Prompt 列表、默认项、隔离备份      | 扩展页面与 SW 可读；只有 SW 写；内容脚本无权访问                 |
| `storage.session` | 注入登记（tabId → nonce 与页面键）、面板快照（每段对话一个键 `session:snapshot:<id>`，每次保存换一个新键；另有索引 `session:snapshots`，记下每一页的对话在哪个键、哪些键待删，供全局 LRU 与按标签页删除） | 扩展页面与 SW 可读；只有 SW 写；内容脚本默认无权访问             |

## 8. 安全与隐私清单

每个阶段结束时过一遍，与本阶段相关的项必须仍然成立：

- [ ] **RPC 调用方策略**：发送方必须是本扩展（`sender.id`）；调用方类型（由 `sender.url` 的协议与路径、`sender.tab`、`frameId` 判定）必须在该方法的白名单内；调用方是面板时，除 `panel.attach` 外还须是本 tab 已接上的文档；入参通过 zod 解析。内容脚本只能调用登记握手（`content.hello`）；配置变更与导出只接受设置页，例外逐条列在 `contract/rpc.ts`（面板里切换默认模型及其菜单上列出的模型名、面板记录 `stream_options` 降级、面板里切换默认 Prompt）
- [ ] **凭据隔离**：`storage.local` 只对扩展页面开放，且 fail closed：浏览器确认之前不处理 RPC、不注入内容脚本，确认失败时拒绝（下一次请求再重试）；凭据不进内容脚本、不进日志、不进快照（阶段 3 起：快照只有回答与追问，没有正文与 Prompt，E2E 断言存储里没有 Key）；面板只拿到正在用的那个模型的 Key，且只含请求所需的字段（阶段 2 起，`models.current`）；导出时默认剔除（阶段 2 的备份导出起：`apiKey`、`headers` 与 `baseURL` 的查询参数，勾选后才包含；设置页的备份预览一律不显示）。展示给用户的错误详情按配置里的全部凭据脱敏（Key、每个请求头的值、base URL 的查询参数，不论长短）；日志里的 URL 只记 origin：base URL 的查询参数可能带 key，页面 URL 可能带 token
- [ ] **不加 `externally_connectable`**：一旦加上，发送方校验就从「纵深防御」变成「唯一屏障」，需要重新评估
- [ ] **面板嵌入校验**：`panel.html` 以 `use_dynamic_url` 暴露，是唯一的 web 可访问资源；面板只在后台登记过的标签页里工作。任何得知其 URL 的页面都能加载它，所以「是面板页」本身证明不了什么：后台只为已接上的面板文档服务。面板读写的对话只属于它自己的标签页和挂载时的页面（阶段 3 起，`snapshot.get` / `snapshot.save` 不带这两个参数；页面键由浏览器报告的标签页 URL 算出，页面没有重新载入就换成另一页时面板关闭）；iframe 只把 `clipboard-write` 授予扩展自己的 origin
- [ ] **Markdown 注入面**：
  - `html` token 一律转义；
  - `link` 只放行 `http(s)` / `mailto` 并转义，悬停时显示真实目标；
  - `image` 不渲染 `<img>`，只输出转义后的 alt 文本（模型输出受页面影响，渲染图片等于让页面驱动一次真实的外发请求）；
  - 引用占位符只在文本上下文里替换。

  回归用例至少包括：原始 HTML、`[x](javascript:…)`、实体编码的 `javascript:`、`data:` 链接、`![<img src=x onerror=…>](javascript:…)`、远程图片、引号逃逸、位于属性内的引用占位符
- [ ] **扩展页面 CSP 纵深防御**：`extension_pages` 额外设置 `img-src 'self' data:`、`frame-src 'none'`、`form-action 'none'`、`base-uri 'none'`、`object-src 'none'`。即使渲染管线出了漏洞，也加载不了远程图片、嵌不了框架、提交不了表单
- [ ] **不自动请求第三方资源**：页面内容不得触发任何新请求（包括相对路径命中被访站点）
- [ ] **模型没有任何工具**：页面内容一律视为不可信数据
- [ ] **权限最小化**：与附录 C 一致；新权限必须先写理由
- [ ] **无遥测、无第三方统计**：任何「顺手加个上报」的提议都按产品决定处理，默认拒绝
- [ ] **依赖审计**：`npm audit` 的已知告警逐条记录处置理由（有修复的升级，无修复的记录影响面），不为了清零而盲目降级或替换依赖。记录在 `docs/dependency-audit.md`；进发布包的依赖必须是 0 条，CI 会拦（v4.25）
- [ ] **构建链路**：装依赖会运行它们的脚本，所以装依赖的 CI 任务只有读权限、不留令牌，能写仓库的任务不装依赖；actions 固定到提交（v4.25，`tests/scripts/workflows.test.ts` 核对）
- [ ] **内容脚本只做它需要做的事**：外壳、提取、定位；不读取无关 DOM，不采集页面元数据

## 9. 性能与体积预算

口径：minified、未压缩（Chrome 解析的就是这个体积），1 kB = 1000 字节。依赖体积有两种来源：标「实测」的，是阶段 0 的构建产物按 source map 归因到各个包的结果；其余是 2026-10-13 用 rolldown 单独打包的估计值。两者有出入时以实测为准，阶段 0 的实测明显比估计大（zod 80–85 kB 对 56 kB，React 一系 219 kB 对 190 kB）。

| 指标                                 | 预算                       | 依据 / 当前                                                                                         | 由什么看守          |
| ------------------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------- | ------------------- |
| `background.js`                      | < 110 kB（v4.24 前 150 kB） | v4.24 实测 88.46 kB，预算的 80%，其中 zod 32.1 kB、内置 Prompt 9.9 kB（v4.23 为 148.42 kB，其中 zod 91.0 kB；v4.22 为 148.39 kB，v4.13 为 140.67 kB，v4.12 为 140.17 kB，v4.11 为 139.41 kB，阶段 6 为 134.24 kB，阶段 5 为 131.47 kB，阶段 4 为 128.71 kB，阶段 3 为 140.27 kB，阶段 2 为 128.84 kB，阶段 1 为 116.72 kB，阶段 0 为 100.88 kB，其中 zod 84.66 kB）；SW 不含 UI 与模型请求代码，消息表只带自己的 4 条（见下） | CI（阶段 0 起）     |
| 内容脚本 `injected.js`               | < 100 kB                   | v4.23 实测 54.70 kB（v4.22 为 51.65 kB，v4.13 为 49.59 kB，v4.11 为 49.53 kB，阶段 6 为 47.45 kB，阶段 5 为 47.10 kB，阶段 4 为 42.07 kB，阶段 3 为 53.16 kB，阶段 2 为 49.68 kB，阶段 1 为 45.48 kB）：Readability、外壳、提取与降级（启发式、展开 shadow root 与 iframe）、引用定位、换页检查、旧宿主的接管；不含 React 与 zod；消息表只带自己的 3 条（见下） | CI                  |
| 扩展页面的共享 chunk                 | < 390 kB（v4.24 前 450 kB） | v4.24 实测 334.88 kB，预算的 86%（v4.23 为 394.58 kB，v4.22 为 394.37 kB，v4.13 为 382.97 kB，v4.11 为 381.68 kB，阶段 6 为 377.17 kB，阶段 5 为 356.84 kB，阶段 4 为 335.58 kB，阶段 3 为 334.19 kB，阶段 2 为 325.63 kB，阶段 1 为 318.91 kB）：react-dom、react、scheduler、zod 与共用代码，阶段 5 起还有模型客户端（设置页的测试连接也用它）（阶段 0 实测 react-dom 207.00 kB、zod 79.88 kB） | CI                  |
| `panel` 入口（不含共享 chunk）       | < 150 kB                   | v4.23 实测 76.99 kB（v4.22 为 75.51 kB，v4.13 为 70.47 kB，v4.12 为 69.63 kB，v4.11 为 68.74 kB，阶段 6 为 65.07 kB，阶段 5 为 64.87 kB，阶段 4 为 75.59 kB，阶段 3 为 70.48 kB，阶段 2 为 61.98 kB）：marked、Markdown 管线、面板与对话控制器（eventsource-parser 与客户端阶段 5 起在共享 chunk） | CI                  |
| 整包 `.output/chrome-mv3`            | < 900 kB                   | v4.24 实测 648.16 kB（设置页入口 64.62 kB；v4.23 为 767.82 kB；v4.22 为 761.61 kB，设置页入口 63.19 kB；v4.13 为 710.74 kB，设置页入口 44.77 kB；v4.12 为 709.04 kB，设置页入口 44.51 kB；v4.11 为 705.08 kB，设置页入口 43.52 kB；阶段 6 为 671.22 kB，设置页入口 35.19 kB；阶段 5 为 644.19 kB，阶段 4 为 614.26 kB，阶段 3 为 629.98 kB，阶段 2 为 596.14 kB；其中设置页入口 32.48 kB，阶段 4 为 22.14 kB）；按各项估算，完成后约 700–800 kB | CI                  |
| SW 冷启动引入的静态资源              | 不得出现 > 100 kB 的新资源 | 无词表                                                                                              | review + 体积报告   |
| 外壳可见（注入 → 外壳出现）          | < 50 ms                    | 阶段 1：脚本里约 4 ms；E2E 里约 18–22 ms（含 Playwright 往返）；v4.22 E2E 里中位数 16 ms                                      | 阶段 1 基准；E2E 只设宽松上限 |
| 面板可交互（注入 → 面板就绪）        | < 300 ms                   | v4.22：E2E 里中位数 130 ms（Chrome for Testing 158；另一台机器上测到过 379 ms，受机器影响大）。阶段 1：E2E 里约 150–175 ms（接上并读完模型配置，含 Playwright 往返）；阶段 3：热启动 139–152 ms（先读快照，再读模型、Prompt 与设置）。浏览器里第一次打开面板约 350–400 ms，阶段 2 的 `main` 上同样如此，只是此前没有单独记录                               | 阶段 1 基准，记录不卡 CI |
| 单测总时长                           | < 10 s                     | v4.23 实测 9.1–14.7 s（76 文件 / 1205 用例，CI 六次运行，看分到的机器快慢），慢的机器上超出预算；v4.22 为 7.1 s（70 文件 / 1128 用例，4 核云端容器；另一台机器上测到过 24.8 s，时长受机器影响大）；阶段 6 约 8.0–8.1 s（61 文件 / 869 用例；阶段 5 为 7.8–9.6 s、829 用例；阶段 4 为 6.3 s、748 用例），已接近预算：大半是每个文件单独起 worker 与 jsdom 的开销，超出时先评估 Vitest 的 `isolate: false` | CI 时长             |
| E2E 单场景                           | < 60 s                     | v4.25 起 CI 在 Chrome 140 与当前稳定版上各跑一遍（两个任务并行）；v4.23 实测 99 条共约 2.1–2.6 min（CI，Chromium 1194）；v4.22 为 95 条、约 2.1 min（Chrome for Testing 158，4 核云端容器）；阶段 6 实测每条约 0.7–6 s（79 条共约 108 s；阶段 5 为 68 条约 96 s；阶段 4 为 57 条约 72 s）                               | Playwright timeout  |

阶段 1 结束时用实测值校准过一次：各入口都远低于预算，预算不变；「面板可交互」定为 300 ms。之后要上调必须在附录 F 写明理由。

阶段 0 的观察：zod 占 `background.js` 的 84%，SW 里其余部分只有约 16 kB。阶段 1–3 还会往 SW 里加注入、触发、快照，如果 `background.js` 逼近预算，第一个要评估的是 contract 改用 `zod/mini`（可摇树，按用到的校验器计体积），然后才是别的办法。

阶段 2 的观察：消息表（`domain/i18n/zh.ts`）整张打进每个用到 `t()` 的包。阶段 2 加了设置页的文案，表从约 4.8 kB 涨到约 9 kB，SW 与内容脚本各多出约 4 kB，而它们实际只用到两三条。仍在预算内（SW 已到预算的 85%）；阶段 6 加英文表之前，先按上下文拆分消息表（内容脚本与 SW 只带自己用到的条目），否则这两处各要再涨约 9 kB。

阶段 3 的观察：面板的文案让消息表涨到约 12.1 kB，SW 到了预算的 93%，而 SW 实际只用到四五条（受限页面提示、右键菜单标题、内置 Prompt 的名称）。阶段 4 还要加错误分类的文案和 SW 代码，所以拆分消息表提前到阶段 4 开头做，预计 SW 与内容脚本各省约 11 kB；仍然不够时，再按上面说的评估 `zod/mini`。

阶段 4 的结果：消息表按上下文拆分后，SW 与内容脚本各小约 11.8 kB，SW 回到预算的 86%，暂不需要 `zod/mini`；`check:bundle` 另查这两个入口里有没有扩展页面的消息。

阶段 5 的结果：设置页的测试连接用到模型客户端，eventsource-parser、客户端与错误分类从面板入口移进扩展页面的共享 chunk（面板入口 −10.7 kB，共享 chunk +21.3 kB，其余是设置页与面板的新功能），共享 chunk 到了预算的 79%；内容脚本 +5 kB（提取降级与引用定位）；SW +2.8 kB（选区菜单、`page.locate`、`config.import` 的 schema）。预算不变。

阶段 6 的结果：英文消息表让共享 chunk +20.3 kB（扩展页面带两种语言的全部文案），SW +2.8 kB（自己那几条的英文、读设置换语言、改菜单标题），内容脚本 +0.35 kB；整包 +27.0 kB，到预算的 75%。每个入口仍有余量，预算不变。**终审**：逐项看过，没有可以去掉的大块——SW 里 zod 仍占大头，`zod/mini` 的评估条件（逼近预算）没有触发；共享 chunk 里 react-dom 与 zod 是必需的，两种语言的文案约 24 kB，按语言拆包要么让切换语言变成异步加载（扩展页面可以，但换来的只是约 12 kB），要么在 SW 里不可行，不值得；内容脚本里 Readability 是主体。

v4.22 的观察（2026-12-15，独立审阅后实测）：`background.js` 到了预算的 99%，只剩 1.6 kB。按 source map 归因，zod 占 91.0 kB（62%），内置 Prompt（`domain/prompt/default-prompt.ts`，中英文全文）9.9 kB，`@wxt-dev/storage` 7.4 kB，其余约 38 kB。同样的 schema 用法单独打包，zod 经典版 97.5 kB、`zod/mini` 31.6 kB，所以阶段 0 定下的第一步（contract 改用 `zod/mini`）现在该做了，排在 v0.2.4（#76）；在它之前往 SW 加的代码都要先算清楚体积。

v4.24 的结果（2026-12-27，#76）：contract 改用 `zod/mini`，`background.js` 148.42 → 88.46 kB（zod 91.0 → 32.1 kB），扩展页面的共享 chunk 394.58 → 334.88 kB，整包 767.82 → 648.16 kB。规则没有变：新旧两套 schema 用生成的 16.2 万个值逐个比对，接受与否、解析结果、出错的字段都相同。`zod/mini` 自己的报错只有一句「Invalid input」，带上它的英文文案每个上下文要多 3 kB，所以由 `contract/issues.ts` 自己写。经典版还会在每个扩展页面启动时试一次 `new Function`，被 CSP 拦下并留下违规记录，现在没有了。**两项预算随之收紧**（SW 150 → 110 kB，共享 chunk 450 → 390 kB）：不收紧的话，经典版 zod 混回来（各约 +60 kB）检查也不会报。ESLint 另外只放行 `zod/mini`，拦下 `zod` 的其它入口。

超预算时的处理顺序：先看是不是引入了大的静态数据（词表、图标集、全量语言包）；其次看是不是把只有某个入口需要的依赖打进了别的入口；**最后**才考虑换实现。注意 SW 不能使用动态 `import()`，「改成懒加载」这条路对 SW 不存在。

## 10. 风险登记表

| #   | 风险                                                                              | 影响                                     | 缓解                                                                           | 状态     |
| --- | --------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ | -------- |
| 1   | TypeScript 7 与类型感知 lint 目前只能二选一                                       | 想升 TS 7，就得放弃最有价值的一类规则    | 停在 TS 6.x；上游放宽 `typescript-eslint` 的 peer 范围后重评                   | 已接受   |
| 2   | ESLint 10 暂不可用（`jsx-a11y` 未声明支持）                                       | 停在 9.x，会收到 maintenance 警告        | 记录在 `AGENTS.md`；等上游                                                     | 已接受   |
| 3   | 部分页面无法嵌入扩展 iframe（COEP、严格 CSP），或从嵌入式 iframe 请求本地地址受限 | 这些页面上面板不可用，或本地模型不可用   | Chromium 141 已验证：严格 CSP 不影响；COEP 页面靠 `credentialless` 解决；本地网络访问不拦有主机权限的面板。仍保留 D4 的推翻条件 | 待复核（当前稳定版、Edge） |
| 4   | OpenAI 兼容服务的实现差异（usage、推理字段、错误格式、`stream_options`）          | 用量缺失、推理内容混进正文、错误不可读   | 附录 D 矩阵 + 语料 + 假服务；`stream_options` 自动降级                         | 阶段 4：语料覆盖附录 D 每一行，真实服务待验证 |
| 5   | 自写客户端低估了边界情况                                                          | 部分服务流式异常                         | 语料驱动；D2 的推翻条件                                                        | 待观察   |
| 6   | 页面移除或隐藏面板宿主                                                            | 面板消失                                 | MutationObserver 重挂；关键样式内联并加 `!important`；剩下的情形记为已知限制   | 部分无解 |
| 7   | 触发路径（图标、右键菜单、快捷键）无法自动化测试                                  | 这部分的回归只能靠人发现                 | 附录 H 手工冒烟清单，相关阶段与每次发版各跑一次                                | 已接受   |
| 8   | 快照配额被占满                                                                    | 新对话保存失败                           | 全局预算 6 MB + 跨标签页 LRU + 单页上限 512 kB；被驱逐的对话留下记号；保存失败在面板里可见（阶段 3 落地，有单测） | 已缓解   |
| 9   | 本地服务拒绝扩展来源，或静默截断超长输入（例如 Ollama）                           | 本地模型不可用，或总结不完整             | 错误提示给出 `OLLAMA_ORIGINS` 的设置方法；设置页提示如实填写上下文窗口         | 已记录   |
| 10  | 范围蔓延（再加 provider、侧边栏、工具调用、全站权限）                             | 硬约束被一点点侵蚀                       | §1.2 非目标与 §11 已决事项；任何扩展都先改本文                                 | 待观察   |

## 11. 已决事项与开放问题

**已决事项（2026-10-13）**

| 事项                 | 决定                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------- |
| 界面形态（D4）       | 页面内的扩展 iframe 浮动面板（v3 误记为侧边栏，v4 已更正）                               |
| 工具栏图标           | 点击后直接在页面里打开面板并开始总结，不要 popup                                         |
| 换页后的访问权（D3） | 靠图标、右键菜单或快捷键再触发；不做全站权限开关，也不做按站点授权                       |
| 请求客户端（D2）     | 自写（你没有偏好，按建议）                                                               |
| 阶段 0               | 原型代码未保留，在本仓库重做                                                             |
| 仓库与许可证         | 公开仓库，MIT                                                                            |
| 分发                 | GitHub Release、Chrome 应用商店与 Edge 加载项商店（2026-10-16 加 Chrome 应用商店，原为只发 Release；2026-11-17 加 Edge 加载项商店，因为大陆网络打不开 Chrome 应用商店） |
| 浏览器               | 只做 Chrome / Edge                                                                       |
| 界面语言             | 中文 + 英文，设置里可切换                                                                |

**开放问题**：暂无。新问题出现时追加在这里，并附我的建议。

## 12. 工作方式

**推进方式**：每次按「契约 → 平台 → 壳 → 测试 → 文档」的顺序做**一个纵切片**，每个切片都能独立跑通、通过闸门、独立提交。不做「先铺完所有文件再接线」的大提交。

**我每阶段交付什么**

1. 改动摘要（哪些文件、为什么）
2. **实跑证据**：命令与输出（`gate` / `build` / `e2e` 的执行结果），失败或跳过的项明确写出来
3. 已知限制与没做的事
4. 下一阶段的入口，以及需要你决定的问题
5. 测试包：CI 的闸门与发布包检查通过后，生产构建作为 artifact（`yipie-chrome-<提交>`，保留 14 天）放在那次运行的页面上（E2E 是另一个任务，整次运行是绿的才算全部通过），下载、解压后「加载已解压的扩展程序」（自阶段 4）

**我需要你提供的**

- **手工验证**：真实 API Key 的调用、附录 H 的冒烟清单，由你执行并反馈结果；我不会读取、保存或写入你的密钥
- **新的开放问题的决定**：出现时追加在 §11

**我不会做的**：不运行 `npm run dev`（常驻进程，需要时通知你手动跑）；不为了让闸门变绿而放宽规则、跳过测试或加类型抑制。

## 附录 A —— 目标目录结构（阶段 6 时预期）

```
src/
  contract/      唯一事实来源：schema + 类型 + 信封版本 + RPC 方法表（含允许的调用方）；按文件引用，不设汇总导出
    storage.ts · general-settings.ts · model-config.ts · prompt-config.ts · selection.ts
    mutations.ts · backups.ts · page-context.ts · panel-registry.ts · snapshot.ts · commands.ts
    rpc.ts · rpc-wire.ts（不依赖 zod，内容脚本能用）
  domain/        纯函数，零环境依赖，必须能在 node 里 100% 单测
    token-estimate.ts · patch.ts · budget.ts · page-key.ts · url.ts · list-mutations.ts
    origins.ts · credentials.ts · model-form.ts · prompt-form.ts
    prompt/{default-prompt,render,messages}.ts · llm/{request,stream,errors,usage}.ts
    i18n/**
  platform/      唯一允许调用浏览器 API 的层；括号内是允许运行的上下文
    storage/{types,tx,repo,list-repo,quarantine,wxt-store,access-level,index}.ts
                                                             （写：SW；读：SW 与扩展页面）
    storage/watch.ts                                         （扩展页面与 SW：变化的信号，值仍经 RPC 读）
    rpc/{messaging,server,errors,caller-policy}.ts           （SW）
    rpc/client.ts                                            （扩展页面）
    rpc/lite-client.ts                                       （内容脚本，不带 zod）
    settings/{general-settings,model-configs,prompt-configs,config-list,backups}-service.ts
                                                             （SW）
    permissions/origin-access.ts                             （申请与查询：设置页；回收：SW）
    triggers/{action,context-menu,commands}.ts               （SW）
    inject/{inject,registry,page-context}.ts                 （SW）
    snapshot/{store,tab-closed}.ts                           （SW）
    llm/client.ts                                            （面板、设置页）
    extract/{readability,listener,dom-heuristic,flatten}.ts  （内容脚本）
    panel-host/{host,orphan}.ts                              （内容脚本）
    locate/{scroll-to-text,scroll-into-view}.ts              （内容脚本）
    runtime/settings-page.ts                                 （扩展页面）
    logger/index.ts                                          （各上下文）
  features/      与界面绑定的逻辑（React 组件、状态、渲染管线），只在扩展页面里运行
    panel/** · markdown/** · settings/** · theme/** · i18n/locale.ts
  entrypoints/   薄壳，只做装配
    background/index.ts · injected.ts（内容脚本）· panel/** · options/**
tests/           Vitest（node 为主，组件测试逐文件 opt-in jsdom）；fixtures/sse/** 为兼容语料
e2e/             Playwright（真实 Chromium + 构建产物）；fake-llm/ 为本地假服务
scripts/         check-manifest.ts · check-bundle-budget.ts · verify-release.ts · lib/（判定逻辑，有单测）
docs/            development-plan.md（本文）
public/          _locales/{zh_CN,en}/messages.json（浏览器自己显示的名称等，阶段 6）
```

分层方向由 ESLint 强制：`contract → domain → platform → features → entrypoints`。运行上下文边界同样由 ESLint 强制（§2.2）。

## 附录 B —— 命名与提交规范

- **文件 / 目录**：kebab-case；一个文件一个明确职责；契约文件与存储 key 一一对应
- **导出**：类型与运行时值同名导出（`export const X = z.object(...)` + `export type X = z.infer<typeof X>`）
- **RPC 方法**：`<领域>.<动作>`（例如 `models.add`、`panel.attach`）；在 `contract/rpc.ts` 登记时同时声明允许的调用方
- **storage key**：一律带 `local:` / `session:` 前缀，常量定义在 `contract/**`，业务代码不写裸字面量
- **提交信息**：`type(scope): 说明`，type ∈ `feat / fix / refactor / test / docs / chore / perf / ci`；正文说「为什么」，中文可
- **分支**：`main` 为主；开发用 `feat/<主题>`；发布打 tag `v<version>`
- **测试文件**：`tests/<层>/<被测文件>.test.ts`，与源码路径同构，改了实现该改哪个测试一眼可见

## 附录 C —— 权限与 manifest 清单

`scripts/check-manifest.ts` 以本表为准（清单写在 `scripts/lib/manifest-policy.ts`，与本表同一提交修改）：产物 manifest 里多出或缺少任何一项，CI 都会失败。顶层键按白名单核对：只允许本表的项与 WXT 固定写入的 `manifest_version`、`name`、`description`、`version`、`background`、`options_ui`，其余任何顶层键（如 `chrome_url_overrides`、`omnibox`、`devtools_page`）都会失败。

| 项                                                                    | 用途                                                              | 去掉会怎样                         | 引入阶段 |
| --------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------- | -------- |
| `permissions: storage`                                                | 设置、模型、Prompt、快照                                          | 什么都存不了                       | 0        |
| `permissions: activeTab`                                              | 用户触发时，临时获得当前标签页的访问权                            | 只能改用全站权限注入               | 1        |
| `permissions: scripting`                                              | 用 `executeScript` 按需注入；用 `insertCSS` 注入高亮样式          | 面板无法注入                       | 1        |
| `permissions: contextMenus`                                           | 右键菜单「用一瞥总结此页」（阶段 3）；「总结选中内容」在阶段 5 加入；菜单项在安装或更新时创建 | 只能通过图标或快捷键触发           | 3        |
| `optional_host_permissions: https://*/*, http://*/*`                  | 按 origin 运行时申请模型服务的访问权，只申请用户配置过的 origin    | 只有本身允许浏览器跨域的服务可用   | 1        |
| `web_accessible_resources: panel.html`（`use_dynamic_url: true`）     | 在页面里嵌入面板 iframe                                           | 面板无法出现在页面中               | 1        |
| `action`（不设 `default_popup`）                                      | 点图标触发 `action.onClicked`，在页面里打开面板                   | 少了主要的触发方式                 | 1        |
| `commands`（manifest 键，不是权限）                                   | 快捷键触发，同时会授予 activeTab；默认 `Alt+Shift+Y`，可在 `chrome://extensions/shortcuts` 改 | 少一种触发方式                     | 1        |
| `content_security_policy.extension_pages`                             | 纵深防御（§8）                                                    | 渲染管线出漏洞时没有第二道防线     | 1        |
| `icons`（manifest 键，不是权限）：16 / 32 / 48 / 128 px，WXT 从 `public/icon/<尺寸>.png` 生成 | 工具栏、扩展管理页与商店里的图标；Chrome 应用商店要求包里有 128 px 的那张。`check:manifest` 核对每张都在构建里、像素与声明的尺寸一致 | 工具栏显示灰色字母；商店拒收     | 6        |
| `default_locale: en`（manifest 键，不是权限；v4.17 前是 `zh_CN`）与 `_locales/{zh_CN,en}` | 名称、描述、图标标题与快捷键说明跟随浏览器语言，没有对应语言时用英文；设置里的界面语言管不到浏览器自己显示的这几处。`check:manifest` 核对每个 `__MSG_*__` 在各语言里都有 | 浏览器里只能显示一种语言的名称     | 6        |
| `minimum_chrome_version: 140`（manifest 键，不是权限；v4.23 前是 110） | `storage.local` 的 `setAccessLevel` 从 140 才有（文档写的 102 只对 `storage.session` 成立），凭据隔离的闸门靠它，没有它一律不运行（§2.2）；面板 iframe 的 `credentialless`（110）、按 `sender.documentId` 认面板（106）、Navigation API（102）都更早。声明之后，更旧的 Chrome / Edge 直接拒绝安装 | 旧浏览器上能装，但面板打不开、设置读不出，用户不知道原因 | 6（v0.1.4） |

**明确不要的**：

- `host_permissions`；
- 静态 `content_scripts`；
- `tabs`（不需要读取任意标签页的 URL）；
- `sidePanel`（D4 选的是页面内面板）；
- `declarativeNetRequest*`（有 host 权限时，扩展页面的请求本来就不受 CORS 限制）；
- `externally_connectable`；
- `unlimitedStorage`。

**阶段 6 终审**（2026-10-15）：上表每一行都能回答「去掉它会怎样」，没有可以去掉的项。逐条复核：`storage` 存一切数据；`activeTab` 是唯一的页面访问来源（没有 `host_permissions`）；`scripting` 用于按需注入与高亮样式，`tabs` 不需要（标签页 URL 由 activeTab 授予后从 `sender.tab` 读）；`contextMenus` 两个菜单项；`optional_host_permissions` 只按用户配置的 origin 申请、无用即回收（§4.3）；`panel.html` 是唯一的 web 可访问资源并用动态 URL；`commands` 一条；CSP 不变；`default_locale` 与 `_locales` 只是文字；`icons`（v4.8 加入）只是图片。「明确不要的」一项都没有出现，`check:manifest` 与 `verify:release` 都在 CI 里看守。

E2E 构建（`--mode e2e`）额外带 `host_permissions: http://127.0.0.1/*, http://localhost/*`，只给测试用；生产构建里出现它，check-manifest 就会失败（§6）。

## 附录 D —— OpenAI 兼容服务的已知差异

| 差异                                   | 常见情形                                                                         | 处理                                                                                                 |
| -------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 流式响应默认不带 `usage`               | 遵循 OpenAI 规范的服务                                                           | 默认发送 `stream_options: { include_usage: true }`                                                   |
| 不认识 `stream_options`，直接返回 400  | 部分老网关 / 代理                                                                | 识别后关闭该配置的这一项，重试一次并记住（阶段 4）                                                    |
| 推理内容的字段不统一                   | `delta.reasoning_content`、`delta.reasoning`，或以 `<think>…</think>` 混在正文里 | 统一归一为推理流；折叠显示，不进快照、不进复制                                                        |
| SSE 注释行 / 心跳                      | 部分服务在排队或处理时发送注释行                                                 | 解析器忽略内容，但算作「有数据」，用来重置空闲看门狗                                                  |
| 200 流中途发来错误事件                 | 部分聚合服务                                                                     | 视为错误，保留已经收到的内容                                                                          |
| 错误体格式不统一                       | `{"error":{message,type,code}}`、纯文本、网关的 HTML 页                          | 尽力解析；截断后展示原文摘要                                                                          |
| 超长上下文                             | 400 + `context_length_exceeded` 或类似文案；本地服务可能静默截断                 | 归为「超长」；对本地服务，在设置页提示如实填写上下文窗口                                              |
| 拒绝 `chrome-extension://` 来源        | Ollama 默认返回 403                                                              | 错误提示给出 `OLLAMA_ORIGINS=chrome-extension://*`                                                   |
| 首字节很慢                             | 本地模型冷加载、长 Prompt 预填充、推理模型                                       | 首字节超时与流中空闲超时分开设置，前者默认更宽；首字节超时管到正文的第一个字节，不只是响应头（阶段 4） |
| `max_tokens` / `temperature` 的兼容性  | OpenAI 推理模型要求 `max_completion_tokens`，且不接受自定义温度                  | 默认都不发送；需要时由用户写进 extraBody                                                              |
| base URL 写法不一                      | 漏写 `/v1`、多贴了 `/chat/completions`                                           | 去掉末尾的 `/chat/completions` 与斜杠；不自动补 `/v1`（不是所有服务都用它），测试连接失败时给出提示   |
| 流结束时没有 `[DONE]`                  | 连接被代理提前切断；也有少数服务在最后一帧后直接关连接                           | 有 `finish_reason` 就算完整（`length` 标出「到了长度上限」）；两样都没有时标出「可能不完整」并按已停止存进快照。有意的取舍：宁可在后一种服务上多一条提示，也不把被切断的回答当成完整的（#28） |

每一行的语料（OpenAI、DeepSeek、OpenRouter、Ollama、vLLM 与网关的原样输出）在 `tests/fixtures/sse`，由 `tests/platform/llm/corpus.test.ts` 整块、7 字节分块、CRLF 三种方式送进客户端（§4.5）。

阶段 4 的手工验证结果（服务、日期、结论）追加在本表之后。

## 附录 E —— 阶段 0 的实测数据

**本仓库（2026-10-13，阶段 0 完成时）**

| 检查                          | 命令                     | 结果                                                                                                   |
| ----------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------ |
| 类型检查 + 单测 + lint + 格式 | `npm run gate`           | 通过（`Test Files 13 passed` / `Tests 89 passed`，单测 1.38 s）                                        |
| 构建                          | `npm run build`          | 通过，`Σ Total size: 407.85 kB`；`background.js` 100.88 kB，`chunks/options` 304.32 kB                 |
| 产物权限面                    | `npm run check:manifest` | 通过：`permissions: ["storage"]`，没有 host 权限、内容脚本和 web 可访问资源                             |
| 体积预算                      | `npm run check:bundle`   | 通过；基线写在 `.output/bundle-report.json`，按包的归因见 §9                                           |
| E2E（真实 Chromium 加载扩展） | `npm run test:e2e`       | 3 条通过（CI 上共 2.9 s）。环境搭建见 `AGENTS.md`「开发环境备注」                                      |
| CI                            | quality 工作流           | 第一次运行就全绿，用时约 1 分钟：[run 38466798577](https://github.com/lonemoonspace/YiPie/actions/runs/38466798577) |
| E2E 稳定性                    | 单条重复跑 `--repeat-each` | 第 3 次 CI 运行暴露了一个竞态：Playwright 报告 SW 时，浏览器可能还没把扩展 API 装进去（`chrome` 里只有 `csi`、`loadTimes`）。本地重复 40 次复现 3 次；fixture 改为等到 `chrome.storage.local` 可用后，重复 80 次全部通过 |
| 检查真的会拦                  | 故意违规后再撤回         | 反向分层、绕过写入口、SW 引用 React 或 features、`eslint-disable`、`any` 都被 lint 拦下；多加 `tabs` 与 `host_permissions` 时 check:manifest 失败；塞进 1 MB 文件时 check:bundle 失败（整包 1407.41 kB）；撤回后全部通过 |

**原型环境（参考，代码没有保留）**

| 检查                          | 命令                                  | 结果（2026-10-13）                                        |
| ----------------------------- | ------------------------------------- | --------------------------------------------------------- |
| 类型检查 + 单测 + lint + 格式 | `npm run gate`                        | 通过（`Test Files 4 passed` / `Tests 20 passed`）         |
| 构建                          | `npm run build`                       | 通过，`Σ Total size: 377.60 kB`，`background.js 77.90 kB` |
| 产物权限面                    | 读 `.output/chrome-mv3/manifest.json` | `permissions: ["storage"]`，无 `host_permissions`         |
| E2E（真实 Chromium 加载扩展） | `npm run test:e2e`                    | 通过                                                      |

原型环境里测试抓到的两个真缺陷，在本仓库都有回归测试：设置的 patch 会静默重置其它字段；emoji 断言区分不了「按码点」和「按 UTF-16 单元」迭代。

## 附录 F —— 本文档变更记录

| 日期       | 变更 |
| ---------- | ---- |
| 2026-10-13 | v1 初版：阶段 0 小结与证据、阶段 1–6 计划、DoD / 测试策略 / 迁移 / 安全 / 预算 / 风险 / 开放问题 |
| 2026-10-13 | v2，主要改动：<br>· 只支持 OpenAI 兼容接口（D1）；不用 AI SDK，自写客户端（D2）<br>· 面板改为扩展 iframe，模型请求在面板文档内发起，删掉 v1 的「流式通道」阶段（D4）<br>· 阶段改为纵切片，阶段 1 就交付可用版本；体积预算按入口重定，并提前到阶段 1 进 CI<br>· RPC 增加调用方策略；`storage.local` 限制为只有扩展页面可读<br>· 迁移改为逐 key 读时升级 + 隔离备份，去掉全局 `MIGRATION_VERSION`<br>· E2E 改用本地假服务，生产代码里不再放 mock provider<br>· 按全新项目重写，去掉与旧项目的对比和配置迁移<br>· 新增附录 C（权限清单）、D（兼容差异）、G（开发环境） |
| 2026-10-13 | v3：把界面改为浏览器侧边栏。这是误记——D4 的选择是 B（页面内扩展 iframe），见下一行 |
| 2026-10-13 | v4，更正 v3 并落实 §11 的已决事项：<br>· D4 恢复为页面内扩展 iframe 面板；浏览器侧边栏列为被否决方案，并作为「页面无法嵌入 iframe」时的退路<br>· 去掉 popup：点图标直接在页面里打开面板并开始总结；受限页面在图标上提示<br>· 换页后靠图标、右键菜单或快捷键再触发，不做全站权限与按站点授权（D3）<br>· D2 补充原型实测（110 行、5.4 kB）<br>· 阶段 0 改为在本仓库重做，原型环境的数据移到附录 E 作参考；manifest 与体积检查提前到阶段 0<br>· 开放问题全部关闭，改为「已决事项」；只发 GitHub Release，只做 Chrome / Edge，界面中英文可切换<br>· 新增附录 H（触发路径手工冒烟清单） |
| 2026-10-13 | v4.1，阶段 0 完成：<br>· §3、§4.1 标记完成，补上阶段小结；附录 E 换成本仓库的实测数据，原型数据保留作参考<br>· 交付物按实际调整：隔离备份（`quarantine.ts`）从阶段 2 提前到阶段 0；不设 `contract/index.ts` 汇总导出；检查脚本改用 TypeScript（`scripts/*.ts`）<br>· §2.2：SW 的运行上下文边界在阶段 0 落地（ESLint），内容脚本的规则随阶段 1 加入<br>· §4.2：新增 `contract/rpc-wire.ts`，让内容脚本拿通道名时不带上 zod<br>· §4.3：隔离备份的查看、导出、删除归入阶段 2 的验收<br>· §7：隔离键改为每个 key 一个列表 `<区域>:quarantine:<key>`；写明「加字段不升版本」和 patch 的写法<br>· §9：换成构建产物按 source map 归因的实测值。zod 与 React 都比估计大，预算不变；记下 `zod/mini` 作为 SW 逼近预算时第一个评估的办法<br>· 附录 B 增加提交类型 `ci`；附录 G 已迁入 `AGENTS.md`<br>· 凭据隔离改为 fail closed（PR 审阅意见）：§2.2、§4.1 小结、§8 写明浏览器确认之前不运行 RPC handler、确认失败就拒绝；§4.2 的注入与验收加上「先等隔离闸门」 |
| 2026-10-14 | v4.2，阶段 1 实现完成（待手工验证）：<br>· **技术验证**（Playwright 自带的 Chromium 141，用一次性的手写扩展做实验）：<br>　1）严格 CSP（含 `frame-src 'none'`）的页面能嵌入 `use_dynamic_url` 的 `panel.html`；带 `Cross-Origin-Embedder-Policy: require-corp` 或 `credentialless` 的页面不能，在 manifest 声明 `cross_origin_embedder_policy` 也不行，给 iframe 加 `credentialless` 后可以，且 `chrome.storage`、消息、主机权限的跨域豁免都照常（连 COOP + COEP 完全跨源隔离的页面也行）；面板消息的 `sender.url` 是扩展的固定 id，`documentId` 可用；页面用固定 URL 嵌入面板只得到错误页<br>　2）把 https 测试页设为公网地址（`--ip-address-space-overrides`）：面板对 `http://localhost` 的流式请求成功，带不带 CORS 头都行；同一页面自己的脚本请求 localhost 被「本地网络访问」拦下，关掉该功能后才通过，说明限制开着、只是不管有主机权限的扩展面板<br>　3）按 tab 设置的角标与标题在跨文档导航、刷新时由 Chrome 清除，因此不监听 `tabs.onUpdated`（否则每次页面加载都会唤醒 SW）<br>　4）含端口的匹配模式（`http://localhost:11434/*`）能被 `permissions.contains` 接受，也能匹配更宽的授权<br>　5）就绪与体积见 §9<br>· **与交付物表的出入**：内容脚本入口叫 `injected.ts`（WXT 会把 `content.ts` 写进 manifest）；面板经 `models.list` 读模型配置，不直接读 `storage.local`；nonce 在 `content.hello` 时签发，页面删掉宿主后能换新的；错误分类 v0 加了超时与流中错误；正文长度上限放在 `platform/extract`<br>· §2.1、§2.2、§6、§9（预算不变，「面板可交互」定为 300 ms）、§10 风险 3、附录 A、C、H 同步更新<br>· **PR #2 审阅意见**（3 项安全问题，已修复）：1）后台只为已接上的面板文档服务，此前 `models.list` 对任何 `panel.html` 文档都开放，只靠面板代码不在接上前调用；2）错误详情按配置里的全部凭据脱敏（Key、每个请求头的值、base URL 的查询参数），短 key 不再跳过；浏览器不会发送的请求头（`Cookie`、`Host`、`Proxy-*`、`Sec-*` 等）在保存时拒绝；3）日志里的 URL 只记 origin。§2.1、§2.2、§4.2、§8、§9 同步 |
| 2026-10-14 | v4.3，阶段 1 手工反馈、阶段 2 完成：<br>· **阶段 1**：你在自己的浏览器里装上试用，没有大问题，启动速度好；「真实 Key 总结一次」完成。Edge 与当前 Chrome 稳定版上的复核、附录 H 的逐项冒烟没有单独反馈，并入阶段 3 的手工轮次；阶段 1 标为完成<br>· **阶段 2 与交付物表的出入**：没有单独的 selection 服务，模型与 Prompt 共用 `config-list-service`，默认项同在 `local:selection`；内置 Prompt 不在安装时写入，而是列表还没写过时它就是列表的内容，第一次变更时一起写下（从阶段 1 升级的用户同样有它）；`mutations.ts` 只放更新、删除、移动、设为默认的入参<br>· **阶段 2 定下的细节**（§4.3）：id 重复的行也算认不出；默认项缺失时用首项，只在变更会让它变化时写下，只读时整次变更拒绝；移动是相对的一步；编辑只发送改过的字段；访问权在 SW 里、同一个队列槽内回收，认不出的行也算引用；模板占位符允许空格，`{{language}}` 阶段 5 前固定为简体中文，截断说明附在 `{{content}}` 末尾；备份预览不显示凭据，导出默认剔除；面板经新增的 `models.current` 只拿到菜单与正在用的那个模型的 Key（`models.list` 只给设置页），模型菜单经 `models.choose` 写默认项，是面板唯一的变更<br>· **PR #3 审阅意见**（3 项，已修复）：1）列表由更新版本写入时，`setDefault` 绕过只读、仍能写默认项；2）面板收到的模型配置复用了 `z.looseObject` 的 `ModelConfig`，存储行上的未知字段会进入面板，改为逐字段映射的 `PanelModelConfig`；3）快速连续切换模型的竞态：回调不认新旧，且两个选择可能乱序入队，改为一次只发一个、只认最新的<br>· §2.1、§2.2、§7、§8、§9（实测值；消息表整张进 SW 与内容脚本，阶段 6 前拆分）、附录 A、附录 H（一项可选的访问权回收检查）同步更新 |
| 2026-10-15 | v4.4，阶段 3 自动化部分完成（待手工冒烟）：<br>· **与交付物表的出入**（§4.4）：快照每段对话一个键，另有小索引记字节数、最近使用时间与「已驱逐」标记；页面键由后台从 `content.hello` 时浏览器报告的标签页 URL 算出，记在面板登记表里，`snapshot.get` / `snapshot.save` 不带标签页和页面参数；对话控制器从 hook 里独立出来（`features/panel/conversation.ts`），串行只认最新的发送抽成 `latest-only.ts`，保存也用它；新增 `settings.current`（面板只拿裁剪策略）；repo 加 `removeUnqueued`；右键菜单标题为「用一瞥总结此页」；提取上限从 6 万字放宽到 20 万字，由面板按预算裁剪<br>· **定下的细节**（§4.4）：回答预留为窗口的四分之一（1,024–8,192 tokens），没填窗口按 64,000 估算并写明；只裁正文，Prompt 与历史放不下时不发送；策略名表示截掉哪一部分，默认 `back`；「裁剪后重试」只给被拒的「不裁剪」请求，超长按 400 / 413 / 422 加措辞识别（429 不算）；回答完成或停止时已有内容才算数；换模型改为用新模型重做最近一轮；全局 6 MB、单页 512 kB，被驱逐的对话留下记号；关标签页删除快照与登记；视图跟随追问的回答<br>· **修了阶段 1 留下的问题**：面板 iframe 的 `allow="clipboard-write"` 默认只授予动态 URL 的 origin，而面板文档以扩展的固定 origin 提交，一直没生效；改为写明扩展的 origin<br>· **E2E 环境的已知问题**：Playwright 的视口模拟下，离视口底部约 100 px 以内对跨站 iframe 的鼠标点击会丢，普通跨站 iframe 同样如此；追问用键盘发送，点按钮的那条把视口调高，附录 H 加一项鼠标点击的手工确认<br>· **范围调整**：拆分消息表从阶段 6 提前到阶段 4 开头（SW 已到预算的 93%，见 §9），写进 §4.5<br>· **PR #4 审阅意见**（3 项，已修复）：1）面板离开后，在途保存与换模型的结果仍会派发到面板，换模型还会再发起一次请求；2）恢复还在等待时，用户新发起的总结会被恢复出的旧对话覆盖，重复打开同理；3）重新总结或重做后，旧对话的保存仍可能先于新状态落库，刷新会恢复已经清掉的内容。改为：等待中的步骤只属于发起它的那次操作；保存带本面板的序号立即发出，后台按面板文档与序号只留最新的；重新总结与重做立即保存新状态（§4.4 细节 7、8）<br>· **PR #4 补充审阅**（3 项，已修复）：1）保存时先删掉被驱逐的对话、再写新对话，新对话没写成就丢了别人的；2）替换已有对话时先改索引、再覆盖同一个键，中途失败或 SW 停下会用新的索引条目读出旧内容；3）单页应用换页后，面板仍属于原来的页面，追问读的是新正文，对话却存进原来那页。改为：每次保存写新键，写好后一次索引写入切换过去，并把旧键与被驱逐的键记为待删，再删除；新键在写入前就记进索引；面板在页面键变化时关闭（§4.4 细节 9、12）。修第 3 项时发现 `sender.url` 不随 `pushState` 变化，「关掉面板再触发一次就按新页面处理」并不成立，页面键改由 `sender.tab.url` 算出<br>· **PR #4 第三次审阅**（1 项，已修复）：调度器核对面板已接上之后、保存进入写队列之前，新面板可能已经接上；来自另一个面板文档的保存一律接受，旧面板的保存就能盖掉新面板的快照（关掉的标签页同理）。改为保存在写队列里轮到时再核对一次发送方仍是接上的面板（§4.4 细节 7）<br>· §2.1、§3、§6、§7、§8、§9、§10 风险 8、附录 A、C、H 同步更新 |
| 2026-10-15 | v4.5，阶段 4 自动化部分完成（待真实服务验证与手工冒烟）：<br>· **与交付物表的出入**（§4.5）：错误类别多了「模型或接口不存在」（404）；消息表按上下文拆成 `domain/i18n/zh/{background,content,pages}.ts`，每张表有只认自己键名的 `t`，ESLint 与 `check:bundle` 防止整张表进入 SW 与内容脚本；新增 RPC `models.disableStreamUsage`（面板的第二个例外，只能关掉）；语料在 `tests/fixtures/sse`；E2E 的浏览器配置改成开发者模式（`runtime.reload()` 需要）<br>· **定下的细节**（§4.5）：错误分 12 类，各给下一步，状态码与原话另起一行，本地 403 提示 `OLLAMA_ORIGINS`；自动重试只在没收到内容时、只一次，`Retry-After` 超过 10 秒交给用户，没给就等 2 秒；`stream_options` 被 400 / 422 拒绝时去掉重发，服务接受后记进配置；推理内容三种形态归一，`<think>` 只认回答开头的，折叠显示，不进快照、复制与追问，估算用量时算作输出；日志不记请求详情；`.pdf` 路径不注入；扩展更新后新宿主移除旧宿主（每分钟至多 10 次），旧实例在页面重新可见、获得焦点或被点到时自己退出<br>· **语料发现的问题**：首字节超时原来只管到响应头，很多服务立刻回响应头、第一个 token 要等很久，会被 60 秒的空闲超时打断；改为管到正文的第一个字节<br>· **E2E 发现的情况**：Playwright 默认带 `--disable-extensions`，全新配置也不在开发者模式，`runtime.reload()` 之后扩展直接消失；重新注入的内容脚本在新的隔离世界里，旧宿主还在页面里，会被新宿主叠住<br>· **体积**：`background.js` 140.27 → 128.71 kB，`injected.js` 53.16 → 41.39 kB（之后加了接管，42.07 kB），整包 614.26 kB；D2 的推翻条件按实测没有触发（客户端代码 622 行，含注释 898 行）<br>· **测试包**：不再只靠会话里发送的文件（你一度下载不到最新的），CI 在全部检查通过后把生产构建作为 artifact 上传（保留 14 天），写进 §12<br>· §1.3 D2、§3、§4.4 阶段小结、§9、§10 风险 4、§12、附录 D、H 同步更新 |
| 2026-10-15 | v4.6，阶段 5 自动化部分完成（待手工冒烟）：<br>· **与交付物表的出入**（§4.6）：引用不用占位符替换，而是 Markdown 渲染器的行内扩展，只在文本上下文里识别；新增 RPC `page.locate`（面板）与 `config.import`（设置页）；定位代码 `platform/locate` 属内容脚本，受同样的 ESLint 规则；触发信息经 `executeScript` 的 `func` 写进隔离世界；通用设置新增面板字号与回答语言<br>· **定下的细节**（§4.6）：Readability 不足 200 字就改用启发式结果，仍不足再展开 shadow root 与同源 iframe（3 层、10 万节点）；选区对话不保存、不恢复，`{{selection}}` 是触发时的选区；引用照抄原文、最多 500 字，查找对空白、全半角、大小写不敏感，可跨元素、可用省略号；测试连接先读 `/models`，404 / 405 / 501 才提供真实请求；导入只追加、分配新 id，一条都认不出时整体拒绝；回答语言可跟随网页<br>· **E2E 发现的问题**：设置页列表加上「存储变了就重读」之后，正在编辑的表单会拿新读到的数据算改动，把别的标签页刚改的 Key 改回去（已有的 E2E 抓到）；改为编辑器保留打开时的那一版。再次触发换掉已开的面板时，Playwright 可能还列着旧的 iframe，测试先等它分离<br>· **体积**：测试连接让模型客户端进了扩展页面的共享 chunk（面板入口 75.59 → 64.87 kB，共享 chunk 335.58 → 356.84 kB），`background.js` 131.47 kB、`injected.js` 47.10 kB，整包 644.19 kB，预算不变；单测时长接近 10 秒的预算，记下 `isolate: false` 作为第一个办法<br>· §3、§4.6、§9、附录 H 同步更新 |
| 2026-10-15 | v4.7，阶段 6 自动化部分完成（待发布前冒烟；Release 待你决定）：<br>· **与交付物表的出入**（§4.7）：界面语言的设置值多了 `auto`（跟随浏览器，默认），由后台解析，其它上下文只拿解析后的 `locale`；内置 Prompt 也有英文版；manifest 的名称等走 `_locales`（附录 C 新增 `default_locale`）；无障碍除 jsx-a11y、对比度与键盘走查外，另用 axe-core 扫描真实渲染出的页面（新增开发依赖 `@axe-core/playwright`）；`verify-release` 另核对 zip 与构建目录逐个相同，并进了 CI；发版步骤第 3 步补上 `build:e2e`（E2E 跑的是 E2E 构建）<br>· **查出并修掉的问题**：浅色强调色在卡片底色上只有 4.40:1；输入框边框约 1.3:1（WCAG 1.4.11 要求 3:1）<br>· **E2E 环境**：Playwright 的 `locale` 只管页面，SW 的 `getUILanguage()` 在 Linux 上读 `LANGUAGE`，fixture 两样都设，默认中文浏览器<br>· **闸门验证**：本地与 CI 各用故意违规的改动验证 `check:manifest` 与 `check:bundle` 会拦（CI 的那次在 PR #7 里，随后撤销）<br>· §3、§4.7、§6、§9、附录 A、C、H 同步更新 |
| 2026-10-16 | v4.8，上架 Chrome 应用商店：<br>· §1、§1.2、§4.7、§11：分发改为 GitHub Release 与 Chrome 应用商店，用同一个 zip；商店由你提交，发版固定步骤加第 9 步。非目标里的「应用商店上架」改为「Edge 加载项商店」<br>· 附录 C 新增 `icons`（商店要求包里有 128 px 图标）；`check:manifest` 核对图标文件存在且尺寸正确<br>· 隐私政策 `PRIVACY.md`（中英），作为商店的隐私权政策链接 |
| 2026-10-16 | v4.9，两项用户要求的改进：<br>· §4.2 决定 3：「触发即总结」成为默认值，通用设置新增 `autoSummarize`（默认开，加字段不升版本）；关掉后整页面板停在新阶段 `ready`，等用户点「总结此页」。`settings.current` 多给面板这一个字段<br>· §4.6 细节 6：模型表单新增「获取模型列表」，复用测试连接的 `listModels`，只校验连接相关的字段（`parseConnectionFields`）；不新增权限，主机访问权照旧在点击里申请 |
| 2026-10-16 | v4.10，界面与总结可读性（用户要求，先看示意图再定）：<br>· **内置 Prompt 变成三个预设**：「网页总结」（默认）、「速读」、「深度笔记」，中英文各一套；都以一句 `> ` 开头的结论起头，格式写死（不写标题、要点写成「**关键词**：说明」、按重要性排序），追问的回答也先给一句话。列表还没写过时它们就是列表的内容；已经改过列表的用户不受影响，设置页新增 Prompt 时可以「从预设开始」<br>· **§4.3 决定 7、细节 9**：面板新增 Prompt 菜单，经新 RPC `prompts.choose`（只给已接上的面板）写默认项，换了就清空对话重新总结；是面板的第三个配置变更例外（§8）<br>· **面板外观**：外壳的标题栏改为浮在面板工具栏两端（左边图标与名称，拖动用；右边关闭），面板只剩一行工具栏；开头的 `> ` 结论显示为卡片；列表间距与强调色符号；引用标记改为带箭头的小标签，悬停或聚焦时显示原文；「重新总结」「停止」改为图标按钮，「复制正文」与「打开设置」收进「⋯」；完成后不再显示「完成」（读屏照常读出）；请求中有进度点、首字前有占位行、流式输出末尾有光标；用量行调淡，复制改为图标；追问框占位改短，快捷键提示在聚焦时出现。新颜色 `--color-tint` 已加进对比度测试<br>· **设置页**：页头加图标与分区导航（仍是一页，导航只做跳转）；列表行的「编辑」在前，上下移是箭头，「设为默认」「删除」收进「⋯」；「添加」是虚线按钮；Prompt 行显示能区分它的那一行（预设开头相同）<br>· 外壳的图标以 SVG 节点画出，不新增 web 可访问资源，附录 C 不变 |
| 2026-10-20 | v4.11，按一份独立代码审阅核实后的修复：<br>· **附录 C**：新增 `minimum_chrome_version: 110`。此前没有声明，Chrome 102–109 能装上，但面板打不开或报错<br>· **§4.6 细节 4**：选区面板开着时整页触发，换成整页面板（原来没有反应）<br>· **§4.6 细节 10**：导入在一个队列任务里先确认两张表都能写再追加，被只读拒绝时两边都不动；Prompt 写入失败时撤回刚追加的模型，撤回也失败就明说（原来模型可能已写入，重试会重复）<br>· **引用定位**：只记每个文本节点在规范化文本里的起点，命中后才回溯到原文，回溯在找到目标字符时停下，并从同一节点上一次停下的位置接着走；每个不同字符只规范化一次。20 万字的页面从约 290 ms 降到约 30 ms，200 万字从约 1.8 s 降到约 0.24 s（Node 实测）<br>· **文档**：§9 的实测数字更新到本次构建；§10 的 RPC 检查项不再提内容脚本「打开设置页」（内容脚本只调用 `content.hello`）<br>· 仓库新增 `.gitattributes`（`eol=lf`），Windows 上 `npm run gate` 不再因换行符全部失败 |
| 2026-10-21 | v4.12，面板里切换同一服务的模型（用户要求，先看了四种排版再定）：<br>· **§4.3 细节 9**：模型配置新增 `menuModels`（加字段不升版本），设置页可逐行填写或从「获取模型列表」加入；面板模型菜单在有配置列了多个模型时按配置分组、显示模型名；`models.choose` 可带 `model`，后台在一个队列任务里核对它在菜单上、改配置的 `model` 并设默认项，仍属面板的第一个例外（§8）<br>· **排版**：比较了分段胶囊、三个独立下拉框、第二行、一个分组菜单；默认 420px 宽放不下三个完整的下拉框，选了分组菜单<br>· **PR #16 审阅意见**：设置页改了模型名、名单没跟着改时，面板切换一次就把旧名字写成菜单项；改为保存时把名单上的旧名字换成新名字。E2E 补上分组菜单的选中值与默认项断言；§9 数字更新到本次构建<br>· 导出文件带上 `menuModels`；旧版本导入时按已知字段读取，忽略它 |
| 2026-10-22 | v4.13，全项目审阅报告里核实属实的问题：<br>· **提取**：标题、网址、语言也按 `PageContext` 的上限截断；原来页面标题超过 2000 字符时整页提取失败<br>· **凭据**：`withoutCredentials` 去掉 Base URL 里的 `user:password@`，`requestSecrets` 把它和不带 `=` 的查询参数也当作凭据；导入时 Base URL 按设置页的规则整理（会丢掉 userinfo），导入预览把 Base URL 带查询参数也算作带凭据<br>· **§4.4 细节 7**：`models.choose` 与 `prompts.choose` 在队列任务里再核对一次面板仍是接上的那个（`registry.whileAttached`）<br>· **快照**：面板保存前把消息截到 20 万字符以内、且单条放得进一页快照的字节上限（截断的回答记为已停止），原来整次保存会被拒绝、此后每次都失败；读到损坏的对话会记日志<br>· **面板**：快照与引用定位提示放进常驻的 live region，保存或恢复失败用 assertive；`createLatestOnly` 的回调抛错不再卡住之后的切换；Markdown 渲染的引用编号不再是模块级状态<br>· **其他**：模型请求的权限探测同步抛错时不打破「不抛出」契约；`readLimited` 在中止后停读；设置页连续改两项时前一项的乐观值不再回弹；§9 数字更新到本次构建 |
| 2026-10-27 | v4.14，统一已发布的 Release 说明（用户要求）：<br>· **附录 I（新增）**：Release 说明的固定骨架 —— 标题 `## YiPie v<版本> · 一瞥 v<版本>`、发布日期、中英各一句摘要，然后英文 `### What's new` / `### Verification / 验证` / `### Install`，`---` 之后是中文 `### 本版本更新内容` / `### Verification / 验证` / `### 安装`；英文在前，两半逐条对应。写明硬性要求（相对链接改成仓库绝对链接、安装包名照附件写、不照抄最新版本的文案）与维护方式（`gh release edit --notes-file`）<br>· **§4.7 发版第 8 步**：补一句「按附录 I 的格式写」<br>· **v0.1.0–v0.1.5 的说明**已就地改写：原来 0.1.0 / 0.1.1 有摘要与验证、0.1.2–0.1.5 只有一列条目，各版本小节名与顺序不一；统一时修正了会失效的 `[PRIVACY.md](PRIVACY.md)` 相对链接、写错的附件名（实为 `yipie-<版本>-chrome.zip`）、缺失的商店安装方式，并按包内 manifest 如实标注最低浏览器版本（v0.1.0–v0.1.3 未声明）与 v0.1.0 尚无扩展图标 |
| 2026-11-17 | v4.15，上架 Edge 加载项商店（用户选定「做成有人用的开源项目」之后的第一步）：<br>· §1、§1.2、§4.7、§11：分发加上 Edge 加载项商店，仍是同一个 zip，由你提交；非目标里去掉「Edge 加载项商店」。原来的理由「Edge 用户可以从 Chrome 应用商店安装」对大陆用户不成立（网络打不开 Chrome 应用商店），Edge 也开始对其他商店的扩展提示「未经微软验证」<br>· 扩展名称加上一句说明（中文「一瞥 YiPie：AI 网页总结」，英文「YiPie: AI Web Page Summarizer」），简短说明改写，让两个商店的搜索更容易找到它；附录 C 不变<br>· 顶部的版本号补上：上一次（v4.14）只写进了附录 F |
| 2026-11-18 | v4.16，v0.2 的首次使用引导与引用核验（用户在「构思一瞥的下一步方向」选了「做成有人用的开源项目」）：新增 **§4.8**。欢迎页是设置页的 `#welcome` 视图，安装时打开；三条路（已有 Key / 免费试用 / 本地模型），免费名单只在扩展里；面板没有模型时给出同样的三条路并在设置好后自动重跑；回答写完后用读到的正文核对每条引用，恢复的对话按需再读正文。不新增权限，附录 C 不变；§9 预算不变（本次构建：`background.js` 144.65 kB，设置页入口 62.06 kB，整包 755.89 kB） |
| 2026-11-18 | v4.17，默认语言改为英文：manifest 的 `default_locale` 从 `zh_CN` 改为 `en`。原来德语、日语、法语等浏览器回落到默认语言，扩展名称与简短说明显示中文，而扩展里面的界面已经是英文；Edge 加载项商店面向所有市场，这些用户看英文更合适。简体中文与英文浏览器不变；繁体中文浏览器改为显示英文（`_locales` 没有 zh_TW）。附录 C 那一行与 `check:manifest` 同步，`e2e/language.spec.ts` 用德语浏览器核对 |
| 2026-11-18 | v4.18，Edge 加载项商店上架（https://microsoftedge.microsoft.com/addons/detail/eepponankaandlnacajlpdcpplclphmg ，首个版本 0.2.0）：附录 I 的安装段改为 Chrome、Edge 各给自己商店的链接，不再让 Edge 用户去 Chrome 应用商店安装；README（中英）同步 |
| 2026-12-02 | v4.19，v0.2.1 安全修复（v0.2.0 外部审阅的 S1–S5，issue #47–#51）：<br>· **#47** 回答语言「跟随网页」只取语言标签的语言、文字与地区，名称用 `fallback: 'none'`，网页写的子标签不再进 system 提示词（§4.6 细节 1）<br>· **#48、#49** 错误详情统一经 `redactError`：先解析、再脱敏、后截断，`listModels` 与流内错误不再先截断或在原始 JSON 上脱敏（§4.5 细节 6）<br>· **#50** 测试连接、获取模型、导入、欢迎页检测申请了但没保存的主机权限，在没有设置页开着时（关标签页、浏览器启动、扩展更新）全量对账交还；变更后的差集回收不变（§4.3 决定 5、细节 5）。PRIVACY.md 同步<br>· **#51** 本机地址判断只认四段数字的 127.x.x.x，`127.evil.com` 之类的域名照常提示明文传输（§4.5 细节 1）<br>· 不新增权限，附录 C 不变 |
| 2026-12-04 | v4.20，出处覆盖（用户要求，阶段 2 之前）：<br>· **§4.9（新增）**：内置 Prompt 的引用由「可以附」改为每条要点必附，格式行写进 `[[原文片段]]`，追问首句也附，结尾加自检；核验与定位对套了引号的引用去掉引号再找<br>· **测量**：`npm run eval:citations`（新 Vitest 配置 `vitest.eval.config.ts`，不进单测与 CI）、`domain/citation.ts` 的 `citationCoverage`、四篇虚构的样例页面、v0.2.1 旧 Prompt 的对照文件 |
| 2026-12-04 | v4.21，§4.9 作为 v0.2.2 发布（用户要求）：原定 v0.2.2（数据一致性与面板状态机、费用显示）的里程碑改名 v0.2.3，原 v0.2.3（面板外壳、复制、国际化等）改名 v0.2.4，v0.3.0 不变 |
| 2026-12-15 | v4.22，按 2026-12-15 的独立审阅同步文档（#75），并调整里程碑（用户同意）：<br>· **头部**：版本与状态改为现状（已发布到 v0.2.2，之后按里程碑推进）；§3 阶段 6 一行不再写「Release 待你决定」<br>· **§9**：各入口、单测、E2E 与面板就绪换成 3967d19 的实测；记下 `background.js` 到了预算的 99%、zod 占 91.0 kB，按阶段 0 的约定排 `zod/mini`（#76）<br>· **§4.5 细节 9**：SW 的消息表是 4 条，内置 Prompt 全文在 SW 里<br>· **§4.4 细节 12**：写清挂载期间换页的行为（整页面板跟到当前页，不会绑到旧页；选区面板比对触发页），实现不变<br>· **里程碑**：v0.2.3 面板与设置页状态（#56、#57、#73、#74、#75）；v0.2.4 腾出 SW 体积与费用显示（#76、#66、#77、#61、#78、#79、#80），费用显示从 v0.2.3 挪来、排在 `zod/mini` 之后；新增 v0.2.5 打磨（#58、#59、#60、#62、#81），原 v0.2.4 的这几项挪过去；v0.3.0 不变<br>· **发版**：`AGENTS.md`「发版」第 3 步加一句，把实测数字同步到 §9 |
| 2026-12-22 | v4.23，v0.2.3 加进 2026-12-21 深度审阅里的五个小修（用户同意）：<br>· **附录 C**：`minimum_chrome_version` 从 110 改为 140。在 Chrome 110、125、131、137、139、140、141 上逐个跑过：139 及更旧的版本没有 `storage.local.setAccessLevel`，凭据隔离的闸门按设计不放行，面板打不开、设置也读不出；140 起正常，E2E 在 140 上全部通过（#84）<br>· **§4.8**：新手引导推荐的模型名换成 2026-12-22 核对过的现行型号，并改为按系列名取最新一代（原来写死的型号在九家里有八家已停用、弃用或定了停用日期）；新增 `npm run check:models`，发版前对照公开目录 models.dev 核对一次（§4.7 第 3 步）（#85）<br>· **§4.6 细节 5**：引用匹配不再区分引号、破折号、间隔号的写法，也不看零宽字符（#86）；引用里允许方括号，模型删掉或带上脚注标记 `[1]` 都能对上（#87）；引用在比窗口高、或自带滚动条的元素里时，滚动到引用本身而不是元素的中间，横向也一样（#88） |
| 2026-12-27 | v4.24，v0.2.4 的第一步：contract 改用 `zod/mini`（#76）：<br>· **§9、§1.1**：`background.js` 148.42 → 88.46 kB，共享 chunk 394.58 → 334.88 kB，整包 767.82 → 648.16 kB；SW 的预算从 150 收紧到 110 kB，共享 chunk 从 450 收紧到 390 kB，理由见 §9。`check:bundle` 另列出每项预算还剩多少<br>· **§2.2**：ESLint 只放行 `zod/mini`，拦下 `zod` 的其它入口；schema 报错的文字由 `contract/issues.ts` 写，RPC 的回复与日志共用 |
| 2026-12-27 | v4.25，v0.2.4 的第二步：发布流程、依赖与 E2E 环境（#94、#61、#77、#80）：<br>· **发布**（§4.7 第 3–8 步、§8）：`release.yml` 拆成两个任务。装依赖、构建、检查的任务只有读权限；能写仓库的任务不装依赖，只拿打好的 zip 建 Release。只能从 main 触发。manifest、体积、发布包三项检查都挪到打包之后；zip 与构建目录改为逐字节比对（原来按 UTF-8 文字比，两张不同的 PNG 可能看不出差别），并检查包里的图标<br>· **CI**（§5、§12）：`quality.yml` 只在 PR 与 main 上跑，同一个提交不再跑两遍；E2E 单独一个任务，在声明的最低版本（140）与当前稳定版上各跑一遍，用 Chrome for Testing，不再用 Playwright 自带的 Chromium 141<br>· **依赖**（§8）：`npm audit` 从 20 条降到 5 条（同一条上游链，只在构建时读自己的 HTML），记录在 `docs/dependency-audit.md`；进发布包的依赖有告警 CI 就失败；actions 固定到提交；Dependabot 每周一提更新<br>· **E2E**：fixture 核对浏览器确实按要求的语言启动。Linux 上 `--lang` 不起作用（140、141、159 上实测），决定语言的是 `LANGUAGE` |
| 2026-12-27 | v4.26，v0.2.4 的第三步：对话（#90）：<br>· **§4.4 细节 5–7、10，§4.3 细节 9**：重试、换模型、换 Prompt、「重新总结」都等新回答完整了才代替旧的。原来一开始就清掉旧的，也立即存下，所以中途出错、点停止或关掉面板，旧回答就没有了。空的对话不再存在，`snapshot.save` 不再接受它<br>· 对话控制器拆成三个文件（§4.4 的 `conversation.ts` 只剩用户操作与菜单，已完成的轮次与保存在 `transcript.ts`，回答一轮在 `answer-turn.ts`） |
| 2026-12-31 | v4.31，「自动」Prompt（用户要求，进 v0.2.4）：<br>· **§4.3**：Prompt 列表后面固定跟着「自动」（`builtin-auto`）。它不存进列表、设置页不显示、不能改、不导出，可以被面板菜单设为默认；用户删光自己的 Prompt 后仍在，所以面板不会再停在「还没有 Prompt」。默认仍是「网页总结」<br>· **格式**：模型在同一次请求里先在第一行写「类型：X」（新闻、教程、论文、评测、观点、问答、通用，英文 `Kind: X`），再按该类的格式写；面板从回答第一行现读出类型（`domain/prompt/auto-kind.ts`），显示成标签，正文与复制都去掉这一行，流式时可能是类型行的第一行先不显示。存下来的对话不用多存东西<br>· **测量**：2026-12-31 用 vg.no、tek.no、arXiv、Hugging Face 文档和 5 个中文网页共 26 页，两个模型六轮对比：类型判断 119 次全对，出处在原文里找到 98–100%，与「网页总结」相当。中文 Prompt 约 1,500 token（网页总结约 900），4,096 窗口的本机模型能放的正文相应少约 570 token |

## 附录 G —— 开发环境备注（已迁入 `AGENTS.md`）

无 root 沙箱里跑 E2E 的步骤不属于路线图，已迁入 `AGENTS.md` 的「开发环境备注」。CI 不需要这些步骤：`quality.yml` 用 `npx playwright install-deps chromium` 装齐依赖，浏览器用 Chrome for Testing（v4.25）。

## 附录 H —— 触发路径手工冒烟清单

Playwright 点不了工具栏图标和右键菜单，以下各项在对应阶段结束时与每次发版前，在 Chrome 与 Edge 上各跑一次，结果写进 CHANGELOG。

**阶段 1 的准备**：`npm ci && npm run build`，在 `chrome://extensions`（Edge 是 `edge://extensions`）打开开发者模式，「加载已解压的扩展程序」选 `.output/chrome-mv3`；在扩展的「扩展程序选项」里填一个模型并保存，浏览器提示授权时选允许。顺带复核阶段 1 的技术验证：至少用一个本地模型（例如 Ollama 的 `http://localhost:11434/v1`，需要 `OLLAMA_ORIGINS=chrome-extension://*`）在一个 https 公网页面上总结一次。

| 阶段起 | 操作                                       | 期望                                                                 |
| ------ | ------------------------------------------ | -------------------------------------------------------------------- |
| 1      | 在普通文章页点工具栏图标                   | 页面里出现面板，并开始流式总结                                       |
| 1      | 按快捷键                                   | 同上                                                                 |
| 1      | 总结进行中点面板的关闭按钮                 | 面板消失，请求随之结束，没有报错                                     |
| 1      | 在 `chrome://`、应用商店等受限页面点图标   | 不注入；图标上出现角标，悬停提示「此页面无法总结」                   |
| 1      | 刷新页面后再点图标                         | 面板重新出现（阶段 3 起恢复上次对话）                                |
| 2      | （可选）在设置页删除最后一个使用某个服务的模型 | 扩展详情页「网站访问权限」里不再列出这个服务；还有别的模型用它时仍在。E2E 做不到（§4.3） |
| 3      | 在页面空白处右键，选「用一瞥总结此页」     | 面板出现，并开始总结（本页已有对话时恢复）                           |
| 3      | 总结并追问后刷新，再点图标                 | 恢复两轮对话，不重新总结；状态栏显示「已恢复上次的对话」             |
| 3      | 用鼠标点面板底部的追问框，输入后点「发送」 | 能输入，点击即发送。E2E 在这里只能用键盘（§4.4 阶段小结）            |
| 3      | 点回答下面的「复制」，粘贴到别处           | 粘贴出的是这条回答的 Markdown 原文                                   |
| 3      | 关闭标签页后，在新标签页打开同一页并触发   | 重新总结，不恢复关掉的那个标签页里的对话                             |
| 3      | 在单页应用（例如 GitHub 仓库的文件之间）总结，再点站内链接换页；在新页面上点图标；后退，再点图标 | 换页时面板关闭；新页面重新总结；后退后恢复原来那页的对话。E2E 有主机权限，这一项确认只有 activeTab 时也一样（§4.4 细节 12） |
| 4      | 用 3–4 个真实服务（例如 OpenAI、DeepSeek、OpenRouter、本地 Ollama）各总结一次 | 都能流式输出；推理模型的思考过程折叠在回答上方；结果记在附录 D 之后 |
| 4      | 本地 Ollama 不设 `OLLAMA_ORIGINS` 时总结一次 | 面板提示设置 `OLLAMA_ORIGINS=chrome-extension://*` 后重启 Ollama |
| 4      | 面板开着时，在扩展管理页重新加载扩展，再回到这个页面 | 旧面板消失；再点图标，面板正常出现并总结 |
| 4      | 打开一个地址以 `.pdf` 结尾的 PDF，点图标 | 不注入；图标上出现角标，悬停提示「此页面无法总结」 |
| 5      | 点引用标记                                 | 页面滚动到原文并高亮                                                 |
| 5      | 选中一段文字，右键「用一瞥总结选中内容」   | 只总结选中的部分；面板写明总结的是选中的内容，对话不保存                                                   |
| 5      | 在设置页对一个真实服务点「测试连接」       | 说出读到几个模型、你填的模型名在不在里面；Key 错时说鉴权失败 |
| 6      | 设置页「通用」把界面语言改成 English，再在网页空白处右键、选中文字后右键 | 设置页立刻变成英文；右键菜单显示「Summarize this page with YiPie」「Summarize the selection with YiPie」；点图标打开的面板是英文。改回「跟随浏览器」后菜单回到中文（中文浏览器） |
| 6      | 浏览器语言为英文时（或 Edge 设成英文）打开 `chrome://extensions` 与快捷键页 | 扩展名显示「YiPie」，快捷键说明为英文；中文浏览器显示「一瞥 YiPie」 |
| 6      | 只用键盘：快捷键打开面板，Tab 进入面板，Tab / Shift+Tab 走一遍，Enter 点「重新总结」、引用标记；在设置页同样走一遍 | 每个按钮、输入框都能到达，焦点框始终看得见，Enter 能操作 |
| 0.2    | 在全新的浏览器配置里加载扩展                 | 自动打开欢迎页；重新加载或更新扩展时不再打开 |
| 0.2    | 欢迎页「用本机模型」：Ollama 在运行（设了 `OLLAMA_ORIGINS`）时点「检测」 | 浏览器询问一次本机地址的访问权；列出已下载的模型，保存后在网页上点图标能总结。未设 `OLLAMA_ORIGINS` 时提示设置它 |
| 0.2    | 欢迎页「我有 API Key」用一个真实服务走一遍 | 列出模型并预选一个，「测试并保存」后成为默认模型 |
| 6      | 发版前：从零克隆 → `npm ci` → `npm run build` → 干净的 Chrome 配置里加载 `.output/chrome-mv3` → 填一个真实模型 → 总结一页 | 能完成一次真实总结（§4.7 验收） |

## 附录 I —— GitHub Release 说明的格式

每个版本的 Release 说明正文用同一套骨架（v0.1.0–v0.1.5 已按此统一过，2026-10-27）。英文在前、简体中文在后，两半的标题、条目数与顺序一一对应，`gh release edit <tag> --notes-file <文件>` 只替换正文，不动 tag、附件与 Latest 标记。

````markdown
## YiPie v<version> · 一瞥 v<version>

<发布日期 YYYY-MM-DD>

<一句话摘要，英文：这次发布了什么、对用户意味着什么>

<同一句，中文>

### What's new

- <用户能看到的这一处变化>：说清「以前怎样、现在怎样」；技术名词、文件名用反引号包住

### Verification / 验证

- `npm run gate`：类型检查、单测、lint 与格式检查全部通过
- 生产构建、manifest 检查与体积预算检查全部通过
- `npm run verify:release` 校验安装包通过
- CI 的 Chromium E2E 套件通过

### Install

**Recommended**：Chrome 从 [Chrome 应用商店](https://chromewebstore.google.com/detail/ikkkfhlajolneibfafbjfnmlnhonkmao)安装，Edge 从 [Edge 加载项商店](https://microsoftedge.microsoft.com/addons/detail/eepponankaandlnacajlpdcpplclphmg)安装
**Manual**：下载 `yipie-<version>-chrome.zip`，解压后在 `chrome://extensions`（`edge://extensions`）开启开发者模式、加载已解压的扩展程序

使用说明 · 变更日志 · 隐私政策（指向仓库文件的绝对链接）

---

### 本版本更新内容

- <与上面英文条目逐条对应的中文>

### Verification / 验证

- <与上面英文条目逐条对应的中文>

### 安装

**推荐**、**手动安装** 与上面 Install 一致的中文
````

**硬性要求**

- **标题只有 `## YiPie v<version> · 一瞥 v<version>`**：标签、名称都不另起标题，GitHub 自己会显示标签与名称
- **中英结构对齐**：`### What's new` 与 `### 本版本更新内容` 条目数相同、顺序相同；`### Verification / 验证` 与 `### 安装` / `### Install` 两半都要有，标题文字照抄
- **条目只写用户能感知的变化**：一条一个变化，写清「以前怎样、现在怎样」；内部重构、测试与文档改动不写
- **链接一律绝对**：`PRIVACY.md`、`CHANGELOG.md`、`README*.md` 用 `https://github.com/lonemoonspace/YiPie/blob/main/<文件>`，相对链接在 Release 页上指向的是 release 页面自己而不是文件
- **安装包名照附件写**：附件是 `yipie-<version>-chrome.zip`（不带 `v`），手动手写时容易多写一个 `v`
- **与版本事实一致**：最低浏览器版本、商店上架状态、图标是否已换等要按这个版本当时的真实情况写，不要照抄最新版本的文案（v0.1.0–v0.1.3 没有 `minimum_chrome_version`，v0.1.0 还没有扩展图标）
- **发布前的数值以 CI 为准**：`Verification / 验证` 里的测试数量、检查项与 `CHANGELOG.md` 同一条目一致；不确定的数字就别写

**怎么维护**：`Release` 说明只在发版时写一次（AGENTS.md 发版第 8 步），事后修正直接 `gh release edit <tag> --notes-file <文件>`。改格式时先改本附录，再改已发出的说明。
