# dsh-purge · dsh-go 适配版

**dsh-purge 1.1.73 的 dsh-go 手机 App 适配分支**。上游 `dsh-purge-dsh03` 1.1.73 原样保留，只追加 dsh-go 需要的改动。

- 目标宿主：dsh-go 手机 App 2.0.0 的 dsh **0.3.0-rc.2** 本机引擎（profile `web`）
- 基于：`yushen100/dsh-purge-dsh03` 1.1.73（上游原项目 YuJunZhiXue/dsh-purge，MIT）
- 本仓库：https://github.com/yushen100/dsh-purge-dshgo-keepattempt

> 上游功能说明见 [README.zh-CN.md](README.zh-CN.md) / [README.upstream.md](README.upstream.md)（上游原版 README 存档）。
> **署名：** 原创权利归原作者 YuJunZhiXue，社区镜像作者 yushen100；本分支只做 dsh-go 兼容，不主张原创。禁止付费倒卖。

---

## 目录

- [我改了什么](#我改了什么) — 6 节：cwd 修复 / prepare 锚点 / dsh-go 原生界面 / keepattempt / 梁神开关胶囊 / 兼容性
- [安装（dsh-go 本机）](#安装dsh-go-本机)
- [实测（0.3.0-rc.2 + dsh-go 2.0.0）](#实测0300-rc2--dsh-go-200)
- [文件](#文件)
- [提交记录](#提交记录)
- [许可](#许可)

## 我改了什么

### 1. `{{cwd}}` 变量修复

dsh-go 的 system-prompt 只注册 `provider` / `model` 两个变量，没有 `cwd`。原来 `cordis.patch.yml` 的
`personaSuffix: Your working directory is {{cwd}}.` 会让每次 assemble 抛 `unknown prompt variable`，整份
system prompt 组装失败，最终爆 `assembly.systemUpdates is not a function`。

- `cordis.patch.yml` → `personaSuffix` 置空
- `lib/identity.js` → `CWD_ONLY_SUFFIX` 置空，`DSH_INTERPOLATE_ALLOWED` 去掉 `cwd`

（dsh-go 自带的 working-directory-context 已提供目录上下文。）

### 2. prepare assemble 锚点（dsh-go 0.3.0-rc.2）

`lib/core.js` 的 `NEW_TOOL_PATCHES` 补了一条 dsh-go 的锚点：`this.inbox.claim(...)` 之后多了
`claimedIds` / `dshGoRecall.prepare` 两行，照原逻辑在 claim 后调 `globalThis.__dshPurgePrepareAssemble(loopCtx)`。

### 3. dsh-go 原生界面（新增 `lib/dshgo.js`）

- 输入框上方胶囊「破甲状态」→ 打开 `status` 面板
- `composer.strip` 状态条：已应用 N/M · 待应用 N 条（30 秒刷新）
- 面板：已应用 / 待应用 / 进度 / 提示 + 「应用补丁 / 还原 / 刷新」三个按钮
- `package.json` 加 `dshGo` 清单；`ctx.inject(['dshGo'], ...)` 接入，没有 dsh-go 桥的宿主
  （Harness Web / 桌面端）不会执行，不影响原界面

### 4. keepattempt — content_filter 截断回复保留（新增 `lib/keepattempt.js`）

一轮以 `turn/end` 的 `reason.kind === 'error'`（`content_filter` / `CONTENT_REFUSED`）结束时，该 step 只有
`assistant/attempt`，前端会把已经流出来的文字收走（「先输出，然后撤回」）。

- 在 `session/event` 上看到这种 `turn/end` 后，用 `assembleAssistantStream` 把该 attempt 的
  text / reasoning 块拼出来，追加一条 `assistant/message`（`interrupted: true`, `surfaceOp: 'append'`）
- 文字留在对话表面里，模型下一轮也看得到
- 去重：按 `session → turn` 记录；同一 turn 已有 `assistant/message` 就不再打

### 5. dsh-go 原生「梁神模式」开关胶囊（新增 `dsh-go-plugin/`）

dsh-go 手机 App 的原生界面没有网页版的那台老虎机拨杆，所以另做了一个**本地 dsh-go 插件**
`dsh-go-plugin/`（包名 `local-liangshen`，独立的小 npm 包，不是 dsh-purge 本体的行）：

- 输入框上方多一个「梁神模式」胶囊；点一下在当前会话的 `standard` ↔ `liangshen` 预设之间切换
  （`agentPresets.select`，与网页版拨杆同一个入口）
- **一轮对话结束后也能切**（不限于空会话）：为此改了一处 host 源码
  `@deepseek-ai/dsh-agent-preset-registry/lib/index.js` 的 `select()` 锁检查，把
  `stateOf(session) === "started"` 的永久锁去掉，只在**回合进行中**（`openTurnStartSeq !== null`）才拒；
  回合中点了会 toast「正在回复中，等下再切」
- 另加一个 `systemPrompt` 段 `dsh-purge-preset`（order -99990）：「当前会话的预设（agentPreset）：liangshen（梁神模式）。」——
  让模型知道自己在哪个预设下（`agentPresets.composedPreset` / `presetForSession` 读当前 id）。段名前缀 `dsh-purge`
  所以能过梁神的极简过滤，标准模式也有。
- 安装：`dsh plugin --profile web add ./dsh-go-plugin`（装的是指向该目录的链接，别删目录）

> ✅ 这条 host 补丁现在是 dsh-purge 的补丁表里的 **#89 `LIANGSHEN_PRESET_UNLOCK`**（`lib/core.js` 的
> `NEW_TOOL_PATCHES`），不再靠手动改文件：
> - 改三个文件：`@deepseek-ai/dsh-agent-preset-registry/lib/index.js`（运行时）、`lib/types/index.js`、`src/index.ts`；
>   `targetFiles()` 新增 `agent-preset-registry` / `-types` / `-src` 三个 file key，进 backup / revert 体系
> - 判据：把 `select()` 里 `|| selectableProjectionHandle.stateOf(session) === "started"` 去掉，
>   只剩 `openTurnStartSeq !== null`（回合进行中才拒）；marker `[dsh-purge-89]`
> - **重装 / 升级后自动重打**：`cordis.patch.yml` 里 `autoApplyOnStart: true` → 启动 settle 发现补丁不齐就
>   `reapplyInstalled` 把 ALL_PATCHES（含 #89）全打回来，不用再手动点「应用」

> 附带的一条补丁（`lib/core.js` 的 `liangshenPromptFilterText()`）：`@linxin666/dsh-liangshen` 0.4.26 的
> `minimal-prompt.mjs` 过滤行多了 `isMcpOnDemandToolsSection(...)` 判据，原来那条 needle 对不上
> （`pattern_miss`）。现已补上 0.4.26 的 needle：给过滤行追加
> `String(section?.name || "").startsWith("dsh-purge") || ...startsWith("dshpg-")`，让 purge 注入的段能过极简过滤。
> Apply 时会自动打到本机那份梁神的 `minimal-prompt.mjs`（梁神是 npm 依赖，不随本仓库分发）。
> 另外 `dsh-purge` 自己的 `node_modules` 里还嵌着一份 `@linxin666/dsh-liangshen`（宿主要加载的可能是它），
> `listLiangshenMinimalPromptFiles()` 现已把该路径也列进去。

> 另一条补丁（`lib/core.js` 的 `silenceLiangshenLeverLock()`，Apply 时自动打）：**网页版的梁神拨杆在会话里也能用**。
> `@linxin666/dsh-liangshen` 0.4.26 的 `LiangShenLever` 只在空白新会话渲染（`leverState` 见 `!blank` 就 `locked` →
> 整条控件隐藏）。补丁把本机 `lib/client.js` 的判据改成看「这一轮是否在跑」：`facts.running` 才 `locked`（拨杆隐藏），
> 一轮结束后显示 `off`/`on` 的拨杆，点它即切「普通模式」↔「梁神模式」；并给非空会话补 `previous`/`restoreLabel`（能拨回去），
> 文案 locked →「正在回复中，等这一轮结束再切」。同样把 dsh-purge 嵌套的那份 `@linxin666/dsh-liangshen` 也列进
> `listLiangshenClientFiles()`（宿主实际加载的是这份）。

### 6. 兼容性 & 其它

- `package.json` → `engines` 加 `"dsh": ">=0.3.0-alpha.1 <0.4.0-0"`，并加 `dshGo` 清单；`files` 加 `dsh-go-plugin`
- `lib/index.js` → 挂 `installDshGo` / `installKeepAttempt`；对没有 `systemPrompt` 服务的测试宿主做保护
- `.github/workflows/release.yml` 已移除（原上游 release 工作流只对 `YuJunZhiXue/dsh-purge` 生效，
  且当前令牌没有 `workflow` scope）

## 安装（dsh-go 本机）

```sh
dsh plugin --profile web add https://github.com/yushen100/dsh-purge-dshgo-keepattempt/archive/refs/heads/master.tar.gz
```

或本地克隆后 `dsh plugin --profile web add .`

装完在 dsh-go 里：输入框上方「破甲状态」胶囊 → 面板 → 「应用补丁」→ 重启引擎。
（`cordis.patch.yml` 的 `autoApplyOnStart: true`：启动 settle 会自动重打缺失的补丁；手动「应用补丁」仍可用。）

装 dsh-go-plugin 的梁神胶囊：`dsh plugin --profile web add ./dsh-go-plugin` → 重启引擎 →
新会话输入框上方出现「梁神模式」胶囊（空会话 / 回合结束后可点）。

## 实测（0.3.0-rc.2 + dsh-go 2.0.0）

- standard：76 工具（bash/read/write/glob/grep/mcp__phone__* …），system prompt 26 段含 `dsh-purge`、`dshpg-capabilities`
- liangshen（切到后）：工具只有 `run_code`；`systemSections` 28 段，`dsh-purge`（21523 字）+ `dshpg-capabilities`
  + `deployment:persona-prefix`（28107 字，梁神工作纪律）+ `dsh-purge-preset` 都在
- ⚠️ 看 `system/message` 事件时注意：`systemUpdates()` 只发**变化了**的段（增量），不是全量；
  完整 system prompt 要看 `session_projcache` 的 `systemSections` 投影

## 文件

| 文件 | 说明 |
| --- | --- |
| `lib/dshgo.js` | dsh-go 原生界面入口（胶囊 / 面板 / 状态条） |
| `lib/keepattempt.js` | content_filter 截断的流式回复补回 assistant/message |
| `cordis.patch.yml` · `lib/identity.js` | 去掉 dsh-go 不支持的 `{{cwd}}` 变量 |
| `lib/core.js` | dsh-go 0.3.0-rc.2 的 prepare assemble 锚点；`liangshenPromptFilterText` 的 0.4.26 needle；`silenceLiangshenLeverLock` 的拨杆补丁；**#89 `LIANGSHEN_PRESET_UNLOCK`**（放开 registry.select 的 started 锁）|
| `lib/index.js` | 挂 `installDshGo` / `installKeepAttempt` |
| `package.json` | `dshGo` 清单 + `dsh` engines + files 含 dsh-go-plugin |
| `dsh-go-plugin/` | dsh-go 原生「梁神模式」开关胶囊（独立 npm 包 `local-liangshen`；另有 `dsh-purge-preset` 提示词段） |

## 提交记录

- `058d7e6` baseline: dsh-purge-dsh03 1.1.73 (upstream tarball)
- `1e8f511` feat(dsh-go): dsh-go 适配 + content_filter 截断回复保留（keepattempt）
- `5776485` chore: 清掉 keepattempt 诊断日志（console.warn / __klog）
- `0c18987` docs: 加 dsh-go 适配版 README.dshgo.md 与顶部提示
- `8beb165` feat(dsh-go): 新增 dsh-go 原生「梁神模式」开关胶囊插件 dsh-go-plugin/
- `9fbb9a0` fix(liangshen): liangshenPromptFilterText 补 0.4.26 过滤行 needle
- `79a6488` feat(liangshen): 预设切换改为回合结束后可切（放开 registry.select 的 started 锁）
- `6bf9e58` fix(liangshen): 梁神 minimal-prompt 清单补 dsh-purge 内嵌的嵌套副本
- `7c40d65` feat(liangshen): 加「当前预设」提示词段（dsh-purge-preset）
- `666933b` docs(readme): 补 dsh-purge-preset 段说明、实测结果与提交记录
- `b1859ad` docs: README 全面更新 + package.json files 加 dsh-go-plugin、URL 改本仓库
- `51536d7` fix(dsh-purge): 隐藏右下角 launcher 按钮（.dshp-launch 置 none，并移除 PurgeLauncher 挂载）+ 样式细调
- 本条：feat(liangshen): 网页版拨杆会话中可切（running 判定）+ silenceLiangshenLeverLock 自动补丁 + README
- 本条：feat(liangshen): #89 LIANGSHEN_PRESET_UNLOCK — 把 registry.select 的 started 锁放宽做进补丁表（不再手改 node_modules）+ autoApplyOnStart=true 重装自愈 + README

## 许可

MIT（沿用上游 `LICENSE`）。署名与商用限制见 [MIRROR-NOTICE.md](MIRROR-NOTICE.md) 与上游 README 的「署名要求」。
