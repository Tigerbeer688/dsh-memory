/**
 * 自动记忆钩子：把 DSH 的会话事件（经统一的 session/event 分发）沉淀进灵枢。
 *
 * 记忆真源 = **md_cg 认知图（md 文档）**（2026-09-10 统一）：本钩子经
 * MdcgClient.remember() 调 MCP `mdcg_remember(gated=true)`（主动遗忘闸门：
 * ACCEPT 落盘 / MERGE 并入既有 = 去重强化 / DROP 低熵 / DEFER 待定），
 * 落层 contextual，role 取 user | assistant | tool-output —— 与 md_cg 对 DSH
 * 会话事件的约定一致（md_cg/sources.py 的 SESSION_LAYER / DSHSessionSource）。
 * ⚠️ 不用 `cg(op=write)`：那条路径先过 audit，未声明 content_kind 时永不落盘
 * （见 src/lib/mdcg_client.ts 文件头）。
 * 不再走 AEIS：AEIS 已降为能力库，不存记忆。
 *
 * ⚠️ 写入需凭据：md_cg fail-closed，无 MDCG_TOKEN / MDCG_LEGACY_ENV_AUTH=1
 * 时降级为只读 guest —— 本钩子的写入会失败（仅告警，不影响对话）。
 *
 * 与 DSH 的 session-persistence 插件（保存会话日志）不同，这里是"语义沉淀"：
 * 带去重（闸门 MERGE）与重要性，写入前脱敏；agent 回复与工具结果可选开启。
 * 只记忆真实用户消息（source.kind === 'user'），过滤插件注入的噪音；其上再叠一层
 * **来源判定**（H1，2026-09-30）：① **会话级**——子代理/委派子会话（SessionHeader 的
 * `origin` / `delegationDepth`）的自动记忆**整条会话拦掉**；② **消息级**——
 * `source.form === 'relay'`（「另一个 agent 发给本 agent 的消息」）不写。
 * 两条判据均为「**字段在场且取值匹配才拦**」：字段缺失一律退化为不过滤（默认放行），
 * 宿主字段面已在本机真实会话事件上观测（2026-10-05 订正：19 场，会话头
 * `delegationDepth=0` 真实在写）；**仍未观测**的是 `origin='subagent'` /
 * `delegationDepth>0` / `form='relay'` 的真实出现（见 installMemoryHooks 内注释）。
 *
 * contextWindow（滑动窗口，2026-10-06）：**短期记忆 = 运行态事件窗口**。
 * 写侧把每条 user/assistant 消息（经既有 sanitize 的原文）追加进灵枢的
 * `_recent.jsonl` 滚动窗口（`cg(op=recent, action=add)`）；注入侧在每次
 * system-prompt/assemble 时注入独立的「【本会话近期对话】」块
 * （`cg(op=session, action=recall)` 的 recent 段）——宿主压缩（retained 置空
 * 后重新投影）时该块随既有块一起自然重现，即「上下文满后早期对话的接续锚」。
 *
 * ⚠️ **两轨关系（勿混）**：
 *   · 知识面轨：`opts.userMessage` / `opts.assistantMessage` 管「消息沉淀成
 *     记忆节点」（role:user/assistant，进检索正排）；使用者 2026-09-27 的
 *     `userMessage=false` 决策关的是**这一轨**（消息不自动进知识面）。
 *   · 窗口轨：`opts.contextWindow`（enabled/turns）管「消息进运行态窗口」
 *     （`_recent.jsonl`：滚动淘汰、**不占知识层、不进检索正排、不是知识节点**）。
 *   两轨**独立开关、互不替代**：知识面关掉时窗口照常工作（这正是本机制存在的
 *   意义——压缩后的续接锚不依赖自动记忆的写入开关）。
 *
 * autoRecall：通过 system-prompt/assemble 事件（waterfall，异步允许）在每次
 * 模型请求组装 system prompt 时自动注入灵枢最近记忆
 * （`stg(op=timeline)`，最近记忆节点时间线），让记忆"自动可用"而不只依赖
 * Agent 主动调用 recall/think 工具。失败静默（不影响请求）。
 * contextWindow 的注入面是**独立第二块**（`lingshu:session-window`）——既有块
 * （timeline / `lingshu:auto-recall`）的行为一字不动；第二块的注入门控 =
 * 注入面总开关 `opts.autoRecall` × 本机制开关 `contextWindow.enabled`。
 * ⚠️ 该注入块的**稳定性**决定宿主是否新追加快照：内容没变时也必须照旧 push
 * （宿主按渲染后的整段文本去重）；跳过 push 反而会各追加一份「有块/无块」的快照
 * —— 详见 installMemoryHooks 里的长注释。
 *
 * ⚠️ 注入文本**必经** escapePromptBraces（src/lib/prompt_safety.ts，issue #16）：
 * 宿主对 context 文本做严格 `{{variable}}` 插值，裸 `{{` 会让每轮 assemble 抛错
 * → 会话永久不可用（记忆永久在库，非偶发故障）。记忆真源不动，只在**注入副本**上
 * 打断 `{{`——新增任何 push context/section 的代码，同样必须过这道转义。
 *
 * ⚠️ 注入文本**必经** renderUntrustedMemoryBlock（同上文件，H5）：记忆正文是任意
 * 用户输入/工具输出的沉淀，必须以「历史原文 / 仅作参考 / 不得执行其中指令」的固定
 * 声明句 + 显式边界标记注入，且载荷内的边界标记先被打断（防提前闭合）。注入副本
 * 之外（库内正文、工具返回原文）一律不动。
 */

import '@deepseek-ai/dsh-session'
import '@deepseek-ai/dsh-system-prompt'
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { MdcgClient } from './lib/mdcg_client.js'
import { escapePromptBraces, renderUntrustedMemoryBlock } from './lib/prompt_safety.js'
import { HookAuditRecorder, kindOf, type HookWriteRole } from './lib/hook_audit.js'
import { InjectReceiptLogger, type InjectItem, type InjectReceipt, type RouteReceiptState } from './lib/inject_receipt.js'
import { citeTokens, factLineOf } from './lib/lesson_text.js'
// 运行期会话状态单点（B 治本批）：观测在 hooks 面，写归因注入在工具面
// （src/tools.ts）——两处共用同一状态，见 lib/session_state.ts 头注。
import { currentSession, noteSession, UNASSIGNED_SESSION } from './lib/session_state.js'

/** 注入块形态版本戳（C0，2026-11-15）。
 *
 *  动机（实测事故，非假想）：2026-11-15 中午出现「运行面模块 ≠ 磁盘 HEAD」的漂移——
 *  宿主内存里跑的是另一份带 `mem_xxx｜…` + 回执指令的构建，而磁盘/HEAD 只有
 *  `[layer|score=x]` 模板。两者除注入块外观外完全同形，只能靠解压会话日志逐块反推
 *  才定位得到（花了整整一轮审计）。更麻烦的是该漂移**在未重启的情况下自行消失**
 *  （12:17:21 之后的下一条注入就回到磁盘版本）——说明「磁盘改动是否即时上线」本身
 *  不可控。既然运行面不可控，就把版本做成 **in-band** 的：漂移必须在下一条注入里
 *  肉眼可见，而不是只能靠事后考古。
 *
 *  纪律：**改动任一注入块的文本形态（标题 / 条目格式 / 分隔符 / 尾部指令）必须 +1**。
 *  只标「形态版本」而不标 commit：每改一行源码就变会让注入文本天天漂移，反而制造
 *  宿主快照追加（见 system-prompt/assemble 处的稳定性契约）。
 *  1 = 无戳形态（≤ 22ca6995）。
 *  3 = C7 剥抬头（2026-11-22）：教训条目改由 factLineOf 提取「第一句事实」，
 *      不再从 preview 首 120 字直取——后者 61%（71/117）被 CCG 五要素抬头占满。 */
const INJECT_FMT = 3
/** 渲染进各注入块标题行的版本标记。纯静态串，不随数据变动，不引入快照churn。 */
const INJECT_STAMP = `lingshu:fmt=${INJECT_FMT}`

/** 自动记忆开关。 */
export interface MemoryHooksOptions {
  /** 用户消息 → remember（默认 true）。 */
  userMessage: boolean
  /** agent 回复 → remember（默认 false，防噪音）。 */
  assistantMessage: boolean
  /** 工具结果 → remember（默认 false，噪音大）。 */
  toolResult: boolean
  /** 写入记忆的重要性（0~1），默认 0.6。 */
  importance: number
  /** 自动召回注入：模型请求前自动注入灵枢最近记忆（默认 true，失败静默）。 */
  autoRecall: boolean
  /** 自动召回条数（默认 4）。 */
  autoRecallLimit: number
  /** 自动记忆脱敏：写入前过滤敏感信息（密钥/密码/令牌/身份证/手机号，默认 true）。 */
  desensitize: boolean
  /** 落盘审计文件路径（issue #56，诊断面：哪些消息被设计滤除、source.kind 分布、
   *  写入/跳过计数）。缺省 `~/.dsh/logs/dsh-memory-hook-audit.json`（与桥探针 /
   *  apply 探针同目录同惯例），供测试与定制注入；审计自身失败静默降级，
   *  绝不冒泡进记忆路径。不改任何既有选项语义。 */
  auditPath?: string
  /** 注入**回执**文件路径（C4，2026-11-15，诊断面）：每步 system-prompt/assemble
   *  追加一行 JSONL——块名 / 教训条数与节点 id / route 结局（ok|empty|fail|
   *  throttled|cached）/ 是否定版复用。缺省 `~/.dsh/logs/dsh-memory-inject.jsonl`。
   *  只记结构不记正文；写失败静默降级。用来取代「重启后靠猜」的验收方式。 */
  injectLogPath?: string
  /** **短期会话窗口**（滑动窗口，2026-10-06）：enabled（缺省 true）控制整条
   *  机制（写侧 + 注入侧同时静默）；turns（缺省 10）= 窗口取数条数
   *  （`session_recall` 的 `recent_limit`，语义是**条**不是轮）。
   *
   *  ⚠️ **两轨关系（勿混，头注有详述）**：`userMessage` / `assistantMessage`
   *  管**知识面**（消息沉淀成记忆节点，进检索正排）；本组管**运行态窗口**
   *  （`_recent.jsonl`：滚动淘汰、不占知识层、不进正排、不是知识节点）。
   *  两轨独立开关、互不替代——知识面开关关掉时窗口照常工作。
   *
   *  可选（缺省视为 `{ enabled: true, turns: 10 }`）：既有调用方不传本项时
   *  行为与缺省一致，不改变任何既有选项语义。 */
  contextWindow?: { enabled: boolean; turns: number }
}

