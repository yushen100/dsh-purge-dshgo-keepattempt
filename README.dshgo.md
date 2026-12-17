# dsh-purge · dsh-go 适配版

**dsh-purge 1.1.73 的 dsh-go 手机 App 适配分支**（未改上游 `dsh-purge-dsh03` 原样内容，只追加 dsh-go 需要的适配层）。

- 目标宿主：**dsh-go 手机 App 2.0.0** 的 dsh **0.3.0-rc.2** 本机引擎（profile `web`）
- 基于：`yushen100/dsh-purge-dsh03` 1.1.73（dsh-purge 社区镜像，上游原项目 YuJunZhiXue/dsh-purge，MIT）
- 本仓库：https://github.com/yushen100/dsh-purge-dshgo-keepattempt

> 完整的上游说明（功能、工作原理、还原、署名要求）见仓库里的 [README.zh-CN.md](README.zh-CN.md) / [README.md](README.md)。
> **署名要求：** 本插件的一切原创权利归原作者 YuJunZhiXue，社区镜像作者 yushen100，二次适配只做本机 dsh-go 兼容，不主张原创性。禁止任何形式的付费倒卖。

---

## 这个分支改了什么

1. **`{{cwd}}` 变量修复** — dsh-go 的 system-prompt 只注册 `provider` / `model` 两个提示词变量，没有 `cwd`。
   原 `cordis.patch.yml` 的 `personaSuffix: Your working directory is {{cwd}}.` 会让每次 assemble 抛 `unknown prompt variable`，
   整份 system prompt 的 assemble 守卫返回空 sections，最终爆 `assembly.systemUpdates is not a function`。
   → `personaSuffix` 置空，`lib/identity.js` 的 `CWD_ONLY_SUFFIX` 置空、`DSH_INTERPOLATE_ALLOWED` 去掉 `cwd`。
   （dsh-go 自带的 working-directory-context 已提供目录上下文。）
2. **`prepare assemble` 锚点（dsh-go 2.0.0 / 0.3.0-rc.2）** — `lib/core.js` 的 `NEW_TOOL_PATCHES` 补了一条 dsh-go 的
   `this.inbox.claim(...)` 之后多了 `claimedIds` / `dshGoRecall.prepare` 两行的锚点，照原逻辑在 claim 后调
   `globalThis.__dshPurgePrepareAssemble(loopCtx)`。
3. **dsh-go 原生界面入口** — 新增 `lib/dshgo.js` + `package.json` 的 `dshGo` 清单：
   - 输入框上方胶囊「破甲状态」→ 打开 `status` 面板
   - `composer.strip` 状态条：已应用 N/M / 待应用 N 条（30 秒刷新）
   - 面板：已应用 / 待应用 / 进度 / 提示 + 「应用补丁 / 还原 / 刷新」三个按钮
   - 走 `ctx.inject(['dshGo'], ...)`，没有 dsh-go 桥的宿主（Harness Web / 桌面端）不会执行，不影响原界面。
4. **content_filter 截断回复保留（keepattempt）** — 新增 `lib/keepattempt.js`：
   当一轮以 `turn/end` 的 `reason.kind === 'error'`（`content_filter` / `CONTENT_REFUSED`）结束时，
   该 step 只有 `assistant/attempt`，前端会把已经流出来的文字收走。
   本模块在 `session/event` 上看到这种 `turn/end` 后，用 `assembleAssistantStream` 把该 attempt 的
   text / reasoning 块拼出来，追加一条 `assistant/message`（`interrupted: true`, `surfaceOp: 'append'`），
   让文字留在对话表面里，模型下一轮也能看到。
   去重按 `session → turn` 记录；同一 turn 已有 `assistant/message` 就不再打。
5. **兼容性** — `package.json` engines 加 `"dsh": ">=0.3.0-alpha.1 <0.4.0-0"`；`lib/index.js` 对没有
   `systemPrompt` 服务的测试宿主做了保护；`installKeepAttempt` 挂在 `applyHostHooks` 里（`ctx.effect` 清理）。
6. **`.github/workflows/release.yml` 已移除** — 原上游 release 工作流是给上游仓库用的（`github.repository == 'YuJunZhiXue/dsh-purge'`），
   推送到本仓库会因 OAuth 令牌没有 `workflow` scope 被拒；也不该在这里发上游的 Release。

## 安装（dsh-go 本机）

当前这台手机上已安装：`/root/.dsh/profiles/web/package.json` 里是

```json
"dsh-purge": "link:/root/workspace/dsh-purge-dsh03"
```

换一台机器装：

```sh
dsh plugin --profile web add https://github.com/yushen100/dsh-purge-dshgo-keepattempt/archive/refs/heads/master.tar.gz
```

或本地克隆后 `dsh plugin --profile web add .`。

装完在 dsh-go 里：输入框上方的「破甲状态」胶囊 → 面板 → 「应用补丁」→ 重启引擎。

## 文件

| 文件 | 说明 |
| --- | --- |
| `lib/dshgo.js` | dsh-go 原生界面入口（胶囊 / 面板 / 状态条） |
| `lib/keepattempt.js` | content_filter 截断的流式回复补回 assistant/message |
| `cordis.patch.yml` · `lib/identity.js` | 去掉 dsh-go 不支持的 `{{cwd}}` 变量 |
| `lib/core.js` | dsh-go 0.3.0-rc.2 的 prepare assemble 锚点 |
| `lib/index.js` | 挂 `installDshGo` / `installKeepAttempt` |
| `package.json` | `dshGo` 清单 + `dsh` engines |

## 提交记录

- `058d7e6` baseline: dsh-purge-dsh03 1.1.73 (upstream tarball)
- `1e8f511` feat(dsh-go): dsh-go 适配 + content_filter 截断回复保留（keepattempt）
- `5776485` chore: 清掉 keepattempt 诊断日志（console.warn / __klog）

## 许可

MIT（沿用上游 `LICENSE`）。署名与商用限制见 [MIRROR-NOTICE.md](MIRROR-NOTICE.md) 与上游 README 的「署名要求」。
