#!/usr/bin/env node
/**
 * recall_adoption.mjs · 灵枢召回的「采纳」接头器（C8b，2026-11-22）
 *
 * ── 为什么必须离线接 ──
 * 回执在 `system-prompt/assemble` 里写，那一刻**答案还不存在**。所以「注入的这条
 * 教训有没有被用上」不可能在写入时算出来，只能在事后把回执与同会话的 assistant
 * 回复按时间窗口接起来。
 *
 * ── 数据来源（都验证过形状）──
 *   回执：~/.dsh/logs/dsh-memory-inject.jsonl
 *         每行 { t, sid, blocks, lesson{n,ids,pinned}, route, qh?, q?, qm?, items?[] }
 *   存档：~/.dsh/sessions/<workspace>/<sid>/session.v4.jsonl.zstd
 *         记录 { type, seq, time, data, surfaceOp }；assistant 回复是
 *         { type:'assistant/message', time:<ms>, data:{ message:{ content:[{type:'text'|'reasoning', text}] } } }
 *
 * ── 判定口径（**必须按这个口径读结论**）──
 *   cited      回复里出现了该条目携带的可引用编号（`#106` / `HR#24`）。
 *   topic_only 回复与节点正文的 2-gram 重合率 ≥ 阈值（弱证据，只当参考）。
 *   none       两者都没有。
 *
 *   `cited` 仍然是**弱证据**：提到编号 ≠ 该条影响了结论。本脚本能回答的是
 *   「被引用率」，回答不了「改变了哪个判断」——报告里不许把两者混写。
 *
 * 用法：
 *   node scripts/recall_adoption.mjs                 # 最近 7 天，落盘 + 打印汇总
 *   node scripts/recall_adoption.mjs --days 30 --dry # 只看汇总，不落盘
 *   node scripts/recall_adoption.mjs --sid session-xxx
 */
