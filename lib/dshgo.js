// dsh-go 手机 App 原生界面适配层（dsh-go 2.0.0 / 引擎 DSH 0.3.0-rc.2）。
//
// dsh-purge 原来的交互界面是 Harness Web Client 的 client.js 槽位；dsh-go 的对话界面是
// Flutter 原生界面，只认 package.json 的 "dshGo" 清单和 ctx.dshGo。这里补最小的一份原生入口：
//   - 输入框上方胶囊「破甲状态」→ 打开 status 面板
//   - 状态条显示 已应用/待应用（读 core.gatherState，30 秒刷新）
//   - 面板里三个按钮：应用补丁 / 还原 / 刷新
//
// 只在带 dsh-go 桥接的主机上有 dshGo 服务；ctx.inject(['dshGo'], ...) 的回调在
// 没有桥的宿主上不会执行，不影响 Harness Web / 桌面端。
import * as core from './core.js';
import * as rules from './rules.js';

export const STATUS_PANEL = 'status';
export const STATUS_STRIP = 'purge-alert';

function shortError(e) {
  return String((e && e.message) || e).replace(/\s+/g, ' ').slice(0, 120);
}

function snapshotData(s) {
  const applied = s.display_applied ?? s.patches_applied ?? 0;
  const pending = s.display_pending ?? s.patches_pending ?? 0;
  const skipped = s.display_skipped ?? s.patches_skipped ?? 0;
  const total = s.display_total ?? s.patches_total ?? 0;
  const percent = total > 0 ? Math.round((applied / total) * 100) : 0;
  let hint;
  if (!s.ai_base) hint = '没找到 DSH 安装目录：确认这是 dsh-go 的本机引擎，不是远程主机。';
  else if (pending > 0) hint = `还有 ${pending} 条补丁待应用：点「应用补丁」，然后重启引擎。`;
  else if (s.has_backup) hint = '补丁已应用。重启引擎后生效。';
  else hint = '当前没有待应用的补丁。';
  return {
    applied: String(applied),
    pending: String(pending),
    skipped: String(skipped),
    total: String(total),
    percent,
    appliedLine: `已应用 ${applied} / ${total}`,
    countsLine: `待应用 ${pending} · 未命中 ${skipped} · 不适用 ${s.patches_na ?? 0}`,
    hint,
    surface: s.surface === 'desktop' ? 'desktop' : 'web',
    dshHome: s.dsh_home || '',
    backup: s.has_backup ? '有' : '无',
    override: s.override_status || '',
  };
}

function statusView() {
  return {
    type: 'stack',
    title: '破甲状态',
    children: [
      { type: 'metric', label: '已应用', value: { $: 'data.applied' }, tone: 'good' },
      { type: 'metric', label: '待应用', value: { $: 'data.pending' }, tone: 'warn' },
      {
        type: 'progress',
        value: { $: 'data.percent' },
        label: { $: 'data.appliedLine' },
        caption: { $: 'data.countsLine' },
      },
      { type: 'callout', text: { $: 'data.hint' } },
      {
        type: 'keyValue',
        items: [
          ['宿主', { $: 'data.surface' }],
          ['DSH_HOME', { $: 'data.dshHome' }],
          ['备份', { $: 'data.backup' }],
          ['注入状态', { $: 'data.override' }],
        ],
      },
      {
        type: 'actions',
        items: [
          { label: '应用补丁', action: 'apply', icon: 'play', style: 'primary' },
          { label: '还原', action: 'revert', icon: 'refresh' },
          { label: '刷新', action: 'refresh', icon: 'refresh' },
        ],
      },
    ],
  };
}