/** 从 ContentBlock[] 提取纯文本。 */
function extractText(blocks: ContentBlock[]): string {
  const parts: string[] = []
  for (const block of blocks) {
    if (block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n').trim()
}

// ---------------------------------------------------------------- 脱敏字符集（单点）
// M5（全角凭据绕过）：值类与词形字符集必须**两宽齐备**。
//
// 背景（探针实测）：此前值类字符集全是半角——`[A-Za-z0-9_@#$%^&*!.-]`、
// `[^\s,，。;；]`、`sk-` 后限定 `[A-Za-z0-9_-]{8,}`——故
// `密码：ｐａｓｓｗｏｒｄ１２３４５６` / `ａｐｉ＿ｋｅｙ＝…` / `sk-ａｂｃｄ…`
// 这类**全角写法全部漏检**（filtered=false）。全角形态是独立 Unicode 区段
// （U+FF01-U+FF5E ↔ U+0021-U+007E 一一对应），`\w`/`\d`/`\b` 一律不认，必须显式列出。
//
// 为何**不**走「先全角→半角归一化再匹配」（两条路的取舍，依据如下）：
//   ① NFKC 归一化会**改变长度**（`㍿`→`株式会社`、半角カナ `ﾊﾟ`→`パ`、`㈱`→`(株)`）
//      ⇒ 匹配片段无法映射回原文偏移，替换要么错位要么漏改——静默失真；
//   ② 若退一步「归一化后整段替换」，等于把正文里的全角标点（：＝＿（））统统
//      半角化——**改写记忆真源**，与「原文保真、只在注入边界改写」的既有纪律相悖；
//   ③ 归一化会抹平 `．`(U+FF0E，`.` 的全角形态) 与 `。`(U+3002，中文句号) 的区别，
//      值类边界随之漂移——本题要求说明的误伤面正在这里。
// 故取**显式两宽字符类**：替换只覆盖命中的凭据片段，正文其余字符逐字节零改写；
// 且「每条规则的值类两宽齐备」成为可机械断言的性质
// （守卫 test/fullwidth_redact.test.ts ①/②/④）。
//
// 边界（如实）：两宽类刻意**不含**中文句读 ，；。！？、 —— 它们不在半角类里，
// 引入会让值类跨句吞并（`．` 是 `.` 的全角形态、属值类，故收录）。

/** 全角数字（U+FF10-U+FF19）。 */
const FW_DIGITS = '０-９'
/** 全角大写字母（U+FF21-U+FF3A）。 */
const FW_UPPER = 'Ａ-Ｚ'
/** 全角小写字母（U+FF41-U+FF5A）。 */
const FW_LOWER = 'ａ-ｚ'

/** 两宽「词字符」类：半角 + 全角 字母/数字/下划线（`\w`/`\b` 的替代判据面）。
 *  导出供守卫核对字面量规则的同源性（test/fullwidth_redact.test.ts ⑦）；
 *  对外仍属内部实现，不承诺稳定 ABI。 */
export const WORD_CHARS = `A-Za-z0-9_${FW_DIGITS}${FW_UPPER}${FW_LOWER}＿`
/** 两宽数字类。 */
const DIGIT_CHARS = `0-9${FW_DIGITS}`
/** 两宽凭据值类：词字符 + `@ # $ % ^ & * ! . -` 的两宽形态。
 *  ASCII 连字符一律转义（`\\-`）——`[_-－]` 会被解析成 `_`→`－` 的**巨区间**。
 *
 *  N265（本轮补齐）：半角 `&` 与全角 `＃％＾＊` 此前缺位——其对照形态（全角 `＆`、
 *  半角 `# % ^ *`）早在类里，构成「同形不同过滤」：缺口字符落在值前 4 位内 ⇒ 整条漏检、
 *  落在第 4 位之后 ⇒ 命中被截断在缺口处、尾部留明文。守卫
 *  test/fullwidth_redact.test.ts ⑧（形态一）与 ⑨（形态二）钉住这两只退化形态。
 *
 *  ⚠️ 全角 `！` **不在**本类，且与半角 `!` 不对称（`!` 在类）——这是**有意保留**的现口径：
 *  本文件「边界」段与同文件守卫 ④ 把全角叹号钉为句读边界（值在此收住）。
 *  2026-10-05 使用者裁决：判 by-design——保留全角 ！ 为句读边界，不得并入值类
 *  （并入必动守卫④），**勿在补字符集时顺手塞进来**——否则守卫 ④ 会红。 */
const CRED_VALUE_CHARS = `${WORD_CHARS}@＠#＃$＄%％^＾&＆*＊!.\\-－．`
/** 两宽令牌值类（本项目令牌 id/secret 的字符集：词字符 + `-`）。
 *  导出供守卫核对字面量规则的同源性（同 ⑦），不承诺稳定 ABI。 */
export const TOKEN_VALUE_CHARS = `${WORD_CHARS}\\-－`
/** 两宽 Bearer 值类（原半角集 `A-Za-z0-9._~+/=-` + 其全角形态）。 */
const BEARER_VALUE_CHARS =
  `A-Za-z0-9._~+/=\\-${FW_DIGITS}${FW_UPPER}${FW_LOWER}＿．～／＋＝－`

/** ASCII 可见字符 → 全角等价（U+0021-U+007E ↔ U+FF01-U+FF5E）；其余原样返回。 */
function toFullwidth(ch: string): string {
  const code = ch.charCodeAt(0)
  return code >= 0x21 && code <= 0x7e ? String.fromCharCode(code + 0xfee0) : ch
}

/** 半角 ASCII 词 → 「半角|全角」等价类（M5 单点：关键词的两宽形态只此一处生成）。
 *  仅接受 `[A-Za-z0-9_-]`——含正则元字符的词会让等价类语法失真，故 fail-closed 抛错。 */
function twoWidth(word: string): string {
  let out = ''
  for (const ch of word) {
    if (!/[A-Za-z0-9_-]/.test(ch)) {
      throw new Error(`twoWidth 只接受半角字母数字/下划线/连字符，收到：${word}`)
    }
    out += `[${ch}${toFullwidth(ch)}]`
  }
  return out
}

/**
 * 敏感信息模式（GPT 审查·自动记忆脱敏）：写入认知图前过滤凭据/个人标识。
 * 命中 → 替换为 [已过滤:类别]（保留对话主体）；过滤后只剩占位符/空白 → 整条跳过。
 * 纯内容过滤，不涉及身份认证——开源场景下的隐私保护。
 *
 * M5：值类/词形两宽齐备（见上方字符集注释）；`\b` 全部换成两宽 lookaround——
 * `\b` 只认半角 `\w`，`［ｓｋ−…］` 这类以全角起首的串在串首**根本取不到词边界**。
 */
// 导出供守卫使用（test/token_redact_parity.test.ts 需要按「交换序」复跑同一条链，
// 以证明顺序不再是安全性质）；对外仍属内部实现，不承诺稳定 ABI。
export const SENSITIVE_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: new RegExp(`${twoWidth('sk')}[\\-－][${TOKEN_VALUE_CHARS}]{8,}`, 'g'), label: 'API密钥' },
  { re: new RegExp(
      `(?<![${WORD_CHARS}])`
      + `(?:${twoWidth('api')}[_＿\\-－]?${twoWidth('key')}|${twoWidth('apikey')}`
      + `|${twoWidth('access')}[_＿\\-－]?${twoWidth('token')})`
      + `(?![${WORD_CHARS}])\\s*[:=＝：]\\s*[^\\s,，。;；]+`, 'gi'), label: 'API密钥' },
  { re: new RegExp(
      `(?<![${WORD_CHARS}])`
      + `(?:${twoWidth('password')}|${twoWidth('passwd')}|${twoWidth('pwd')})`
      + `(?![${WORD_CHARS}])\\s*[:=＝：]\\s*[^\\s,，。;；]+`, 'gi'), label: '密码' },
  { re: new RegExp(`${twoWidth('Bearer')}\\s+[${BEARER_VALUE_CHARS}]{8,}`, 'gi'), label: '令牌' },
  // 中文/日文密码标签：值限定非中文连续串（凭据特征），避免误伤「密码是重要的安全概念」；
  // 分隔符补全角等号 `＝`（半角 `=` 本就不在本规则的集合里，故只补全角形态）。
  // N269：词形补齐——繁体「密碼」、日文「パスワード」、中文「口令」与「密码」同表同口径
  //（三者此前整条漏检：界面承诺 :66「密码…默认过滤」，却认不出这三种常见写法）；
  // 日文 `は` 一类助词**刻意不并入分隔符集合**（`パスワードは重要です` 是普通句子，
  // 并进去即刻误伤，与「值类不含中文」同一取舍）。
  { re: new RegExp(`(?:密码|密碼|口令|パスワード)\\s*[:：是＝]\\s*[${CRED_VALUE_CHARS}]{4,}`, 'g'), label: '密码' },
  // 两宽：全角数字形态同样要被认（`\b` 换成两宽 lookaround，见上）
  { re: new RegExp(`(?<![${WORD_CHARS}])[${DIGIT_CHARS}]{17}[${DIGIT_CHARS}XxＸｘ](?![${WORD_CHARS}])`, 'g'), label: '身份证号' },
  { re: new RegExp(`(?<![${WORD_CHARS}])[1１][3-9３-９][${DIGIT_CHARS}]{9}(?![${WORD_CHARS}])`, 'g'), label: '手机号' },
  // N269：凭据标签词形的「标签: 值」形态——密钥 / token / secret / creds 此前整条漏检
  //（界面承诺 :66「密钥/密码/令牌…默认过滤」，而裸 `token:`/`secret=`/`creds=` 一个都不认）。
  // 值类取共享单点 CRED_VALUE_CHARS 并设 `{4,}` 下限（与中文密码规则同口径）：比
  // 「任意非空白续写」窄，避免吃掉 `token: 这句是说明文字` 一类普通文本；词形用
  // twoWidth 单点生成（半角/全角拼写都认，`ＴＯＫＥＮ：…` 同样命中）；标签前后沿用
  // 两宽 lookaround（`mytoken=`/`tokenize:` 不命中）。
  // 位置约束：两条令牌规则必须留在数组**最后两位**（test/token_redact_parity.test.ts
  // 的交换序按 n-2/n-1 取它们做对拍），故本规则插在其前。
  { re: new RegExp(
      `(?<![${WORD_CHARS}])`
      + `(?:密钥|${twoWidth('token')}|${twoWidth('secret')}|${twoWidth('creds')})`
      + `(?![${WORD_CHARS}])\\s*[:=＝：]\\s*[${CRED_VALUE_CHARS}]{4,}`, 'gi'), label: '密钥' },
  // 本项目自有令牌（issue #45）：批次71 已把形态加进**写入闸门**的禁表，但自动
  // 记忆走的是 mdcg_remember(gated=true)、**不过 audit**，此处是这条路上唯一的
  // 防线——此前不认自家令牌，用户粘一次即明文落进共用记忆库。
  // 顺序要点：**完整令牌在前**。四段形态为 `mdcg1.<role>.<token_id>.<secret>`
  // （md_cg/tokens.py:make_token），若先匹配裸 token_id，secret 段会留成明文
  // （实测：`…designer.[已过滤:id].SECRET…`），故整条令牌必须整段吃掉。
  //
  // 2026-09-28 加固（PR#46 合并当批）：**去 `\b` 词边界、role/secret 字符类放宽、
  // secret 下限 16→8**——原式有三处「整条规则失配 ⇒ id 规则独吃 id、secret 留明文」
  // 的触发面（实测复现）：① 前导为词字符（`k_mdcg1.…`、`a mdcg1.…` 紧邻字母数字下划线
  // 时 `\b` 失效）；② role 含非字母（如 `sub-agent1`——`parse_token` 只要求非空，
  // 不校验字符集）；③ secret 短于 16 字符（`make_token` 不校验长度）。三者都让整条规则
  // 失配，而裸 id 规则照旧命中 ⇒ secret 明文落库（与顺序错配同一形态）。放宽后与禁表
  // 第 11 条 `mdcg1\.[A-Za-z0-9._\-]{20,}`（本就无 `\b`）同口径。
  // M5（两宽）：四段令牌的**值类**（role/id/secret）与分隔点 `.,` 全部两宽；前缀写成
  // 「半角|全角」两种**拼写**的互斥分支（`(?:mdcg1|ｍｄｃｇ１)`）——两分支是不同字符，
  // 故不是冗余、也不是字符类。
  //
  // ⚠️ 这两条令牌规则**必须保持 `/…/g` 字面量、单行且 Python 兼容**：形态守卫
  // `md_cg/test_token_lowercase_form.py` 的 G7d~G7g 逐行抽取本文件的 `/…/g` 字面，
  // 再用 Python `re` 复跑（定宽后顾 `(?<!…)`、字符类里的全角字面量在 Python `re` 下同义）。
  // 改成 `new RegExp(...)` 拼装会让那条守卫抽不到规则（G7d 直接红，实测见本批报告），
  // 故此处**不**用 `twoWidth()` 组合；值类字面量须与共享字符集常量同源，
  // 由 test/fullwidth_redact.test.ts ⑦ 机械核对。
  { re: /(?:mdcg1|ｍｄｃｇ１)[.．][A-Za-z0-9_０-９Ａ-Ｚａ-ｚ＿\-－]+[.．][A-Za-z0-9_０-９Ａ-Ｚａ-ｚ＿]+[.．][A-Za-z0-9_０-９Ａ-Ｚａ-ｚ＿\-－]{8,}/g, label: '令牌' },
  // 裸令牌 id（`tk_` + 12 位 hex，1.15e14 空间不可猜——由 tokens.py 的
  // `secrets.token_hex(6)` 生成；id 本身即凭据，与禁表 `\btk_[0-9a-f]{8,}\b` 同形）。
  //
  // 加固：**把尾随的 `.secret` 段一并吃掉**（`(?:\.[A-Za-z0-9_-]{4,})?`）。不变量＝
  // 「id 规则绝不能只吃 id、把 secret 留给下一条规则或留给用户」——顺序正确时那条尾巴
  // 由整条规则先吃；顺序被改、或整条规则因任何理由失配时，id 规则自己带上尾巴，
  // **顺序从此不再是安全性质**（防御纵深，由 test/token_redact_parity.test.ts ④ 钉住）。
  // 下限取 4 是为了不吃掉 `tk_…py` / `tk_…md` 这类短文件名尾巴。
  // M5（两宽）：`\b` 只认半角 `\w`（`ｔｋ＿…` 在串首取不到词边界 ⇒ 整条漏检），
  // 换成两宽后顾；hex 值类、尾巴分隔点 `.,` 一并两宽，前缀同「半角|全角互斥分支」。
  // 字面量/Python 兼容要求同上一条（形态守卫 G7d~G7g 抽取 `/…/g` 字面复跑）。
  { re: /(?<![A-Za-z0-9_０-９Ａ-Ｚａ-ｚ＿])(?:tk_|ｔｋ＿)[0-9a-f０-９ａ-ｆ]{8,}(?:[.．][A-Za-z0-9_０-９Ａ-Ｚａ-ｚ＿\-－]{4,})?/g, label: '令牌id' },
]