import { createReadStream, existsSync, readdirSync, readFileSync, statSync, appendFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

const HOME = homedir()
const RECEIPT = join(HOME, '.dsh', 'logs', 'dsh-memory-inject.jsonl')
const OUT = join(HOME, '.dsh', 'logs', 'dsh-memory-adoption.jsonl')
const SESSIONS = join(HOME, '.dsh', 'sessions')

const argv = process.argv.slice(2)
const argStr = (name) => {
  const i = argv.indexOf(`--${name}`)
  if (i < 0) return null
  const v = argv[i + 1]
  return v && !v.startsWith('--') ? v : null
}
const DAYS = Number(argStr('days') ?? 7) || 7
const DRY = argv.includes('--dry')
const ONLY_SID = argStr('sid')
const TOPIC_MIN = Number(argStr('topic-min') ?? 0.3) || 0.3
/** 允许换回执文件（自检用；生产缺省读真实日志）。 */
const RECEIPT_PATH = argStr('receipts') || RECEIPT

/** 该条目是不是"新格式"（有 items/cites 才谈得上采纳）。 */
const hasAnchors = (r) => Array.isArray(r?.items) && r.items.some((it) => Array.isArray(it?.cites) && it.cites.length > 0)

function readReceipts() {
  if (!existsSync(RECEIPT_PATH)) return []
  const out = []
  for (const line of readFileSync(RECEIPT_PATH, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try { out.push(JSON.parse(line)) } catch { /* 坏行跳过 */ }
  }
  return out
}

/** 找到某 sid 的存档文件（目录名就是 sid）。没找到返回 null，不猜。 */
function archiveOf(sid) {
  if (!existsSync(SESSIONS)) return null
  const stacks = readdirSync(SESSIONS).map((w) => join(SESSIONS, w))
  for (const ws of stacks) {
    let names = []
    try { names = readdirSync(ws) } catch { continue }
    if (!names.includes(sid)) continue
    const f = join(ws, sid, 'session.v4.jsonl.zstd')
    if (existsSync(f)) return f
  }
  return null
}

/** 解压 + 解析会话存档 → assistant 回复列表 [{timeMs, text}]。 */
function repliesOf(file) {
  const raw = zstdDecompressSync(readFileSync(file)).toString('utf8')
  const out = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    let ev
    try { ev = JSON.parse(line) } catch { continue }
    if (ev?.type !== 'assistant/message') continue
    const parts = ev?.data?.message?.content
    if (!Array.isArray(parts)) continue
    // 只算正文：reasoning 是模型的内部草稿，把它算成"采纳"会让命中率虚高
    const text = parts.filter((p) => p?.type === 'text').map((p) => String(p.text ?? '')).join('\n')
    if (!text.trim()) continue
    out.push({ timeMs: Number(ev.time) || 0, text })
  }
  return out.sort((a, b) => a.timeMs - b.timeMs)
}

/** 节点正文（按 id 在真源里找）；找不到返回 ''，不猜。 */
let nodeIndex = null
function nodeBody(id) {
  if (nodeIndex === null) {
    nodeIndex = new Map()
    const root = process.env.LINGSHU_MDCG_ROOT || join(HOME, 'AEIS', 'data', 'mdcg')
    const fallback = join('C:\\study', 'newtest', 'lingshu')
    for (const r of [root, fallback]) {
      if (!existsSync(r)) continue
      const walk = (d) => {
        for (const name of readdirSync(d)) {
          const p = join(d, name)
          let st
          try { st = statSync(p) } catch { continue }
          if (st.isDirectory()) { walk(p); continue }
          if (name.endsWith('.md')) nodeIndex.set(name.slice(0, -3), p)
        }
      }
      try { walk(r) } catch { /* 目录不可读就跳过 */ }
    }
  }
  const p = nodeIndex.get(id)
  if (!p) return ''
  try { return readFileSync(p, 'utf8') } catch { return '' }
}

/** 2-gram 集合（去空白与标点），用于弱证据的 topic 重合率。 */
const bigrams = (s) => {
  const t = s.replace(/[\s\p{P}\p{S}]/gu, '')
  const out = new Set()
  for (let i = 0; i + 1 < t.length; i += 1) out.add(t.slice(i, i + 2))
  return out
}

// 2026-12-02 方案A: 严格编号匹配——边界精确 + 上下文校验，止血 cited 水分。
// 实测三类水分: ①子串碰撞 #18 命中 HR#18; ②元报告自引用"被引用编号:`#18`×1";
// ③burst 注入重复命中同一回复。真锚点形如 "=HR#28红线" / "(HR#28)"。
function isRealCitation(replyText, cite) {
  // `HR#28` 与 `#18` 分开处理: cite 自带前缀时按完整 token 找。
  const escaped = cite.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // 边界: 前面不能是字母/数字/#/HR 的后半; 后面不能是数字(防 #1 命中 #18)。
  const re = new RegExp('(^|[^0-9A-Za-z#])' + escaped + '(?![0-9])', 'g')
  let m
  while ((m = re.exec(replyText))) {
    const start = m.index + m[1].length
    const ctx = replyText.slice(Math.max(0, start - 70), start + 30)
    // 元报告自引用: 我在汇报 cited 读数时列编号, 不算真实采纳。
    if (/被引用编号|引用编号|引用\s*$|cited|采纳验证读数|被引用最多/.test(ctx)) continue
    return true
  }
  return false
}

function classify(replyText, items) {
  const cites = [...new Set(items.flatMap((it) => it.cites || []))]
  const cited = cites.filter((c) => isRealCitation(replyText, c))
  if (cited.length) return { level: 'cited', cited }
  const rb = bigrams(replyText)
  let best = 0
  for (const it of items) {
    const body = nodeBody(it.id)
    if (!body) continue
    const nb = bigrams(body.slice(0, 800))
    if (!nb.size) continue
    let hit = 0
    for (const g of nb) if (rb.has(g)) hit += 1
    best = Math.max(best, hit / nb.size)
  }
  return { level: best >= TOPIC_MIN ? 'topic_only' : 'none', cited: [], overlap: Number(best.toFixed(3)) }
}

function main() {
  const rows = readReceipts()
  const since = Date.now() - DAYS * 86400_000
  const sel = rows
    .filter((r) => Date.parse(r.t) >= since)
    .filter((r) => !ONLY_SID || r.sid === ONLY_SID)
  const by = new Map()
  for (const r of sel) {
    if (!by.has(r.sid)) by.set(r.sid, [])
    by.get(r.sid).push(r)
  }

  const records = []
  let noArchive = 0
  let noAnchors = 0
  // 2026-12-22 诊断：区分「本步无教训块注入(lesson=null)」与「有教训但无 cites」。
  // 旧的通用提示把两者都归为"C8a 未上线"，误导——实测 199/200 步是 lesson=null
  // （教训块被域过滤/recentInjected 挡掉，根本没进上下文），不是格式没上线。
  let noLesson = 0
  let lessonNoCites = 0
  for (const [sid, list] of by) {
    for (const r of list) {
      if (r.lesson == null) noLesson += 1
      else if (!hasAnchors(r)) lessonNoCites += 1
    }
    const noAnchorSteps = list.filter((r) => !hasAnchors(r)).length
    noAnchors += noAnchorSteps
    const archive = archiveOf(sid)
    if (!archive) { noArchive += list.length; continue }
    const replies = repliesOf(archive)
    const sorted = list.slice().sort((a, b) => Date.parse(a.t) - Date.parse(b.t))
    for (let i = 0; i < sorted.length; i += 1) {
      const r = sorted[i]
      if (!hasAnchors(r)) continue
      // 2026-11-28 fix: associate each injection with the NEXT assistant reply
      // in the same session (measured delay ~15s), instead of guessing windows.
      // For burst injections this maps them to the same reply, which is correct:
      // one reply may adopt anchors from several injections; each step keeps
      // its own cites so per-step counting stays intact.
      const from = Date.parse(r.t)
      const MAX_WAIT_MS = 10 * 60_000
      const next = replies.find((x) => x.timeMs >= from && x.timeMs < from + MAX_WAIT_MS)
      const replyText = next ? next.text : ''
      const items = r.items.filter((it) => Array.isArray(it.cites) && it.cites.length)
      const v = classify(replyText, items)
      records.push({
        sid, t: r.t, qh: r.qh ?? null, qm: r.qm ?? null,
        ids: (r.lesson?.ids ?? items.map((x) => x.id)),
        cites: [...new Set(items.flatMap((it) => it.cites || []))],
        cited: v.cited, level: v.level, overlap: v.overlap ?? null,
        replyChars: replyText.length, replyHash: replyText.slice(0, 200) + '#' + replyText.length,
      })
    }
  }

  // 2026-12-02 方案A: 同一回复去重——burst 注入映射到同一 replyText 时只算一次。
  // 保持 per-session 隔离; 去重键 = sid + 回复正文 hash(前200字+长度)。
  const seenReply = new Set()
  const deduped = []
  for (const r of records) {
    const key = r.sid + '|' + (r.replyHash ?? '')
    if (seenReply.has(key)) continue
    seenReply.add(key)
    deduped.push(r)
  }
  const dupRemoved = records.length - deduped.length
  records.length = 0
  for (const r of deduped) records.push(r)
  const n = records.length

  // 汇总（按步数，不按会话数——一个长会话能盖住几十个短会话）
  const cnt = { cited: 0, topic_only: 0, none: 0 }
  for (const r of records) cnt[r.level] += 1
  const byDay = new Map()
  for (const r of records) {
    const d = new Date(r.t).toLocaleDateString('sv-SE')
    const cur = byDay.get(d) ?? { n: 0, cited: 0, topic: 0 }
    cur.n += 1
    if (r.level === 'cited') cur.cited += 1
    if (r.level === 'topic_only') cur.topic += 1
    byDay.set(d, cur)
  }

  console.log(`窗口：最近 ${DAYS} 天；回执行 ${sel.length}；涉及会话 ${by.size}`)
  console.log(`可算采纳的步（回执带 items+cites）：${n}`)
  if (noArchive) console.log(`⚠️ 无会话存档而跳过的步：${noArchive}（存档缺失/已清理，非判定为未采纳）`)
  if (noAnchors) console.log(`ℹ️ 无采纳锚点步（无 items/cites，不计）：${noAnchors}`)
  if (dupRemoved) console.log(`ℹ️ 同一回复去重（burst 注入只算一次）：-${dupRemoved} 步`)
  if (!n) {
    console.log('\n没有可算的步——回执里没有任何带 cites 的注入锚点。')
    console.log(`诊断（${sel.length} 条回执）：本步无教训块注入(lesson=null) ${noLesson} 条；`)
    console.log(`  有教训块但无 cites ${lessonNoCites} 条；其余为带 cites 但被去重/无存档。`)
    console.log('根因（2026-12-22 已定位并修复）：hooks.ts 候选过滤门槛 score>=0.1 是旧 bm25 分口径，')
    console.log('  而 0.12.x 上游 cg(op=read) 改 RRF 分（RRF_K=60，top1≈0.0164），全部候选恒 <0.1 被滤光')
    console.log('  → chosen 空 → kText 空 → 不 push knowledge-recall 块 → lesson=null。已改为 score>0。')
    console.log('这不是"C8a 格式未上线"，也不是"采纳率为 0"——是教训块根本没进上下文，无从采纳。')
    console.log('若修复后仍见 lesson=null：那是本步无真实用户消息（schedule/合成消息），属预期。')
    return
  }
  console.log(`\ncited ${cnt.cited}（${(100 * cnt.cited / n).toFixed(0)}%）· `
    + `topic_only ${cnt.topic_only}（${(100 * cnt.topic_only / n).toFixed(0)}%）· `
    + `none ${cnt.none}（${(100 * cnt.none / n).toFixed(0)}%）`)
  console.log('\n按日：')
  for (const [d, v] of [...byDay.entries()].sort()) {
    console.log(`  ${d}  步 ${String(v.n).padStart(3)}  cited ${String(v.cited).padStart(3)}`
      + `  topic ${String(v.topic).padStart(3)}`)
  }
  const hot = new Map()
  for (const r of records) for (const c of r.cited) hot.set(c, (hot.get(c) ?? 0) + 1)
  if (hot.size) {
    console.log('\n被引用最多的编号：')
    for (const [c, k] of [...hot.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
      console.log(`  ${c} × ${k}`)
    }
  }
  console.log('\n注意：cited 只是"回复里出现了该编号"，不等于"该条改变了结论"。')

  if (!DRY) {
    mkdirSync(dirname(OUT), { recursive: true })
    for (const r of records) appendFileSync(OUT, `${JSON.stringify(r)}\n`, 'utf8')
    console.log(`\n已追加 ${records.length} 行 → ${OUT}`)
  }
}

main()