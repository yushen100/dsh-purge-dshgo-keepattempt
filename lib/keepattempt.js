// [dsh-purge] 保留被 content_filter 截断的回复（keepattempt）
//
// 现象：流式输出时，UI 先把模型说出来的字显示出来；但这一轮以
//   turn/end reason.error = { code: 'PI_AI_ERROR', message: 'Provider finish_reason: content_filter' }
// 结束时，agent-loop 把这段流只落成 `assistant/attempt`（不是 assistant/message）。
// 前端的 assistant-step 只认 assistant/message / live-chunk，所以流式的临时文字被收掉，
// 用户看见的就是「先输出，然后撤回」。
//
// 本模块在 session/event 上看到这种 turn/end（error）后：找这一轮最后一条
// assistant/attempt 的 stream，用 @deepseek-ai/dsh-llm 的 assembleAssistantStream 把
// 文本块（text/reasoning）取出来，追加一条 assistant/message（interrupted: true,
// surfaceOp: 'append'）——这样文字就留在对话表面里，模型下一轮也看得到。
//
// 触发条件（保守）：
//   turn/end 的 reason.kind === 'error'，且该 turn 的 step 有 assistant/attempt
//   （attempt 的 blocks 非空），且该 step 还没有 assistant/message。
// 去重：按 session 记录已处理过的 turn/step（WeakMap<session, Set<string>>）。
//
// 追加的 assistant/message 用 interrupted:true 的原生形状（与 signal.aborted 分支
// 生成的消息同构）：{turn, step, message, interrupted:true, usage?, stream}。

import { randomUUID } from "node:crypto";
import { appendFileSync as __klog } from "node:fs";
import { assembleAssistantStream } from "@deepseek-ai/dsh-llm";

const done = new WeakMap();

function asArray(x) {
  if (Array.isArray(x)) return x;
  if (x && typeof x[Symbol.iterator] === "function") {
    try { return [...x]; } catch { return []; }
  }
  return [];
}

function isContentFilter(reason) {
  if (!reason || reason.kind !== "error") return false;
  const err = reason.error;
  if (!err) return false;
  const msg = String(err.message || "");
  const code = String(err.code || "");
  return /content_filter/i.test(msg) || code === "CONTENT_REFUSED" || /content_filter/i.test(code);
}

/** 该 turn 的 assistant/attempt（全部），按 seq 升序。 */
function attemptsOf(events, turn) {
  return events.filter((e) => e.type === "assistant/attempt" && e.data && e.data.turn === turn);
}

function hasAssistantMessage(events, turn, step) {
  return events.some((e) => e.type === "assistant/message" && e.data && e.data.turn === turn && e.data.step === step);
}

/** 从 attempt 的 stream 取文本 blocks（text / reasoning）。 */
function blocksFromAttempt(attempt) {
  try {
    const a = assembleAssistantStream(asArray(attempt?.data?.stream));
    let blocks = [];
    try { blocks = a.interruptedBlocks ? a.interruptedBlocks() : []; } catch { blocks = []; }
    if (!Array.isArray(blocks)) blocks = [];
    blocks = blocks.filter((b) => b && (b.type === "text" || b.type === "reasoning") && String(b.text || "").trim() !== "");
    if (blocks.length === 0) {
      try { const all = a.blocks ? a.blocks() : []; blocks = (all || []).filter((b) => b && b.type === "text" && String(b.text || "").trim() !== ""); } catch { /* ignore */ }
    }
    return blocks;
  } catch { return []; }
}

/** 取 provider/model（用于 assistant message 的 source）。从 attempt 的 stream 找 finish 的 failure 没有 model；从 request/header 的 config 找。 */
function routeOf(events) {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    if (e.type === "request/header" && e.data?.header?.config) {
      const c = e.data.header.config;
      if (c.provider && c.model) return { provider: c.provider, model: c.model };
      break;
    }
  }
  return { provider: "unknown", model: "unknown" };
}

/** 处理一个已经出现的 turn/end（content_filter）：把 attempt 文本补成 interrupted 的 assistant/message。 */
export function keepAttempt(session, endEvent) {
  if (!session || typeof session.append !== "function") return { ok: false, error: "no session" };
  const reason = endEvent?.data?.reason;
  if (!isContentFilter(reason)) return { ok: false, error: "not-content-filter" };
  const turn = endEvent.data.turn;
  let seen = done.get(session);
  if (!seen) { seen = new Set(); done.set(session, seen); }
  const key = String(turn);
  if (seen.has(key)) return { ok: false, error: "seen" };
  seen.add(key);

  const events = asArray(typeof session.snapshotEvents === "function" ? session.snapshotEvents() : []);
  // 该 turn 的 attempts
  const attempts = attemptsOf(events, turn);
  if (attempts.length === 0) return { ok: false, error: "no-attempt" };
  // step：取 attempt 的 step
  const step = attempts[attempts.length - 1].data.step;
  if (step == null) return { ok: false, error: "no-step" };
  if (hasAssistantMessage(events, turn, step)) return { ok: false, error: "already-has-message" };
  // 把该 step 所有 attempt 的块拼一起（通常 2 次 attempt 内容相似 → 取最后一条 attempt 的即可）
  let blocks = blocksFromAttempt(attempts[attempts.length - 1]);
  if (blocks.length === 0) {
    for (let i = attempts.length - 2; i >= 0; i -= 1) { blocks = blocksFromAttempt(attempts[i]); if (blocks.length) break; }
  }
  if (blocks.length === 0) return { ok: false, error: "no-blocks" };

  const route = routeOf(events);
  const message = {
    id: randomUUID(),
    role: "assistant",
    content: blocks,
    source: { kind: "model", provider: route.provider, model: route.model },
  };
  try {
    session.append("assistant/message", {
      turn,
      step,
      message,
      interrupted: true,
      stream: attempts[attempts.length - 1].data.stream,
    }, { surfaceOp: "append" });
    return { ok: true, turn, step, blocks: blocks.length };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

/** 装 session/event 监听；返回 dispose。 */
export function installKeepAttempt(ctx) {
  try { __klog("/tmp/dsh-purge-keepattempt.log", new Date().toISOString() + " install\n"); } catch {}
  if (!ctx || typeof ctx.on !== "function") return () => {};
  const handler = (session, event) => {
    try {
      if (!event || event.type !== "turn/end") return;
      // session/event 回调发生在 commit 的 appending 窗口内：直接 append 会被拒
      // （"session append cannot reenter while another append is being published"）。
      // 排进 microtask：等本次 commit 的 finally 把 appending 清掉后再追加。
      const ev = event;
      queueMicrotask(() => {
        try {
          const r = keepAttempt(session, ev);
          try { __klog("/tmp/dsh-purge-keepattempt.log", new Date().toISOString() + " deferred => " + JSON.stringify(r) + "\n"); } catch {}
        } catch (e) { try { __klog("/tmp/dsh-purge-keepattempt.log", "  deferred err " + String(e && e.stack || e) + "\n"); } catch {} }
      });
    } catch (e) { try { __klog("/tmp/dsh-purge-keepattempt.log", "  err " + String(e && e.stack || e) + "\n"); } catch {} }
  };
  let off = null;
  try { off = ctx.on("session/event", handler); } catch { off = null; }
  return typeof off === "function" ? off : () => {};
}

export { isContentFilter };