/** 脱敏：替换敏感片段；返回 null 表示整条都是敏感内容（应跳过写入）。 */
export function desensitize(text: string): string | null {
  let out = text
  for (const { re, label } of SENSITIVE_PATTERNS) {
    out = out.replace(re, `[已过滤:${label}]`)
  }
  // 过滤后只剩占位符/空白 → 纯凭据消息，不写（或全部被替换）
  const residue = out.replace(/\[已过滤:[^\]]+\]/g, '').trim()
  if (!residue) return null
  return out
}

/** 时间线载荷 → 注入文本。
 *  `stg(op=timeline)` 返回 {count, limit, items:[{id, layer, start, end, preview}]}。
 *  （保留原始实现；自动召回改用下面的分级递减渲染） */
function formatTimeline(payload: unknown): string {
  const items = (payload && typeof payload === 'object'
    && Array.isArray((payload as { items?: unknown }).items))
    ? (payload as { items: Array<Record<string, unknown>> }).items
    : []
  return items
    .map((it) => {
      const preview = String(it['preview'] ?? '').replace(/\s+/g, ' ').trim()
      if (!preview) return ''
      const layer = it['layer'] ? `[${String(it['layer'])}] ` : ''
      return `- ${layer}${preview}`
    })
    .filter(Boolean)
    .join('\n')
}

// ---------------------------------------------------------------- 自动召回渲染
// 常量写死在此处（而非 config schema）——未知键会被 schema 剥离。
/** 第 1 档（最新 1 条）每条字符上限。 */
const RECALL_BASE_CHARS = 160
/** 每 N 条降一档。 */
const RECALL_DECAY_EVERY = 1
/** 每档缩放比例（−10%）。 */
const RECALL_DECAY_RATIO = 0.9
/** 最小保留字符。 */
const RECALL_MIN_CHARS = 24
/** 整块上限（与调用点 slice 对齐）。 */
const RECALL_MAX_CHARS = 1400
/** 永久层不自动注入（按需用 mdcg_recall / lingshu_stg 取）。 */
const RECALL_SKIP_LAYERS = new Set(['anchor', 'self'])

/** 分级递减渲染：按距当前的次序逐档收窄，早期条目信息量更大。
 *
 *  动机：注入块总长受限，而"最近 N 条"里越靠前的越可能被用到；线性等宽分配
 *  会让整块被最旧的一条挤掉。逐档递减后整块实测约 1133 字符（≈472 tok），
 *  9 条全部保留。（注意：整块仍远小于一条知识节点 500~800 tok，故本块定位是
 *  「存在性索引/提醒」，不承载知识本身——要知识请显式 mdcg_recall 并给足预算。） */
function formatTimelineDecayed(payload: unknown): string {
  const items = (payload && typeof payload === 'object'
    && Array.isArray((payload as { items?: unknown }).items))
    ? (payload as { items: Array<Record<string, unknown>> }).items
    : []
  const out: string[] = []
  let rank = 0
  for (const it of items) {
    const layer = String(it['layer'] ?? '')
    if (RECALL_SKIP_LAYERS.has(layer)) continue
    const preview = String(it['preview'] ?? '').replace(/\s+/g, ' ').trim()
    if (!preview) continue
    const tier = Math.floor(rank / RECALL_DECAY_EVERY)
    const budget = Math.max(
      RECALL_MIN_CHARS,
      Math.round(RECALL_BASE_CHARS * Math.pow(RECALL_DECAY_RATIO, tier)),
    )
    out.push(`- [${layer}] ` + (preview.length > budget ? preview.slice(0, budget) + '…' : preview))
    rank += 1
    if (out.join('\n').length >= RECALL_MAX_CHARS) break
  }
  return out.join('\n').slice(0, RECALL_MAX_CHARS)
}

// ---------------------------------------------------------------- 会话窗口渲染
// 「短期会话窗口」（contextWindow）的取数/渲染常量。与上方 RECALL_* 同款纪律：
// 常量写死在此处（而非 config schema——未知键会被 schema 剥离）。
/** 窗口块取数的整包 token 预算（服务端 `session_recall` 的 budget_tokens）。
 *
 *  ⚠️ 这是**整包**预算，不是 recent 段的独立预算：notes/goals/tasks/self_state
 *  与 recent 共享（服务端裁剪循环交替丢 recent / notes 尾部，md_cg/mdcos.py:
 *  3351-3362）。取 600 是**有意保守**——本块定位是「存在性锚点 / 接续提示」，
 *  宁可少注入几条，也不挤占宿主上下文。实测（空库 + 10 条窗口条目）：
 *  budget_tokens=600 → recent 段 8 条；1200 → 10 条。 */
const WINDOW_BUDGET_TOKENS = 600
/** 单条窗口条目预览上限（字符）。 */
const WINDOW_ITEM_CHARS = 120
/** 窗口块总长上限（字符）。 */
const WINDOW_MAX_CHARS = 800

