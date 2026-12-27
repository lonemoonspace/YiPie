# 依赖审计记录

`npm audit` 报出的已知漏洞，逐条记下怎么处理（计划 §8）。

- **进发布包的依赖**（`npm audit --omit=dev`）必须是 0 条，CI 每次都查，有一条就失败。
- **只用来构建和测试的依赖**：有修复就升级；没有修复的记在下面，写明影响面和复查时间。不为了清零而降级或强行替换依赖。CI 把完整结果写在每次运行的页面上，不会因此失败。
- 平时由 Dependabot 每周一提更新（`.github/dependabot.yml`）；每次发版前跑一次 `npm audit`，与这里对照（`AGENTS.md`「发版」第 3 步）。

## 2026-12-31（v0.2.4 开发中）

| 范围                         | 升级前                               | 升级后    |
| ---------------------------- | ------------------------------------ | --------- |
| 进发布包的（`--omit=dev`）   | 0                                    | 0         |
| 全部                         | 20（critical 2、high 8、moderate 10） | 5（high） |

用普通的 `npm audit fix`（不加 `--force`）升级，只动了 `package-lock.json`。两条 critical 是 `vite`（开发服务器暴露到网络时可被远程执行代码）和 `cross-spawn`（Windows 上的命令注入）。`js-yaml` 是 12 月 27 日之后才公布的（[GHSA-2xrw-5p2q-h55j](https://github.com/advisories/GHSA-2xrw-5p2q-h55j)，特制的 YAML 会耗尽资源）：ESLint 的旧配置格式才用到它，我们没有用，一并升到了修好的 4.3.3。

### 还剩的 5 条是同一条链

`wxt` 0.21.5（以及依赖它的 `@wxt-dev/module-react`）→ `linkedom` 0.18.15 → `htmlparser2` 10.1.0 → `domutils` 3.2.2

- **问题**：`domutils` 4.0.2 及更早的六个公告，都是嵌套极深或极宽的文档让处理变得很慢，或者栈溢出：[GHSA-42h4-gpjh-8xhf](https://github.com/advisories/GHSA-42h4-gpjh-8xhf)、[GHSA-67qx-9g9r-35qr](https://github.com/advisories/GHSA-67qx-9g9r-35qr)、[GHSA-qx47-vpjg-465w](https://github.com/advisories/GHSA-qx47-vpjg-465w)、[GHSA-f3vc-4w2g-4762](https://github.com/advisories/GHSA-f3vc-4w2g-4762)、[GHSA-5pwf-qwq7-cwxj](https://github.com/advisories/GHSA-5pwf-qwq7-cwxj)、[GHSA-pvqx-4ghw-x6gp](https://github.com/advisories/GHSA-pvqx-4ghw-x6gp)。
- **影响面**：不进发布包。WXT 在构建时用它读本仓库自己的 `options/index.html`、`panel/index.html`，不读外来的网页；最坏的结果是我们自己的构建变慢或失败。
- **为什么不升级**：`linkedom` 最新的 0.18.15 仍要 `htmlparser2` 10，而 10 要 `domutils` 3，修复只在 4 里。用 `overrides` 强行换大版本，等于让 WXT 跑在它没测过的组合上。
- **什么时候复查**：`wxt` 或 `linkedom` 有新版本时，最迟发布 v0.2.4 之前。