async function startData(emit) {
  let stopped = false;
  const run = async () => {
    try {
      const state = await core.gatherState();
      if (!stopped) emit(snapshotData(state));
    } catch (e) {
      if (!stopped) {
        emit({
          applied: '—',
          pending: '—',
          skipped: '—',
          total: '—',
          percent: 0,
          appliedLine: '状态读取失败',
          countsLine: '',
          hint: shortError(e),
          surface: 'web',
          dshHome: '',
          backup: '—',
          override: '',
        });
      }
    }
  };
  await run();
  const timer = setInterval(run, 30_000);
  if (typeof timer.unref === 'function') timer.unref();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

async function doApply() {
  core.applyRuntimeEnv();
  const state = await core.gatherState();
  if (!state.ai_base) throw new Error(core.missingAiBaseMessage());
  try {
    const resolved = rules.resolveInjectText(state.dsh_home);
    if (!resolved.text) throw new Error('提示词和规则集都是空的，先写提示词');
  } catch (e) {
    if (e && String(e.message || '').includes('提示词')) throw e;
  }
  const multi = await core.applyPatchesAllHosts(core.ALL_PATCHES, {
    preserveClientBundles: false,
    forApply: true,
  });
  try { await core.patchAllShims(); } catch { /* 手机环境没有 shim 也不影响补丁 */ }
  try { core.silenceCmdFlash(multi.hosts[0]?.aiBase || state.ai_base); } catch { /* ignore */ }
  const report = multi.report || [];
  const applied = report.filter((r) => r.status === 'applied').length;
  const already = report.filter((r) => r.status === 'already').length;
  return `已应用 ${applied} 条，已是最新 ${already} 条。重启引擎后生效。`;
}

async function doRevert() {
  const state = await core.gatherState();
  const lines = [];
  if (state.ai_base) {
    const { reverted, errors } = await core.revertAll(state.ai_base);
    lines.push(`已还原 ${reverted.length}${errors.length ? `，错误 ${errors.length}` : ''}`);
  }
  try {
    const shimRevert = await core.revertAllShims();
    lines.push(`shim ${Object.keys(shimRevert).length} 组`);
  } catch { /* ignore */ }
  return `还原完成：${lines.join('，')}。重启引擎后恢复。`;
}

export function installDshGo(ctx) {
  try {
    ctx.inject(['dshGo'], (host) => {
      const svc = host.dshGo;
      if (!svc) return;
      try {
        svc.panel(STATUS_PANEL, {
          view: () => statusView(),
          data: (_scope, emit) => startData(emit),
          actions: {
            refresh: () => ({ refresh: true }),
            apply: () => ({
              pending: { label: '正在应用补丁', timeoutMs: 60_000 },
              result: async () => {
                const toast = await doApply();
                try { svc.refresh(STATUS_PANEL); } catch { /* ignore */ }
                return { toast };
              },
            }),
            revert: () => ({
              pending: { label: '正在还原补丁', timeoutMs: 60_000 },
              result: async () => {
                const toast = await doRevert();
                try { svc.refresh(STATUS_PANEL); } catch { /* ignore */ }
                return { toast };
              },
            }),
          },
        });
      } catch (e) {
        console.warn('[dsh-purge] dshGo panel register failed:', shortError(e));
      }
      try {
        svc.strip(STATUS_STRIP, async (scope, emit) => {
          let stopped = false;
          const tick = async () => {
            try {
              const state = await core.gatherState();
              if (stopped) return;
              const total = state.display_total ?? state.patches_total ?? 0;
              const applied = state.display_applied ?? state.patches_applied ?? 0;
              const pending = state.display_pending ?? state.patches_pending ?? 0;
              if (!state.ai_base) emit({ text: '破甲：没找到 DSH 安装', icon: 'warning', tone: 'warn' });
              else if (pending > 0) emit({ text: `破甲：待应用 ${pending} 条`, icon: 'warning', tone: 'warn' });
              else emit({ text: `破甲：已应用 ${applied}/${total}`, icon: 'wrench', tone: 'good' });
            } catch (e) {
              if (!stopped) emit({ text: '破甲：状态读取失败', icon: 'warning', tone: 'warn' });
            }
          };
          await tick();
          const timer = setInterval(tick, 30_000);
          if (typeof timer.unref === 'function') timer.unref();
          return () => {
            stopped = true;
            clearInterval(timer);
          };
        });
      } catch (e) {
        console.warn('[dsh-purge] dshGo strip register failed:', shortError(e));
      }
    });
  } catch (e) {
    console.warn('[dsh-purge] dshGo install failed:', shortError(e));
  }
}