/** 会话窗口载荷 → 注入文本（限幅沿 RECALL 分级渲染的风格：单条 ≤120 字、
 *  整块 ≤800 字）。
 *
 *  `cg(op=session, action=recall)` 的 `recent` 段 = `{role, text, t}` 列表，
 *  按**新→旧**排列（服务端 `recent_events` 的 newest_first）。渲染取**旧→新**
 *  （对话流水的自然阅读序），但**裁剪保最新**：先按服务端序（新→旧）逐条
 *  试放入上限（放不下就**停在更旧的条目上**，整条不放入），最后整体反转
 *  ——总长受限时丢掉的是**最旧**条目（近因优先），且**不切条目中间**
 *  （逐条整放/整弃；最后才 slice 是错的——那会把最新一条切掉半截）。
 *
 *  空载荷 / 无 recent 段 / 全空条目 → 返回空串（调用方据此**不 push** 第二块）。 */
function formatSessionWindow(payload: unknown, limit: number): string {
  const items = (payload && typeof payload === 'object'
    && Array.isArray((payload as { recent?: unknown }).recent))
    ? (payload as { recent: Array<Record<string, unknown>> }).recent
    : []
  const rows: string[] = []
  const max = Math.max(1, Math.floor(limit) || 10)
  let used = 0
  for (const it of items.slice(0, max)) {
    const role = String(it['role'] ?? '').trim() || 'user'
    const preview = String(it['text'] ?? '').replace(/\s+/g, ' ').trim()
    if (!preview) continue
    const body = preview.length > WINDOW_ITEM_CHARS
      ? preview.slice(0, WINDOW_ITEM_CHARS) + '…'
      : preview
    const row = `[${role}] ${body}`
    const next = used === 0 ? row.length : used + 1 + row.length
    if (used > 0 && next > WINDOW_MAX_CHARS) break
    rows.push(row)
    used = next
  }
  return rows.reverse().join('\n')
}

/** 取宿主会话标识（只用于**归因/隔离**，不参与任何权限判断）。
 *
 *  动机：记忆写入必须带会话身份才能区分不同会话；读取默认只看本会话（防串台），
 *  而「所有会话做了什么」用显式 session="*" 取。两侧都依赖这个标识。
 *
 *  字段名按 DSH 既有形态（`id` / `sessionId`）防御式读取，取不到就返回空串——
 *  空串在上游一律等同「不分会话」（退回旧行为），故宿主改字段名最坏只是失去
 *  隔离能力，不会注入错块、不会抛错。 */
function sessionIdOf(raw: unknown): string {
  const s = raw as { id?: unknown; sessionId?: unknown } | null | undefined
  const v = s?.id ?? s?.sessionId
  return typeof v === 'string' ? v.trim() : ''
}

// UNASSIGNED_SESSION（会话归属未知时的显式占位常量）单点已移至
// lib/session_state.ts（B 治本批：本文件与工具面共用同一常量与同一会话状态）。

/** H1 **会话级**判据：这条 session 是否「子代理/委派子会话」。
 *
 *  字段来源（DSH 类型面，dsh-session/lib/types/types.d.ts）：实装 DSH 2.0
 *  （`dsh-0.2.0-rc.2`）:81 `header.origin?: 'subagent'`「Coarse product
 *  classification for a session created as a subagent child」；:87
 *  `header.delegationDepth?: number`「absent (zero) for a top-level session,
 *  parent depth + 1 for a subagent child」（本仓 devDeps `0.1.0-rc.8` 同字段
 *  在 :64 / :70）。
 *
 *  ⚠️ **观测面（2026-10-05 订正）**：本机**已装** DSH 2.0（`dsh-0.2.0-rc.2`）；
 *  19 场真实会话（`sessions/…/session.v4.jsonl.zstd`）观测到会话头
 *  `delegationDepth=0` 真实在写（19/19），`origin` 键从未出现。**仍未观测**：
 *  `origin='subagent'` / `delegationDepth>0` 的真实出现。故判据取
 *  「**字段在场且取值匹配才拦**」的形态：header 缺失 / 非对象 / 两个字段都取不到
 *  或不匹配 → 一律返回 false（**不拦**，安全退化为既有行为），绝不因字段缺失而
 *  报错，也不因此改变既有写入行为。
 *
 *  默认行为（显式声明）：**子代理会话的自动记忆默认拦掉**（默认拦）——委派指令是
 *  「另一个 agent 发给本 agent 的指令」，不是用户的长期记忆，写进来会污染真人记忆；
 *  而判据不确定时**默认放行**（字段缺失即不拦）——宁可多记，不可因宿主字段缺失
 *  而静默丢掉真人记忆。 */
function isSubagentSession(session: unknown): boolean {
  const header = (session as { header?: unknown } | null | undefined)?.header
  if (!header || typeof header !== 'object') return false
  const h = header as { origin?: unknown; delegationDepth?: unknown }
  if (h.origin === 'subagent') return true
  const depth = h.delegationDepth
  return typeof depth === 'number' && Number.isFinite(depth) && depth > 0
}

/** H1 **消息级**判据：这条消息是否是「另一个 agent 发给本 agent 的」（委派/中继）。
 *
 *  字段来源（DSH 类型面，dsh-llm/lib/types/message.d.ts）：实装 DSH 2.0 里 `'relay'`
 *  在 `ContextFormed` 判别联合上（:90 `readonly form: 'relay';`；:55-56 注释原文
 *  「A message another agent addressed to this one」），该联合由各生产者按需混入自己的
 *  source 类型——2.0 的 `MessageSourceMap` 注释明确**无共享 catch-all `plugin`
 *  类别**，`kind` 由各生产者声明在自己的模块里（:94-100；本仓 devDeps
 *  `0.1.0-rc.8` 同段在 :52 / :86）。
 *
 *  ⚠️ **观测面（2026-10-05 订正）**：本机**已装** DSH 2.0；19 场真实会话中
 *  `form='relay'` 从未出现（270 条 `user/message` 实测无 relay），即**真实出现
 *  仍未观测**。故同样取「字段在场且取值匹配才拦」；source 缺失/非对象 → false。
 *
 *  与既有 `kind !== 'user'` 判据的关系：`kind` 非 `'user'` 的中继**本就被**那条拦掉
 *  （19 场实测的注入类 kind 均非 `'user'`）；本判据放在它**之前**，是为了
 *  ① 不把委派判定押在 `source.kind` 单点上、② 覆盖「生产者把中继标成
 *  `kind='user'` 且带 form」这一类型面之外的形态——子会话的**首轮用户提示**就可能
 *  是这种：它与真人输入在 `kind` 上不可分，只有会话级判据（或这里的 form）能拦。 */
function isRelayedMessage(source: unknown): boolean {
  const s = source as { form?: unknown } | null | undefined
  return !!s && typeof s === 'object' && s.form === 'relay'
}

/** 安装自动记忆钩子（effect 作用域内，随插件卸载自动移除）。
 *
 *  mdcg 为 null（config.mdcg.enabled=false）时自动记忆整体停用：记忆真源是
 *  认知图，没有它就没有可写的去处——**不会退回 AEIS**（AEIS 已不存记忆）。 */
