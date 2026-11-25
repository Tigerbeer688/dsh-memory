/**
 * 教训条目渲染的抗抬头提取（C7，2026-11-22）。
 *
 * ── 问题（实测，非推测）──
 * 知识库节点正文的头部按仓规要求是 CCG 五要素（`# 功能名` / `# 验证方式` /
 * `# 生效条件` / `# 不适用条件` / `# 子功能`）。召回回执 8 天全窗口统计
 * （1394 步 / 117 个去重节点）：**71/117 = 61% 的节点首行就是这类元数据**，
 * 而 C3 断言化渲染把每条压成 ≤120 字单行——抬头正好把事实句整段挤掉。
 * 结果：注入块里看得到标签，看不到教训。
 *
 * ── 本模块只做一件事 ──
 * 从节点正文里取出「第一句事实」，供 renderItem 使用。三条硬约束：
 *
 *  1. **绝不返回空串**：取不到事实时回退原始文本——空条目比丑条目更糟
 *     （空条目等于悄悄少一条教训，还看不出来）。
 *  2. **只丢白名单标签，绝不按 `#` 全丢**：`# 核心交易哲学与原则` 这类
 *     真实内容标题必须保留。且「标签+实质内容」的行（如
 *     `# 功能名 HR#24 — 禁止捏造数据`）**保留实质部分、丢掉标签**——
 *     标签是记账，实质才是教训。
 *  3. **纯函数**：同输入同输出。C2 定版复用按渲染文本**逐字节**比较，
 *     这里一旦掺入时间/随机/环境状态，定版就失效（变化率会从 1/12 弹回 36%）。
 *
 * ── 为什么不能只靠 preview ──
 * `preview` 在 hooks.ts 里已被 `content.slice(0, 200)` 截断；抬头占掉 150 字时
 * 没有正文可剥。故调用方须用**更宽的正文窗口**（600 字）喂本函数。
 */

/** 白名单标签：CCG 五要素 + 复盘账本的固定字段。只认这些，不做「去所有标题」。 */
const HEAD_LABELS = [
  '功能名', '验证方式', '生效条件', '不适用条件', '子功能',
  '执行', '状态', '状类', '状次', '复发类型', '复发',
  '标签', '来源', '边界', '验收', '判据', '备注', '证据', '命令', '分类', '触发',
] as const

/**
 * 这些标签的值**一律是记账**（「复盘/分析时适用」「双模型交叉验证」「逐条核对」
 * 「无」…），几百个节点里逐字重复——整段丢掉，不看值。
 * `功能名` / `复发类型` / `复发` 例外：它们的值是教训标题与复发形态（「HR#24 禁止
 * 捏造数据」「流程疏漏（用户质问三连）」），是真信息，只剥标签、保留值。
 */
const VALUE_IS_BOOKKEEPING = [
  '验证方式', '生效条件', '不适用条件', '子功能', '执行', '状态', '状类', '状次',
  '标签', '来源', '边界', '验收', '判据', '备注', '证据', '命令', '分类', '触发',
] as const

/** 标签值若是这些「模板句」，就是零信息填充（同串在数百节点里重复出现）。 */
const META_VALUE_RE = /^(双模型交叉验证|人工评审|逐条核对|复盘\/分析时适用|hard_rule|铁律|离线工序声明)/

/** 纯元数据行（整行都是这些 token，可重复出现）直接丢。 */
const PURE_META_RE = /^[\s\-*·]*(?:\[[^\]]*\]|\([^)]*\)|[\d\s\-:.,，。、/|]+)+$/i

/** 可引用编号：采纳计数靠它做锚（`#106` / `HR#24`）。
 *  不用 `\b`：`#` 与空格之间无词边界，`\b#\d` 会漏掉「`hits: 1] #103.`」这种紧贴
 *  标点的写法（实测样本里正是这个形态）。改用前后不接词/牌号的后视断言。 */
const CITE_RE = /HR#\d+|(?<![\w#])#\d{2,3}(?!\d)/g

/** 值开头的元数据簇（`[confirmed] [confidence: 1.0 | hits: 1]`）——剥掉，保留其后的事实。 */
const META_PREFIX_RE = /^(?:\s*\[[^\]]*\])+\s*/
/** 行尾状态簇（`…均已在执行 [confirmed]`）：只认状态词白名单，不碰 `[#106]` 这类
 *  可能携带锚点的方括号。2026-11-22 真机渲染实测的第三种残余形态。 */
const TRAILING_STATE_RE = /\s*\[(?:confirmed|rejected|weakened|pending|deprecated|已确认|已证伪|待验证)\]\s*$/i
/** 记账清洗：行首元数据簇 + 行尾状态簇。 */
function stripBookkeeping(s: string): string {
  return s.replace(META_PREFIX_RE, '').replace(TRAILING_STATE_RE, '').trim()
}

/** 一条被接受的事实句。 */
interface Fact {
  /** 已剥标签、可用于渲染的文本。 */
  text: string
  /** 是否是裸标题（无内容），仅作兜底。 */
  headingOnly: boolean
}

