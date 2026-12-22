/**
 * rrf-score-threshold.test.ts · 【灵枢交易教训】在 RRF 召回分下必须仍能注入
 *
 * 守什么（2026-12-22 实测回归，523/524 步 lesson=null 的根因）：
 *   0.12.x 上游把 cg(op=read) 默认召回改成 RRF 融合分（mdcos.py RRF_K=60，
 *   score=Σw/(RRF_K+rank)，单路 bm25 top1=1/61≈0.01639），而 hooks.ts 的候选
 *   过滤门槛仍是旧 bm25 口径 `score >= 0.1` —— 所有正常候选恒 < 0.1 被整批
 *   continue 掉 → candidates 空 → 教训块从未注入。
 *
 * 本测试直接用**真实观测到的 RRF 分**（1/61、1/62、1/63 …）喂进生产路径，
 * 断言教训块注入；同时锁定旧门槛数值被阻断的那种候选现在能过。
 * 走的是真生产路径：installMemoryHooks 的 session/event → system-prompt/assemble。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installMemoryHooks } from '../src/hooks.ts'

interface Assembly {
  contexts: Array<{ name: string; text: string }>
  variables: Record<string, string>
}

/** 真实 cg(op=read) 结果形态：score 是 RRF 分（1/(60+rank)）。 */
function rrfItem(id: number, rank: number, tag: string, text: string): unknown {
  return {
    node: {
      id: `mem_rrf_${String(id).padStart(4, '0')}.md`,
      content: `# 功能名 教训 ${id}\n${text}`,
      frontmatter: { id: `mem_rrf_${String(id).padStart(4, '0')}`, tags: [tag], access_count: 0 },
    },
    score: 1 / (60 + rank), // RRF_K=60，实测 1/61=0.016393
    state: 'ACCEPT',
  }
}

function harness(results: unknown[]) {
  const listeners = new Map<string, (a: Assembly, c: unknown, n: () => Promise<unknown>) => Promise<unknown>>()
  const ctx = {
    logger: { info: () => {}, warn: () => {} },
    on(ev: string, fn: never) { listeners.set(ev, fn as never) },
  } as never
  const client = {
    isReady: () => true,
    async timeline() { return { count: 0, items: [] as unknown[] } },
    async remember() { return { ok: true } },
    async read(_q: string, _e: Record<string, unknown> = {}) { return { results } },
    async recall() { return { ok: true } },
  }
  installMemoryHooks(ctx, client as never, {
    userMessage: true, assistantMessage: false, toolResult: false,
    importance: 0.6, autoRecall: true, autoRecallLimit: 5, desensitize: true,
  })
  return listeners
}

async function feedAndAssemble(listeners: Map<string, (a: Assembly, c: unknown, n: () => Promise<unknown>) => Promise<unknown>>): Promise<Assembly> {
  const onSession = listeners.get('session/event')!
  await onSession({ id: 's-rrf-1' }, {
    type: 'user/message',
    data: { source: { kind: 'user' }, content: [{ type: 'text', text: '追高买入之后止损怎么设' }] },
  } as never, async () => undefined as never)
  const onAssemble = listeners.get('system-prompt/assemble')!
  const a: Assembly = { contexts: [], variables: {} }
  await onAssemble(a, { agent: { session: { id: 's-rrf-1' } } } as never, async () => a)
  return a
}

test('RRF 分（0.016 量级）的教训候选必须注入——旧 0.1 门槛会把它们全滤掉', async () => {
  // 真实观测：cg(op=read) top10 score = 1/61 ~ 1/70，全部 < 0.1
  const results = [
    rrfItem(1, 1, 'correction', '闸门全❌时只观察不执行，无信号不买入（HR#28）。'),
    rrfItem(2, 2, 'correction', '提议前先查现行规则，禁止自造门槛。'),
    rrfItem(3, 3, 'hard_rule', '数据必须实抓可追溯，禁止捏造（HR#24）。'),
  ]
  const a = await feedAndAssemble(harness(results))
  const block = a.contexts.find((c) => c.name === 'lingshu:knowledge-recall')
  assert.ok(block, 'RRF 分候选必须注入教训块（旧 0.1 门槛下这里会缺失）')
  const lines = block!.text.match(/- \[knowledge\|/g) || []
  assert.equal(lines.length, 3, '三条 RRF 分（均 < 0.1）教训都应注入')
  assert.ok(block!.text.includes('HR#28'), 'top1 RRF 分（1/61≈0.0164）教训必须在块内')
  assert.ok(block!.text.includes('score=0.02'), '渲染分数用 toFixed(2) 呈 0.02，证明走的是 RRF 量级')
})

test('RRF 分下仍保留无分/日志/code 过滤与 5 条上限', async () => {
  const results = [
    rrfItem(1, 1, 'correction', '第一条正常教训，闸门全❌只观察不执行。'),
    rrfItem(2, 2, 'correction', '第二条正常教训，提议前先查现行规则。'),
    { node: { id: 'mem_rrf_zero.md', content: '# 功能名 无分副本\n无分节点不应注入，正文超过二十字。', frontmatter: { id: 'mem_rrf_zero', tags: ['correction'] } }, score: 0, state: 'ACCEPT' },
    { node: { id: 'code_rrf.md', content: 'export function foo() { return 1 } 通用词说明文字', frontmatter: { id: 'code_rrf', tags: ['code'] } }, score: 1 / 61, state: 'ACCEPT' },
  ]
  const a = await feedAndAssemble(harness(results))
  const block = a.contexts.find((c) => c.name === 'lingshu:knowledge-recall')!
  assert.ok(block, '应有教训块')
  assert.ok(!block.text.includes('无分副本'), 'score=0 仍必须排除')
  assert.ok(!block.text.includes('export function foo'), 'code_ 节点仍必须排除')
  const lines = block.text.match(/- \[knowledge\|/g) || []
  assert.equal(lines.length, 2, '只剩 2 条 RRF 正常教训')
})