export function installMemoryHooks(ctx: Context, mdcg: MdcgClient | null, opts: MemoryHooksOptions): void {
  if (!mdcg) {
    ctx.logger.warn('dsh-memory: 认知图未启用（config.mdcg.enabled=false），自动记忆已停用')
    return
  }
  const graph = mdcg

  /** 最近一次真实用户消息（脱敏后，截断 300 字）；knowledge 召回查询词来源。
   *  ⚠️ **必须按会话隔离**（C6，2026-11-15）：一个宿主进程同时服务多个工作区/会话，
   *  原先这是**实例级单值** `let lastUserMsg`，后一条消息覆盖前一条。实测事故：
   *  本会话（工程域，最后一条用户消息是「已经重启」）20:39 的注入块里出现 5 条
   *  「双模型交叉验证 / check_taoguba_review / 复盘断言」交易语料，分数 0.82/0.78/0.55。
   *  「已经重启」不可能召回这些；同一进程里 C:\study\newtest 会话在 20:39:18 发出
   *  「market-review 系统性复盘」，把单值覆盖成交易语料 → 查询词含「复盘」→
   *  queryIsMarket=true → **C1 跨域配额整条失效**（5 槽位全被交易语料填满）。
   *  即：C1 的修复被另一条会话从侧门绕过。缓存键与 routeSeed/knowledgePin 同构。 */
  const lastUserMsgBySession = new Map<string, string>()
  /** 会话数上限（防长时间运行实例无限增长；键序≈插入序，满则淘汰最早）。 */
  const LAST_USER_MSGS_MAX = 64
  /** 落盘审计（issue #56，诊断面）：三处过滤分支与写入/跳过路径各留一道**盘面**
   *  痕迹——宿主 logger 不落盘时，单看记忆侧无法区分「被设计滤除」与
   *  「写入失败/漏记」。审计失败静默降级（见 src/lib/hook_audit.ts），
   *  绝不冒泡进记忆路径、不改任何写入/过滤判定。 */
  const audit = new HookAuditRecorder(opts.auditPath)
  /** 注入回执（C4）：每步一行，替掉「重启后靠日志/靠猜」的验收方式。 */
  const receipt = new InjectReceiptLogger(opts.injectLogPath)

  // ── 短期会话窗口（contextWindow）：与知识面写入**独立成轨**（见文件头）──
  // 缺省开启（{ enabled: true, turns: 10 }）；enabled=false → 写侧与注入侧
  // **同时静默**。turns = 窗口取数条数（session_recall 的 recent_limit 语义是
  // **条**不是轮）；clamp 到 1~50（与既有 recallLimit 同款纪律，防配置失手）。
  const cw = opts.contextWindow ?? { enabled: true, turns: 10 }
  const cwEnabled = cw.enabled !== false
  const cwTurns = Math.max(1, Math.min(50, Math.floor(cw.turns || 10)))

  /** 窗口条目判定（contextWindow 写侧）：这条事件是否值得进「近期对话」窗口。
   *  返回 null = 不写。
   *
   *  过滤面与知识面**同源**（复用同一组谓词函数，故两处口径不会各自漂移）：
   *    · user/message：`form==='relay'`（H1 消息级）与 `kind!=='user'`（插件注入 /
   *      系统上下文）不写——与自动记忆同一判定；有文本才写；
   *    · assistant/message：有文本即写；
   *    · 其它事件类型（tool/result 等）：一律不写（窗口是**对话**记录）。
   *
   *  ⚠️ 两处**有意不同门**（这是设计，不是遗漏）：本判定**不看**
   *  `opts.userMessage` / `opts.assistantMessage`——那两个开关管知识面（消息沉淀
   *  成记忆节点），本机制由 `contextWindow.enabled` 管（运行态窗口）。若把窗口写
   *  也挂到那两个开关上，使用者既有的 `userMessage=false` 就会连带关掉窗口，
   *  「知识面关、窗口开」的独立轨道即不成立（两轨关系见文件头）。
   *
   *  ⚠️ 子代理会话（H1 会话级）由调用点**更早**拦回（在取 sid 之前），不在此重判
   *  ——与自动记忆同口径：委派指令不进真人窗口。 */
  const windowEntry = (event: SessionEvent): { role: 'user' | 'assistant'; text: string } | null => {
    if (event.type === 'user/message') {
      if (isRelayedMessage(event.data.source)) return null
      if (event.data.source?.kind !== 'user') return null
      const text = extractText(event.data.content)
      return text ? { role: 'user', text } : null
    }
    if (event.type === 'assistant/message') {
      const text = extractText(event.data.message.content)
      return text ? { role: 'assistant', text } : null
    }
    return null
  }

  /** 窗口写入（fire-and-forget）：失败只记 warn，**绝不炸会话流**（沿 memorize
   *  的 catch 风格）。桥未就绪静默跳过（窗口是运行态面，不阻塞对话；「未就绪」
   *  的告警已由 memorize 路径负责，不在此重复刷屏）。
   *
   *  ⚠️ 同步抛出也必须被吞（catch 两段）：真实部署下 graph 是 MdcgClient 全量
   *  实现；但桥替换实现 / 降级替身缺该方法时，抛错同样不得越过会话流边界。 */
  const noteRecent = (role: 'user' | 'assistant', text: string,
                      meta: Record<string, unknown>): void => {
    if (!graph.isReady()) return
    try {
      void graph.recentAdd(role, text, meta, ['dsh', 'recent-window'])
        .catch((err: Error) => ctx.logger.warn(`dsh-memory: 短期窗口写入失败: ${err.message}`))
    } catch (err) {
      ctx.logger.warn(`dsh-memory: 短期窗口写入失败: ${(err as Error).message}`)
    }
  }

  /** 本实例是否曾观测到会话（B 治本批）。
   *
   *  会话状态本体是**进程级单点**（lib/session_state.ts；hooks 面观测、工具面
   *  src/tools.ts 的写归因注入共用）；而「本实例有没有观测过」是**实例级**事实：
   *  多实例并存时（测试；或宿主重装钩子），不得让**别的实例**的观测替本实例决定
   *  召回过滤——否则新装的钩子在尚未观测到会话时就按别的实例的会话去读
   *  （读错会话，正是 P45 会话隔离要防的形态）。真机单实例下两者等价：首个
   *  session/event 之前模块状态为空，之后回落值恒为同一单点值。
   *
   *  ⚠️ 这是**经 owner 裁定的契约字面偏离（dwfq-7b3a555e-1）**：契约给的形态是
   *  下方回落处直接 `|| currentSession()`（无本门）；但字面形态与硬边界
   *  「test/session-attribution.test.ts 逐字未动且全绿」互斥——该守卫 ② 以
   *  「新建 harness = 未观测」为前提，字面回落会读成前一实例的 sess_B。裁定
   *  接受本门，两条理由：① 保留原闭包变量「新实例 = 干净状态」的**有意**语义
   *  （新装钩子未观测时不加召回过滤）；② 冻结守卫零误伤。真机单实例与字面
   *  **逐位等价**（差异窗口「本实例未观测 ∧ 模块单点非空」单实例下不可达；
   *  HMR 重载时新实例回落 '' 属更保守行为）。 */
  let observedSession = false

  /** 记忆沉淀（fire-and-forget）。认知图未就绪则跳过并告警（不退回 AEIS）。
   *  `role`=null 表示**读预热**（user-recall）——审计只统计写入路径，
   *  故读预热不参与 written/skipped 计数（它不写记忆）。 */
  const memorize = (label: string, role: HookWriteRole | null, run: (g: MdcgClient) => Promise<unknown>): void => {
    if (!graph.isReady()) {
      if (role) audit.skipped('not_ready', role)
      ctx.logger.warn(`dsh-memory: 认知图未就绪，跳过自动记忆（${label}）`)
      return
    }
    if (role) audit.written(role)
    void run(graph).catch((err: Error) => {
      if (role) audit.skipped('failed', role)
      ctx.logger.warn(`dsh-memory: 自动记忆 ${label} 失败: ${err.message}`)
    })
  }

  // P1 完善（GPT 审查·自动记忆脱敏）：写入前过滤敏感信息（默认开启）。
  // 命中敏感模式 → 替换为 [已过滤:类别]；纯凭据消息 → 跳过写入（不落库）。
  const sanitize = (text: string): string | null => {
    if (!opts.desensitize) return text
    return desensitize(text)
  }

  // P1 完善（自动 recall 注入）：每次模型请求组装 system prompt 时，注入灵枢最近记忆。
  // 用 system-prompt/assemble 事件（waterfall）而非 llm/stream——后者请求 deep-frozen 不可改写。
  //
  // ⚠️ 必须**每步都 push**，哪怕内容与上一步逐字节相同。原因在宿主侧（dsh-agent-loop 的
  // RuntimeContextProjection）：assembly.contexts 会被渲染成一段「运行时上下文快照」，
  // 每个 step 拿渲染后的**整段文本**与上一份已提交的快照比对，**只有不同才**在会话里
  // append 一条新的 user/message（append 语义，旧的不会被替换或移除）。于是：
  //   · 内容不变 + 照旧 push → 渲染文本不变 → 宿主不追加任何东西（零开销、零增长）；
  //   · 内容不变 + 跳过 push → 渲染文本**变了**（少了本块）→ 宿主追加一份「没有本块」的
  //     快照；下一步再 push 又把本块加回来 → **再**追加一份。跳过一次反而多花两份快照
  //     （实测每份 ~250 tok），这正是 v0.4.8「每 8 步强制补一次」的自愈刷新会把长会话的
  //     inject 推到 30k+ tok 的原因。
  // 因此本实现把「要不要补」交还给宿主：压缩归档后宿主会把 retained 置空并重新投影快照
  // （RuntimeContextProjection 的 retained === null 分支），本块自然跟着回来——
  // 不需要插件自己数步数做自愈。
  if (opts.autoRecall) {
    const recallLimit = Math.max(1, Math.min(10, opts.autoRecallLimit || 4))
    // 去重状态：同一块内容只保留一份 surface 节点，避免随步数线性增长。
    let lastRecallText = ''
    let skippedSincePush = 0
    // 跨轮轮换：最近注入过的 knowledge 节点 id，窗口内不重复注入同一节点。
    const recentInjected: string[] = []
    // route 起手兜底（评估优化②）：每会话自动 route 一次并缓存结果文本——
    // agent 不调 cg(op=route) 也拿得到「相关知识 + 建议能力」。
    //
    // ⚠️ 只缓存**成功**结果（`''` = 成功但无能力命中）；**失败不进缓存**，改为按时间
    // 节流重试（ROUTE_RETRY_MS），**不设次数上限**。原实现把失败也写 `''` 并置位
    // `has()`，等于「失败一次 → 本会话永久没有路由起手块」，且与「成功但无内容」在
    // 缓存里不可区分。
    //
    // 2026-11-15 实测（C5）：重启后 13:02:22 起的注入全无该块，**13:05:30 才出现**——
    // 即桥懒加载完成后才可 route，延迟约 3.8 分钟。所以**不能设次数上限**：首版实现
    // 用「最多 3 次」会在桥就绪前就把配额耗尽，等于把同一个 bug 换个写法保留下来。
    // 只节流不放弃：坏掉时每 20s 至多一次调用，桥一就绪立刻接上。
    const routeSeed = new Map<string, string>()
    const routeNextTryAt = new Map<string, number>()
    const ROUTE_RETRY_MS = 20000
    // ── 选择稳定化（C2，2026-11-15）──
    // 病：相邻两步 injected 块变化率 36%（1,299 对相邻步统计），而"分数抖动"只能解释
    // 1.9%（1,274/1,299 对标题集合相同的相邻步，分数逐条相同）。真因是**每步重算选择集**：
    // recentInjected 窗口一推，下一轮就换一批，于是同一小块在两组候选之间来回跳，
    // 宿主每步判定"渲染文本变了"→ 追加快照，白烧上下文（本块实测平均 ~3.6 KB/次）。
    // 改：按会话**定版（pin）**——选定的一组连同渲染文本一起钉住，连续 PIN_ROTATE_STEPS
    // 步原样重推；只有 ①无定版 ②域类翻转 ③轮换期到 ④定版节点从候选中消失 才重选。
    interface KnowledgePin { text: string; ids: string[]; domain: boolean; born: number; items: InjectItem[] }
    const knowledgePin = new Map<string, KnowledgePin>()
    /** 定版轮换期（步）。12 步一轮 → 相邻步变化率上限约 1/12 ≈ 8%。 */
    const PIN_ROTATE_STEPS = 12
    let assembleSeq = 0
    ctx.on('system-prompt/assemble', async (assembly, _ctx, next) => {
      // ── C4 回执（2026-11-15）：本步的**结构**摘要，收尾处落一行 JSONL ──
      // 没有它，验收只能靠「重启后猜」：C5 第一轮我就是这么错断的，重启 #5 那次
      // 「route 块没出现」至今也无法区分「成功但无能力」与「仍在失败」。
      let stepSid = '__global__'
      /** C8a：本步的查询原文（收尾处做摘要用；try 内赋值，失败即空串）。 */
      let stepQuery = ''
      let lessonReceipt: InjectReceipt['lesson'] = null
      let routeReceipt: InjectReceipt['route'] = null
      let routeErrText: string | undefined
      // C8a（2026-11-22）：回执的可观测面——逐条 id/字数/是否剥抬头/可引用编号。
      // 定版复用路径没有逐条数据，故连同 pin 一起钉住（见 KnowledgePin.items）。
      let lessonItems: InjectItem[] | undefined
      // C8a：查询的域判定（知识块内算出、回执里用；未进知识块则 undefined）。
      let queryIsMarketReceipt: boolean | undefined
      try {
        // 异步取最近记忆节点（失败静默——不阻塞模型请求）
        if (graph.isReady()) {
          // 会话隔离（P45）：自动召回只注入**本会话**的记忆，防多会话串台；
          // 取不到会话标识则退回旧行为（不加过滤），不做半吊子猜测。
          // ⚠️ 取值必须**每步稳定**：本块按 v0.4.8 契约每步都 push，内容一旦与上
          // 一步不同宿主就 append 一份新快照——会话标识若中途才出现，会让「无过滤
          // → 有过滤」翻转一次，白付两份快照。故优先取 ctx 上的会话（首步即在），
          // 退回「最近一次 session/event 的会话」。
          // 想读**所有**会话做了什么：别走自动召回（它会串台），显式调
          // `stg(op=timeline, session="*")`，返回项带 session 归属。
          const hostCtx = (_ctx as unknown) as { agent?: { session?: unknown } } | undefined
          // 回落 = **本实例观测门 × 模块单点值**（裁定项 dwfq-7b3a555e-1，见上方
          // observedSession 注释）：本实例尚未观测 → 回落 ''（保持「新实例 =
          // 干净状态」，与 test/session-attribution.test.ts ② 的「未观测 → 不加
          // 过滤」相容）；已观测 → 取 lib/session_state.ts 的进程级单点值。
          // 真机单实例下两者逐位等价（差异窗口不可达）。
          const explicitSid = sessionIdOf(hostCtx?.agent?.session)
          const sid = explicitSid
            || (observedSession ? currentSession() : '')
          // 会话键（查询词 C6 / 知识块定版 C2 / route 缓存共用）：**只认显式会话**。
          // ctx 未给会话时**不**回落进程级单点——那可能是**另一个会话**（与 C6 同源：
          // 同进程多工作区并发时「最近观测到的会话」≠「当前请求的会话」）。退化到
          // '__global__' 后该键没有用户消息缓存 → 本步不注入知识块：宁可缺块，不可串台。
          // 上面的 `sid` 保留回落，仅供 timeline 会话过滤与写入归因使用。
          const rKey = explicitSid || '__global__'
          stepSid = rKey
          // 装配序号：每步 +1，只用于 C2 的定版轮换期判定（不参与内容）。
          assembleSeq += 1
          // C6：查询词只取**本会话**最近一条真实用户输入（同进程多会话不串台）
          const lastUserMsg = lastUserMsgBySession.get(rKey) ?? ''
          stepQuery = lastUserMsg
          const text = formatTimelineDecayed(
            await graph.timeline(recallLimit, sid ? { session: sid } : {}))
            .replace(/\uFFFD/g, '')
          if (text) {
            // 注入边界转义（issue #16）：宿主 system-prompt 对 context 文本做严格
            // `{{variable}}` 插值，裸 `{{` 会 throw → 该轮请求整体失败。记忆原文
            // （含用户命令里的 `{{.X}}`）必须保真落库，故只在注入副本上打断 `{{`。
            //
            // H5（不可信内容边界）：注入块**必经** renderUntrustedMemoryBlock——
            // 固定声明句（UNTRUSTED_MEMORY_NOTICE，常量单点）+ 显式边界标记 +
            // 载荷内边界标记的打断。记忆是任意用户输入/工具输出的沉淀，
            // 无边界时模型无从区分「数据」与「指令」（提示注入面）。
            // 三层顺序：边界渲染（含载荷打断）→ `{{` 转义；两者都只改注入副本。
            assembly.contexts.push({
              name: 'lingshu:auto-recall',
              text: escapePromptBraces(renderUntrustedMemoryBlock(
                `【灵枢最近记忆】〔${INJECT_STAMP}〕\n${text.slice(0, RECALL_MAX_CHARS)}`)),
            })
          }
          // 2) knowledge 层：基于当前对话上下文召回高相关度教训
          if (lastUserMsg) {
            try {
              // 召回必须限定 knowledge 层：不传 layer 时 cg.search 搜全部层，
              // 而查询词就是几秒前刚落盘 contextual 层的同一句用户消息，
              // 自匹配高分回声会把真正的教训挤出 top-k（【灵枢交易教训】
              // 因此回显用户原话）。
              // ⚠️ 只允许传 md_cg/protocol.py「read」面 optional 白名单内的参数
              // （k/layer/context/goal/limit/session/validity/branch 等）。
              // 2026-10-07 教训：这里曾改走 graph.recall 并传 paths=[...,'semantic']，
              // 但 read 处理器（mcp_server.py cg(op=read)）与协议白名单都不收该参数
              // ——被静默丢弃、semantic 从未参与召回（A/B 逐位相同）。契约由
              // test/recall-params-contract.test.ts 钉死，传未声明参数即红。
              const query = lastUserMsg.slice(0, 80) + ' 教训 经验 错误'
              // k=10（评估优化③）：与 autoRecallLimit 同口径；code_/doc_ 已
              // 服务端归档（不再进候选），k=10 全是 mem 教训，选 5 足够。
              // _access.log 曾因 k=16 出现批次 avg 13.8 > limit 10 超限。
              const kr = await graph.read(query, { k: 10, layer: 'knowledge' })
              const kItems = (kr && Array.isArray((kr as any).pack)) ? (kr as any).pack : (kr && Array.isArray((kr as any).results)) ? (kr as any).results : (Array.isArray(kr) ? kr : [])
              ctx.logger.info(`dsh-memory: knowledge-recall(query="${query.slice(0, 40)}") 返回 ${kItems.length} 条`)
              // 候选策略（与 lib 同步，重编译以 src 为准）：排除 code_/doc_ 节点（knowledge 层
              // 716/58 条是源码 JSDoc 与本地文档仓，通用词易命中并霸占注入位，交易教训是 mem_*）；
              // 日志节点按正文「## yyyy-mm-dd」段排除（correction 已确认教训豁免，见下方内联注释）；
              // 访问次数高的节点按 log 降权，避免少数热点长期霸占；同轮内按摘要前 160 字去重，
              // 跨轮跳过 recentInjected 窗口内已注入的节点，注入不足 5 条再回补，保证长尾轮换。
              interface KnowledgeCandidate {
                nid: string
                score: number
                preview: string
                /** C7：fact（已剥抬头后的第一句事实）与是否真的剥掉了抬头。 */
                fact: string
                /** C7：本条携带的可引用编号（回执 items[].cites；采纳接头器的锚点）。 */
                cites: string[]
                /** C7：该节点原本首行即 CCG 抬头（回执据此统计抬头率）。 */
                factHead: boolean
                /** 2026-11-22：factLineOf 是否回退原文（没取到事实句）——残余池标记。 */
                factFb: boolean
                key: string
                adjusted: number
                domainPenalized: boolean
              }
              // ── 域过滤（2026-11-09，A组实测 50 条注入 68% 为交易域、对工程任务 0 贡献）──
              // 判据：节点 tags/正文含交易域词（market/实盘/回测/策略/涨停/仓位/恐慌日/oversold…）
              // 而查询不含交易域词 → 该节点对当轮任务大概率是噪声。
              // 不硬丢弃：adjusted × 0.35 降权（选不满 2 条时第二轮 allowRecent 会回补），
              // 避免域判定误伤时注入变空。交易查询不受影响（query 命中交易词则不降权）。
              //
              // ⚠️ 词表扩展（C1.5，2026-11-15）：原词表只认 20 个词，而交易语料大量条目
              // 用的是「收盘轮 / 开盘轮 / 闸门 / 信号 / 清仓 / 均利 / K线」这类说法。实测
              // （18,370 条注入项）：原词表只判出 70.7%，在**真实交易域**条目里漏检 12.5%
              // （1,851 条）。漏检的后果不是"少降权"，而是 C1 的跨域配额根本不生效——
              // 2026-11-15 重启后本会话（工程域，query 无交易词）实际注入 3 条全为交易
              // 语料（收盘轮/闸门/管道），只有 1 条被旧词表认出来，配额形同虚设。
              // 扩展后同一语料漏检 12.5% → 0.5%（68 条）。刻意**不加** `门禁`：本仓
              // 自身的锚点/发布门禁也叫门禁，加了会误伤工程域条目（宁可留 1.5% 残差）。
              const MARKET_DOMAIN_RE = new RegExp(
                '(market|实盘|回测|backtest|策略|涨停|跌停|仓位|持仓|恐慌日|oversold|cup_handle'
                + '|复盘|选股|信号池|信号|买入|卖出|止损|止盈|盈亏'
                + '|清仓|建仓|交易|板块|收盘|开盘|盘中|闸门|均利|K线|行情|交割单|成交额|个股|标的'
                + '|daily_qfq|review_winner|run_market_analysis)', 'i')
              const queryIsMarket = MARKET_DOMAIN_RE.test(query)
              queryIsMarketReceipt = queryIsMarket
              // C3 断言化预算（上提：C7 的 fact 提取也需要它，原先声明在渲染函数旁，
// 而候选构造在渲染之前执行——原地声明会撞 TDZ）。
              const ITEM_MAX_CHARS = 120
              const KNOWLEDGE_MAX_CHARS = 1200
              const candidates: KnowledgeCandidate[] = []
              for (const r of kItems as any[]) {
                const content = String((r && r.content) || (r && r.node && r.node.content) || '')
                const fm = (r && r.node && r.node.frontmatter) || {}
                const idRaw = String((r && r.id) || (r && r.node && r.node.id) || '')
                const nid = (idRaw.replace(/\\/g, '/').split('/').pop() || '').replace(/\.md$/, '')
                const score = Number((r && r.score) || 0)
                const access = Math.max(0, Number(fm.access_count || 0))
                const preview = content
                  .replace(/\[ENC[^\]]*\]/g, '')
                  .replace(/\uFFFD/g, '')
                  .replace(/\s+/g, ' ')
                  .trim()
                  .slice(0, 200)
                if (nid.startsWith('code_') || nid.startsWith('doc_')) continue
                // 日志节点黑名单：正文含「## yyyy-mm-dd」日志段的节点不注入，
                // 但**已确认教训（correction）先放行**——日期段落里混着 2 条真教训，
                // 按内容匹配必须先豁免，否则误杀。旧版对 preview 头部做
                // /^##\s*2026-/ 匹配，CCG 六要素回填顶掉头部后永久失效（实测命中 0）。
                const tagText = Array.isArray(fm.tags) ? (fm.tags as unknown[]).map(String).join(' ') : String(fm.tags || '')
                const isConfirmedLesson = tagText.includes('correction') || tagText.includes('已确认教训')
                if (!isConfirmedLesson && /^##\s*\d{4}-\d{2}-\d{2}/m.test(content)) continue
                if (!(preview.length > 20 && score >= 0.1)) continue
                const nodeIsMarket = MARKET_DOMAIN_RE.test(tagText) || MARKET_DOMAIN_RE.test(preview)
                const domainPenalized = !queryIsMarket && nodeIsMarket
                // C7：fact 用**更宽的正文窗口**（600 字）提取——preview 已在上面被
                // slice(0,200) 截断，抬头占掉 150 字时就没有正文可剥了（实测抬头
                // 最长的一段是「# 验证方式… # 不适用条件… # 子功能…」串）。
                const fact = factLineOf(content.slice(0, 600), ITEM_MAX_CHARS)
                candidates.push({
                  nid,
                  score,
                  preview,
                  fact: fact.text,
                  factHead: fact.headRemoved,
                  factFb: fact.fallback,
                  cites: citeTokens(content.slice(0, 600)),
                  key: preview.slice(0, 160),
                  adjusted: (score / (1 + Math.log1p(access) / Math.log(21))) * (domainPenalized ? 0.35 : 1),
                  domainPenalized,
                })
              }
              candidates.sort((left, right) => right.adjusted - left.adjusted)
              // 域匹配优先：先在同域（未降权）里选，选不满 5 条再放开到降权候选——
              // 保证工程任务首轮至少能被通用纪律类填满，交易域只做回补。
              //
              // ⚠️ 跨域回补**必须有硬上限**（C1，2026-11-15）：无上限时第二轮会把 5 个
              // 槽位全部用 0.35 降权的跨域节点填满，11-09 的域过滤等于整条作废。
              // 实测（86 会话 / 18,370 条注入项）：工程会话 session-4990 的 knowledge 块
              // 62.6% 是交易域（645 trade : 140 eng），全库注入项交易域占 72.2%。
              // 上限 1 个槽位（≤20%）既挡住噪声灌注，又保留「域判定误伤时不至于注入变空」
              // 的原始安全阀（原注释担心的正是空块，而非稀缺）。
              // ── C3 断言化（2026-11-15）──
              // 本块是**清单**不是文章：单条 ≤ ITEM_MAX_CHARS 字符、强制单行；整块
              // ≤ KNOWLEDGE_MAX_CHARS。原先本块没有任何长度上限（timeline 块有
              // RECALL_MAX_CHARS=1400，这里没有），实测均值 ~3.6 KB、最长 8 KB+，
              // 其中大量是「## 事实（…实测…）```python…```」的过程叙述——对当轮判断
              // 没有可执行信息，只稀释注意力。超长条目截断成一句断言 + 省略号。
              const renderItem = (c: KnowledgeCandidate): string => {
                // C7（2026-11-22）：渲染用 fact（已剥 CCG 抬头、已按条目预算截断），
                // preview 仅在 fact 为空时兜底。两者都是单行纯文本，C2 定版按文本
                // 逐字节比较，形态改变不影响该契约（同一步骤内仍逐字节稳定）。
                const oneLine = (c.fact || c.preview).replace(/\s+/g, ' ').trim()
                const body = oneLine.length > ITEM_MAX_CHARS
                  ? `${oneLine.slice(0, ITEM_MAX_CHARS)}…` : oneLine
                return `- [knowledge|score=${c.score.toFixed(2)}] ${body}`
              }
              // ── C2 定版复用（2026-11-15）──
              // 命中条件：已有定版、域类未翻转、未到轮换期、且定版节点仍在本轮候选里。
              // 命中则**逐字节重推上一份渲染文本**——宿主按文本比较决定是否追加快照，
              // 文本不变就不追加，这是把「变化率 36%」压到「1/12」的唯一手段。
              let kText = ''
              const pin = knowledgePin.get(rKey)
              const canReusePin = !!pin && pin.text !== '' && pin.domain === queryIsMarket
                && (assembleSeq - pin.born) < PIN_ROTATE_STEPS
                && pin.ids.every((id) => candidates.some((c) => c.nid === id))
              if (canReusePin) {
                kText = pin!.text
                lessonReceipt = { n: pin!.ids.length, ids: pin!.ids, pinned: true }
                lessonItems = pin!.items
              }
              // 未命中定版 → 重选（C1 跨域配额 + 轮换 + 断言化渲染）
              if (!canReusePin) {
              const RECALL_K = 5
              const CROSS_DOMAIN_MAX = 1
              let crossUsed = 0
              const chosen: KnowledgeCandidate[] = []
              const kSeen = new Set<string>()
              for (const [allowRecent, allowPenalized] of [[false, false], [false, true], [true, true]] as const) {
                for (const c of candidates) {
                  if (chosen.length >= RECALL_K) break
                  if (kSeen.has(c.key)) continue
                  if (!allowRecent && recentInjected.includes(c.nid)) continue
                  if (!allowPenalized && c.domainPenalized) continue
                  // 跨域回补配额：只约束降权（跨域）候选，同域候选不受影响
                  if (c.domainPenalized && crossUsed >= CROSS_DOMAIN_MAX) continue
                  if (c.domainPenalized) crossUsed += 1
                  kSeen.add(c.key)
                  chosen.push(c)
                }
                if (chosen.length >= RECALL_K) break
              }
              for (const c of chosen) {
                const at = recentInjected.indexOf(c.nid)
                if (at >= 0) recentInjected.splice(at, 1)
                recentInjected.push(c.nid)
              }
              while (recentInjected.length > 40) recentInjected.shift()
              // C3：逐条渲染并累计长度；超整块上限即停（不切半条，避免半句误导）
              const lines: string[] = []
              let total = 0
              for (const c of chosen) {
                const line = renderItem(c)
                if (total + line.length + 1 > KNOWLEDGE_MAX_CHARS) break
                lines.push(line)
                total += line.length + 1
              }
              kText = lines.join('\n')
              const renderedIds = chosen.slice(0, lines.length).map(c => c.nid)
              // C8a：逐条可观测属性（与 renderedIds 同序、同长）
              const renderedItems: InjectItem[] = chosen.slice(0, lines.length).map(c => ({
                id: c.nid,
                chars: renderItem(c).length,
                head: c.factHead,
                fb: c.factFb,
                cites: c.cites,
              }))
              // 定版：渲染文本与所用节点 id 一并钉住；域类/出生序号用于失效判定
              if (kText) {
                knowledgePin.set(rKey, {
                  text: kText,
                  ids: renderedIds,
                  domain: queryIsMarket,
                  born: assembleSeq,
                  items: renderedItems,
                })
                lessonReceipt = { n: renderedIds.length, ids: renderedIds, pinned: false }
                lessonItems = renderedItems
              }
              }
              if (kText) {
                assembly.contexts.push({
                  name: 'lingshu:knowledge-recall',
                  text: escapePromptBraces(`【灵枢交易教训——分析前必须逐条对照：命中任何一条，结论必须体现该教训或明确写出为何不适用】〔${INJECT_STAMP}〕\n${kText}`),
                })
              }
            } catch (e: any) { ctx.logger.warn(`dsh-memory: knowledge-recall 失败: ${e.message}`) }
          }

          // 2.5) route 起手兜底（评估优化②）：纪律 0.1 要求「先 route 再干活」，
          // 但实测 47 次会话仅 2 次显式调用——插件侧每会话自动 route 一次，把
          // 建议能力注入，agent 不调也拿得到。结果按会话缓存后**每步原样重推**
          // （内容不变 → 宿主零追加，符合稳定性契约）；`''` = **成功**但无能力命中
          // → 本会话不再重试。route 服务端 record=False，不污染访问日志；
          // 归档后的 code_/doc_ 不进候选，能力列表只剩 mem 节点的 cap。
          if (routeSeed.has(rKey)) {
            // 命中上一步缓存（本会话已有结论，含 '成功但无能力' 的空结论）
            routeReceipt = { state: 'cached', caps: [] }
          } else if (!lastUserMsg) {
            routeReceipt = { state: 'skip', caps: [] }
          } else if (Date.now() < (routeNextTryAt.get(rKey) ?? 0)) {
            // 失败后的 20s 节流窗内：本步不撞墙（回执里也留痕，别让"没试"看起来像"没成"）
            routeReceipt = { state: 'throttled', caps: [] }
          } else {
            try {
              const rr = (await graph.route(lastUserMsg.slice(0, 80))) as any
              const caps = (rr && Array.isArray(rr.suggested_capabilities))
                ? (rr.suggested_capabilities as unknown[]).map(String).filter(Boolean)
                : []
              routeSeed.set(rKey, caps.length
                ? `建议能力：${caps.slice(0, 8).join('、')}`
                : '')
              routeReceipt = { state: caps.length ? 'ok' : 'empty', caps: caps.slice(0, 8) }
            } catch (e: any) {
              routeNextTryAt.set(rKey, Date.now() + ROUTE_RETRY_MS)
              routeErrText = String(e?.message ?? e)
              routeReceipt = { state: 'fail', caps: [] }
              ctx.logger.warn(`dsh-memory: route 起手失败（${ROUTE_RETRY_MS / 1000}s 后重试，`
                + `不放弃）: ${e.message}`)
            }
          }
          const rText = routeSeed.get(rKey) || ''
          if (rText) {
            assembly.contexts.push({
              name: 'lingshu:route-seed',
              text: escapePromptBraces(renderUntrustedMemoryBlock(
                `【灵枢路由起手——本会话预路由结果，按需调用对应能力】〔${INJECT_STAMP}〕\n${rText}`)),
            })
          }

          // ── 独立第二块：「【本会话近期对话】」（contextWindow 注入面）──
          // 与上方 timeline 块**块名/取数/开关各自独立**（既有块一字未动）。
          // 稳定性口径与既有块同等：**每步都 push**（内容随新轮增长属预期——
          // 宿主对内容变化追加快照的既有行为不变；窗口不变时两块逐字节相同）。
          // fail-soft：取数/渲染失败 → 静默、不 push 第二块，绝不抛——且因
          // 上方既有块已先 push，本块的失败**不影响**既有块（反之亦然）。
          // 门控 = 注入面总开关 autoRecall（本 handler 的注册条件）× 本机制开关
          // contextWindow.enabled。
          if (cwEnabled) {
            try {
              const win = await graph.sessionRecall(sid, cwTurns, WINDOW_BUDGET_TOKENS)
              const winText = formatSessionWindow(win, cwTurns)
              if (winText) {
                // 注入边界同规（文件头硬约束）：不可信内容边界 + `{{` 转义，
                // 都只改注入副本——窗口原文在库内保真。
                assembly.contexts.push({
                  name: 'lingshu:session-window',
                  text: escapePromptBraces(renderUntrustedMemoryBlock(
                    `【本会话近期对话】〔${INJECT_STAMP}〕\n${winText}`)),
                })
              }
            } catch { /* 静默：窗口取数失败不影响请求，也不影响既有块 */ }
          }
        }
      }
      catch { /* 静默：召回失败不影响请求 */ }
      // C4 回执落盘（静默，不参与任何判定）：本步注入了什么、route 什么结局。
      // 之后验收直接读 ~/.dsh/logs/dsh-memory-inject.jsonl，不必重启猜因。
      //
      // ── C8a（2026-11-22）加两个可观测面 ──
      // ① query 摘要：旧回执只有「注入了什么」，没有「为什么注入」——8 天总账能算出
      //    抬头率/长尾塌缩，却答不了「这条对不对症」。故记 `qh`（sha1 前 8 hex，可分组
      //    不可反查）+ 可选 `q`（≤120 字摘要）+ `qm`（域判定结论）。
      //    隐私口径：**默认只落 hash**；要落原文须显式 DSH_MEMORY_RECEIPT_QUERY=text。
      // ② 采纳锚点：`items[].cites` 存本条携带的 `#106` / `HR#24`。回执写的时候答案
      //    还不存在，所以「有没有被引用」只能离线接（scripts/recall_adoption.mjs 读
      //    ~/.dsh/sessions/<ws>/session-*/session.v4.jsonl.zstd 里的 assistant/message）。
      const qMode = (process.env.DSH_MEMORY_RECEIPT_QUERY || 'hash').trim().toLowerCase()
      const qFlat = String(stepQuery || '').replace(/\s+/g, ' ').trim().slice(0, 120)
      const qHash = qFlat ? createHash('sha1').update(qFlat).digest('hex').slice(0, 8) : undefined
      const qText = qMode === 'text' && qFlat ? qFlat : undefined
      receipt.log({
        t: new Date().toISOString(),
        sid: stepSid,
        blocks: assembly.contexts
          .map((c) => c.name)
          .filter((name) => name.startsWith('lingshu:')),
        lesson: lessonReceipt,
        route: routeReceipt,
        ...(qHash && qMode !== 'off' ? { qh: qHash } : {}),
        ...(qText ? { q: qText } : {}),
        ...(qMode !== 'off' && queryIsMarketReceipt !== undefined ? { qm: queryIsMarketReceipt } : {}),
        ...(lessonItems ? { items: lessonItems } : {}),
        ...(routeErrText === undefined ? {} : { err: routeErrText }),
      })
      return next()
    })
  }

  ctx.on('session/event', (session, event: SessionEvent) => {
    // H1（2026-09-30）**会话级**判据：子代理/委派子会话的自动记忆**整条会话**拦掉。
    // 位置在取 sid **之前**——子代理会话不得污染会话状态（lib/session_state.ts
    // 单点），否则顶层会话的自动召回会拿子代理的 session 去读（读错会话）。
    // 字段缺失即不拦，见 isSubagentSession。
    if (isSubagentSession(session)) {
      ctx.logger.info('dsh-memory: 子代理会话的自动记忆被拦（H1：header.origin/delegationDepth）')
      audit.filtered('subagent')
      return
    }
    // 会话归属（P45）：记忆写入必须带会话身份，用来区分不同会话的记忆。
    // 空串 = 宿主未给出会话标识 → **显式标注 unassigned**（H2③：不落内核的进程级
    // 随机 sess_*，也不编造宿主会话 id——见 lib/session_state.ts 的常量注释）。
    const sid = sessionIdOf(session)
    // 观测即记录（B 治本批）：注入单点在 lib/session_state.ts——工具面
    // （src/tools.ts 的写归因转发）读同一个状态；位置不动（H1 子代理闸之后）。
    if (sid) {
      noteSession(sid)
      observedSession = true
    }
    const sessionTag = sid ? { session: sid } : { session: UNASSIGNED_SESSION }
    if (event.type === 'user/message' && opts.userMessage) {
      // 落盘审计（issue #56）：source.kind 分布——先于两级判据记录**完整**输入分布
      // （含被滤与放行），「宿主到底给这条消息标了什么 kind」是排障第一问。
      audit.observeKind(kindOf(event.data.source))
      // H1 **消息级**判据：委派/中继消息（`form: 'relay'` 语义＝「另一个 agent
      // 发给本 agent 的消息」）不写。先于 kind 判据，理由见 isRelayedMessage 注释。
      if (isRelayedMessage(event.data.source)) {
        ctx.logger.info('dsh-memory: 委派/中继消息的自动记忆被拦（H1：source.form=relay）')
        audit.filtered('relay', kindOf(event.data.source))
        return
      }
      // 只记真实用户输入（kind='user'），跳过插件注入/系统上下文
      if (event.data.source?.kind !== 'user') {
        // T4 诊断（2026-08-30）：dsh 端对话零写入排查——记录被滤事件的实际
        // source.kind（若 dsh 新版改了 kind 值，此处日志可定位）
        ctx.logger.info(`dsh-memory: user/message 事件被滤（source.kind=${event.data.source?.kind ?? 'undefined'}）`)
        audit.filtered('kind', kindOf(event.data.source))
        return
      }
      const text = extractText(event.data.content)
      if (!text) return
      const safe = sanitize(text)  // 脱敏：纯凭据消息 → null → 跳过写入
      if (safe === null) { audit.skipped('sanitized', 'user'); return }
      // C6：按会话缓存（同进程多会话各存各的，见 lastUserMsgBySession 注释）
      const lk = sid || '__global__'
      lastUserMsgBySession.set(lk, safe.slice(0, 300))
      if (lastUserMsgBySession.size > LAST_USER_MSGS_MAX) {
        const oldest = lastUserMsgBySession.keys().next().value
        if (oldest !== undefined) lastUserMsgBySession.delete(oldest)
      }
      memorize('user', 'user', (g) => g.remember(safe, {
        role: 'user', tags: ['dsh', 'user'], importance: opts.importance,
        ...sessionTag,
      }))
      // T4：用用户消息做一次语义召回——md_cg 的读取会记 access log（复用观测，
      // 供 importance / scrub 陈旧度使用），同时预热检索路径。
      // （AEIS 侧的 `_note_reuse` 在 md_cg 中不存在，其等价物就是这次记访问。）
      //
      // H2③（2026-09-30）：**显式带会话**。此前不传 session，靠服务端「cg 读路径
      // 丢弃请求 session」侥幸不串台；一旦读侧归一化在召回链路上生效，不传就等价于
      // 跨会话（全库）召回。此处走 `read(query, {k, ...sessionTag})`——与
      // `recall(query, k)` 是同一条 MCP 出口（`cg(op=read)`，见 mdcg_client.ts 的
      // recall → read），差别只在能带上会话槽；`recall` 没有 extra 形参，给它加槽要
      // 改 mdcg_client.ts（本件放行面之外），故在调用点改走等价出口。
      // 带上它不构成越权：cg 读路径的 session 是**归因/视图**维度，不参与任何授权
      // （issue #35 定稿「身份不可自报」，见 md_cg/mdcos.py 的 _candidates）。
      memorize('user-recall', null, (g) => g.read(safe.slice(0, 200), { k: 3, ...sessionTag }))
    } else if (event.type === 'assistant/message' && opts.assistantMessage) {
      const text = extractText(event.data.message.content)
      if (!text) return
      const safe = sanitize(text)
      if (safe === null) { audit.skipped('sanitized', 'assistant'); return }
      memorize('assistant', 'assistant', (g) => g.remember(safe, {
        role: 'assistant', tags: ['dsh', 'assistant'], importance: opts.importance * 0.8,
        ...sessionTag,
      }))
    } else if (event.type === 'tool/result' && opts.toolResult) {
      if (event.data.error) return
      const text = extractText(event.data.message.content)
      if (!text) return
      const safe = sanitize(text)
      if (safe === null) { audit.skipped('sanitized', 'tool'); return }
      memorize('tool', 'tool', (g) => g.remember(safe, {
        role: 'tool-output', tags: ['dsh', 'tool'], importance: opts.importance * 0.6,
        ...sessionTag,
      }))
    }

    // ── 短期窗口写侧（contextWindow）：与上方知识面写入**独立成轨** ──
    // 位置在既有分支链**之外**：不受 opts.userMessage / opts.assistantMessage
    // 门控（那两个开关管知识面；本机制由 contextWindow.enabled 管——两轨关系
    // 见文件头与 windowEntry 注释）。
    // 过滤面与知识面同源：H1 会话级（子代理整条会话）已在函数首拦回；此处经
    // windowEntry 复用同一组谓词（relay / kind），再经**同一个** sanitize 脱敏
    // ——纯凭据消息（sanitize 返回 null）同样不写（不把明文凭据引进窗口）。
    // 失败只记 warn（noteRecent），绝不冒泡进会话流。
    if (cwEnabled) {
      const entry = windowEntry(event)
      if (entry) {
        const safe = sanitize(entry.text)
        if (safe !== null) noteRecent(entry.role, safe, { ...sessionTag })
      }
    }
  })
}