/** 结果。`headRemoved` 供回执统计用（true = 本条原本抬头遮住正文，已剥）。 */
export interface FactLine {
  /** 渲染文本：**永不为空**。 */
  text: string
  /** 是否真的剥掉了抬头/元数据。 */
  headRemoved: boolean
  /** 是否退回了原始文本（说明没提取到事实）。 */
  fallback: boolean
}

/** 去 frontmatter：`---` 开头取第一个闭合后的正文。 */
function stripFrontmatter(raw: string): string {
  const t = raw.replace(/^\uFEFF/, '')
  if (!t.startsWith('---')) return t
  const end = t.indexOf('\n---', 3)
  if (end < 0) return t
  return t.slice(end + 4)
}

/** 清洗：去 ENC 标记、替换字符、全角空格，逐行 trim 保留换行结构。 */
function clean(raw: string): string[] {
  return stripFrontmatter(raw)
    .replace(/\[ENC[^\]]*\]/g, ' ')
    .replace(/\uFFFD/g, ' ')
    .replace(/\u3000/g, ' ')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter((l) => l.length > 0)
}

/** 标签值是否零信息。 */
function isMetaValue(v: string): boolean {
  const t = v.trim()
  if (!t) return true
  if (/^(无|none|n\/a|—|-|\.)$/i.test(t)) return true
  if (/^\[[^\]]*\]$/.test(t)) return true
  if (META_VALUE_RE.test(t)) return true
  if (/^[\d\s\-:.,，。、/|]+$/.test(t)) return true
  return t.length < 2
}

/**
 * 按 `|` 拆并列字段——**只在方括号深度 0 处拆**。状态簇 `[confidence: 1.0 | hits: 1]`
 * 内部的 `|` 不是字段分隔符（2026-11-22 真机 #105 节点实测：`[confirmed] [confidence:
 * 1.0 | hits: 1] #105. git push…` 按 `|` 硬拆会把簇拦腰截断，产出 `hits: 1] #105…`
 * 这种破句）。深度计数只在 `[`/`]` 上，`(` `)` 不参与（与 META_PREFIX_RE 的簇口径一致）。
 */
function splitFieldsAtBracketDepth0(line: string): string[] {
  const out: string[] = []
  let buf = ''
  let depth = 0
  for (const ch of line) {
    if (ch === '[') depth += 1
    else if (ch === ']') depth = Math.max(0, depth - 1)
    if ((ch === '|' || ch === '｜') && depth === 0) {
      out.push(buf)
      buf = ''
      continue
    }
    buf += ch
  }
  out.push(buf)
  return out
}

/**
 * 解析一行：返回 `{ kept: 事实片段[], labelSeen: boolean }`。
 * 一行可能含多个 `# 标签 value` 段（preview 塌缩后尤其常见，实测样本：
 * `# 功能名 [confirmed] [confidence: 1.0 | hits: 1] #103. 信号池… # 生效条件 复盘…`），
 * 逐段判定：纯元数据段丢掉、标签段剥标签留值、无标签段原样保留。
 *
 * 2026-11-22 补（真机 #105 节点实测）：CCG 五要素还有**多行格式**——标签一行、
 * 值另起一行（`# 功能名\n[confirmed] … #105. git push…\n\n# 生效条件\n复盘/分析时适用`）。
 * 此前空值标签会推入空串污染首句位、裸行不剥记账簇，导致这一批（抬头率的主体形态）
 * 全部回退原文。现：空值标签只置 labelSeen；裸行剥记账簇、丢记账值。
 */
