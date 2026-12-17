// local-liangshen — dsh-go 原生「梁神模式」开关胶囊。
// 点一下：当前会话在 standard ↔ liangshen 预设之间切换（回合结束后可切；回合进行中不行）。
export const name = 'local-liangshen'

const PRESET_ID = 'liangshen'
const FALLBACK_PRESET = 'standard'

export function apply(ctx) {
  // 让模型知道当前会话的预设。section 名以 dsh-purge 开头 → 梁神 minimal-prompt
  // 的 keep-operator 前缀放行条款会保住它（不会被极简过滤丢）。
  try {
    ctx.inject(['systemPrompt'], (spCtx) => {
      try {
        spCtx.systemPrompt.section({
          name: 'dsh-purge-preset',
          order: -99990,
          interpolate: false,
          text: (context) => {
            try {
              const presets = ctx.get?.('agentPresets') ?? ctx.agentPresets
              const agent = context?.agent
              let id = ''
              if (presets && agent) {
                id = (presets.composedPreset?.(agent.ctx) ?? presets.presetForSession?.(agent.session) ?? '') || ''
              }
              if (!id) return ''
              const zh = id === 'liangshen' ? '梁神模式' : id === 'standard' ? '标准模式' : id
              return '当前会话的预设（agentPreset）：' + id + '（' + zh + '）。'
            } catch { return '' }
          },
        })
      } catch {}
    })
  } catch {}

  ctx.inject(['dshGo'], (dshGoCtx) => {
    dshGoCtx.dshGo.on('toggle-liangshen', async (scope, event) => {
      const zh = !String(event?.locale ?? '').startsWith('en')
      const fail = (text) => ({ toast: text.slice(0, 40) })
      const agentId = scope?.sessionId
      if (!agentId) return fail(zh ? '当前没有会话' : 'No session')

      const agents = dshGoCtx.get?.('agents') ?? dshGoCtx.agents
      const presets = dshGoCtx.get?.('agentPresets') ?? dshGoCtx.agentPresets
      if (!agents || !presets) return fail(zh ? '拿不到预设服务' : 'Preset service unavailable')

      const agent = agents.get(agentId)
      if (!agent) return fail(zh ? '此会话不在运行' : 'Session is not live')

      let current = ''
      try { current = presets.composedPreset?.(agent.ctx) ?? '' } catch {}
      if (!current) {
        try { current = presets.presetForSession?.(agent.session) ?? '' } catch {}
      }
      if (!current) current = FALLBACK_PRESET
      const next = current === PRESET_ID ? FALLBACK_PRESET : PRESET_ID

      try {
        await presets.select(agent, next)
      } catch (e) {
        const code = String(e?.code ?? e?.name ?? '')
        if (code.includes('locked') || String(e?.message ?? '').includes('locked')) {
          return fail(zh ? '正在回复中，等下再切' : 'Mid-turn, try again later')
        }
        return fail(zh ? '切换失败' : 'Switch failed')
      }
      return { toast: next === PRESET_ID ? (zh ? '已切到梁神模式' : 'LiangShen on') : (zh ? '已切回标准模式' : 'Back to standard') }
    })
  })
}