function parseLine(line: string): { kept: string[]; labelSeen: boolean } {
  const kept: string[] = []
  let labelSeen = false
  // 整行都是元数据（可重复 token）→ 整行丢
  if (PURE_META_RE.test(line)) return { kept, labelSeen: true }
  // 先按 `|`（同一行里的并列字段，括号深度 0 处）拆，再按 ` # `（抬头串联）拆
  const parts = splitFieldsAtBracketDepth0(line)
  for (const part of parts) {
    const segs = part
      .replace(/^#+\s*/, '# ')
      .split(/\s+#\s+/)
      .flatMap((s) => s.split(/#\s+(?=[\u4e00-\u9fa5]{2,6}[:：])/))
    for (const segRaw of segs) {
      const seg = segRaw.replace(/^#\s*/, '').replace(/^[-*·]\s*/, '').trim()
      if (!seg) continue
      if (PURE_META_RE.test(seg)) {
        labelSeen = true
        continue
      }
      // 2026-11-22 真机补：markdown 粗体变体（`**状态**: [confirmed]`、`*功能名**: …`）
      // 与普通标签同口径——白名单仍由 HEAD_LABELS 把关，粗体只影响已登记的 24 类。
      const m = seg.match(/^\*{0,2}([\u4e00-\u9fa5]{2,6})\*{0,2}\s*[:：]?\s*([\s\S]*)$/)
      const label = m?.[1] ?? ''
      const rawValue = m?.[2] ?? ''
      if (label && (HEAD_LABELS as readonly string[]).includes(label)) {
        labelSeen = true
        // 记账标签：值也是记账 → 整段丢，不看值
        if ((VALUE_IS_BOOKKEEPING as readonly string[]).includes(label)) continue
        // 标题类标签（功能名/复发类型）：剥开头的元数据簇（`[confirmed] [confidence:…]`）
        // 后保留值——实测「# 功能名 [confirmed] [confidence: 1.0 | hits: 1] #103. 信号池…」
        // 这种形态很多，不剥簇会把状态标记一起渲进注入。
        const rest = stripBookkeeping(rawValue)
        // 值在下一行（多行格式）或剥簇后为空 → 本行只是标签头，不产片段
        //（此前推入空串会占据 chosen[0]，把真正的首句事实挤出注入——#105 实测）。
        if (!rest) continue
        if (!isMetaValue(rest)) kept.push(rest)
        continue
      }
      // 裸行：多行格式的「值行」（`[confirmed] … #105. git push…`、`复盘/分析时适用`）、
      // 以及剥掉 `##` 后的真实标题。剥开头记账簇、丢记账值（与同线版 VALUE_IS_BOOKKEEPING
      // 同口径）；代价是行首的合法 `[…]` 也会被剥——语料里行首带簇几乎全是记账，可接受。
      const bare = stripBookkeeping(seg)
      if (!bare) { labelSeen = true; continue }
      if (isMetaValue(bare)) { labelSeen = true; continue }
      kept.push(bare)
    }
  }
  return { kept, labelSeen }
}

/** 按句切分（不改内容，只切）。 */
function sentences(text: string): string[] {
  const out: string[] = []
  let buf = ''
  for (const ch of text) {
    buf += ch
    if ('。！？；!?;'.includes(ch)) {
      out.push(buf.trim())
      buf = ''
    }
  }
  if (buf.trim()) out.push(buf.trim())
  return out.filter((s) => s.length > 0)
}

/** 截断到预算；若切掉了可引用编号，把编号补到末尾（采纳锚点不能丢）。 */
function fitBudget(text: string, budget: number, cites: string[]): string {
  if (text.length <= budget) return text
  let cut = text.slice(0, budget - 1).trimEnd()
  const missing = cites.filter((c) => !cut.includes(c))
  if (missing.length === 0) return `${cut}…`
  const suffix = `（${missing.slice(0, 2).join(' ')}）`
  if (budget - suffix.length - 2 < 20) return `${cut}…`
  cut = text.slice(0, budget - suffix.length - 1).trimEnd()
  return `${cut}…${suffix}`
}

/**
 * 从节点正文提取「第一句事实」。
 *
 * @param raw   节点正文（建议传 600 字窗口，抬头可能占 150+ 字）
 * @param budget 单条渲染预算（缺省 120，与 ITEM_MAX_CHARS 一致）
 */
export function factLineOf(raw: string, budget = 120): FactLine {
  const safeBudget = Number.isFinite(budget) && budget > 8 ? Math.floor(budget) : 120
  const flat = String(raw ?? '').replace(/\s+/g, ' ').trim()
  const fallbackText = (): string => {
    const t = flat.length > safeBudget ? `${flat.slice(0, safeBudget - 1).trimEnd()}…` : flat
    return t
  }

  const lines = clean(String(raw ?? ''))
  const facts: Fact[] = []
  let headRemoved = false
  for (const line of lines) {
    const { kept, labelSeen } = parseLine(line)
    if (labelSeen) headRemoved = true
    for (const piece of kept) {
      const headingOnly = /^[^\s。！？；]+$/.test(piece) && piece.length <= 30
      facts.push({ text: piece, headingOnly })
    }
  }

  // 优先「有内容的事实」，其次裸标题；都没有 → 回退原文（永不空）
  const substantive = facts.filter((f) => !f.headingOnly)
  const chosen = substantive.length ? substantive : facts
  if (!chosen.length) return { text: fallbackText(), headRemoved, fallback: true }

  // 拼 1–2 句：首句不足 40 字时并上第二条，避免「一句话没说完」
  const first = chosen[0]
  if (!first) return { text: fallbackText(), headRemoved, fallback: true }
  let text = sentences(first.text).slice(0, 2).join('')
  const second = chosen[1]
  if (text.replace(/[\s。！？；]/g, '').length < 40 && second) {
    text = `${sentences(first.text).slice(0, 2).join('')}；${sentences(second.text)[0] ?? ''}`
  }
  text = text.replace(/\s+/g, ' ').trim()
  if (text.replace(/[\s。！？；]/g, '').length < 12) {
    return { text: fallbackText(), headRemoved, fallback: true }
  }
  const cites = Array.from(new Set(text.match(CITE_RE) ?? []))
  return { text: fitBudget(text, safeBudget, cites), headRemoved, fallback: false }
}

/** 正文里出现的可引用编号（回执 `items[].cites` 与采纳接头器的锚点）。 */
export function citeTokens(raw: string): string[] {
  return Array.from(new Set(String(raw ?? '').match(CITE_RE) ?? []))
}