/**
 * lesson-fact-line.test.ts · C7 剥抬头（2026-11-22）
 *
 * 守什么：注入块「【灵枢交易教训】」里 **61%（71/117）** 的条目首行是 CCG 五要素
 * 抬头（`# 功能名` / `# 验证方式` / `# 生效条件` / `# 不适用条件` / `# 子功能`），
 * 而 C3 断言化把每条压到 ≤120 字单行——抬头正好把事实句挤掉：注入块里看得到标签，
 * 看不到教训。factLineOf 负责取出「第一句事实」。
 *
 * 三条不许破的契约：
 *   ① 永不返回空串（取不到就回退原文，空条目等于悄悄少一条教训）；
 *   ② 只丢白名单标签，`# 核心交易哲学与原则` 这类真实标题不得误删；
 *   ③ 纯函数：同输入同输出（C2 定版按渲染文本逐字节比较）。
 *
 * 样本取自真实节点正文（`~/.dsh/sessions` 里 8 天注入回执反查得到的形态）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { citeTokens, factLineOf } from '../src/lib/lesson_text.ts'

test('C7 ①：抬头吞光（无正文）→ 回退原文，绝不返回空串', () => {
  const raw = [
    '# 功能名',
    '# 验证方式',
    '# 生效条件 复盘/分析时适用',
    '# 子功能 hard_rule、铁律',
    '# 不适用条件 无',
  ].join('\n')
  const r = factLineOf(raw)
  assert.equal(r.fallback, true)
  assert.equal(r.headRemoved, true)
  assert.ok(r.text.length > 0, '空串会把「少了一条教训」藏起来')
  assert.ok(r.text.includes('功能名'), '回退时给原文，不做二次创作')
})

test('C7 ②：标签+实质（# 功能名 HR#24 — 禁止捏造数据）→ 去标签留实质', () => {
  const raw = [
    '# 功能名 HR#24 — 禁止捏造数据（No Fabricated Data）',
    '# 生效条件 复盘/分析时适用',
    '# 子功能 hard_rule、铁律',
    '# 执行 逐条核对，确认本次是否重犯',
    '# 验证方式 人工评审或离线工序声明',
    '# 不适用条件 无',
  ].join('\n')
  const r = factLineOf(raw)
  assert.equal(r.headRemoved, true)
  assert.equal(r.fallback, false)
  assert.ok(r.text.includes('禁止捏造数据'), `事实丢了：${r.text}`)
  assert.ok(r.text.includes('HR#24'), '编号是采纳锚点，不能截掉')
  assert.ok(!r.text.includes('功能名') && !r.text.includes('生效条件'), `标签还在：${r.text}`)
})

test('C7 ③：塌缩多头行（记账标签串联）→ 整段丢弃，回退原文', () => {
  const raw = '# 验证方式：双模型交叉验证（反思单元=deepseek-chat，验证单元=glm-5.3-flash）'
    + ' # 不适用条件：已查现行规则后提案；非跌停日止损场景 # 子功能：未查现行规则根因'
  const r = factLineOf(raw)
  assert.equal(r.headRemoved, true)
  assert.equal(r.fallback, true)
  assert.ok(r.text.length > 0)
  assert.ok(!r.text.startsWith('双模型交叉验证'), `记账句不该当事实：${r.text.slice(0, 30)}`)
})

test('C7 ④：纯元数据行（[confirmed] [confidence…]）→ 丢行，取其后的事实', () => {
  const raw = [
    '[confirmed] [confidence: 1.0 | hits: 1]',
    '2026-11-18 09:37 开盘轮（周三）：三闸全❌维持空仓（连续第52轮，依据11-17收盘口径）',
  ].join('\n')
  const r = factLineOf(raw)
  assert.equal(r.fallback, false)
  assert.ok(r.text.includes('三闸全❌维持空仓'), `事实丢了：${r.text}`)
  assert.ok(!r.text.includes('[confirmed]'))
})

test('C7 ⑤：frontmatter 不算正文；标题类标签仍去标签', () => {
  const raw = [
    '---',
    'tags: [correction, 已确认教训]',
    'id: mem_1794717002116_e32359',
    '---',
    '# 功能名 HR#27 — 位置定性必须带位置核查数据',
  ].join('\n')
  const r = factLineOf(raw)
  assert.equal(r.fallback, false)
  assert.ok(r.text.includes('位置定性'), `事实丢了：${r.text}`)
  assert.ok(!r.text.includes('tags:'), 'frontmatter 漏进注入了')
})

test('C7 ⑥：真实内容标题不得被当成抬头删掉', () => {
  const raw = [
    '# 核心交易哲学与原则',
    '2026-08-01 用户原话：所有工作都是为了不亏钱，月度不亏钱是第一点。',
  ].join('\n')
  const r = factLineOf(raw)
  assert.ok(r.text.includes('月度不亏钱'), `事实丢了：${r.text}`)
  // 事实行优先于裸标题；但标题本身也不能被"清洗"掉导致整条变空
  assert.ok(r.text.length > 10)
})

test('C7 ⑦：ENC 标记与替换字符不得残留在注入里', () => {
  const raw = [
    '# 验证方式 人工评审或离线工序声明',
    '[ENC:中文部分字节已丢失(2026-08-19清洗,主体已恢复)]',
    '2026-11-17 回测 11,761 笔：三策略死亡区 WR 76.7→56.7',
    '\uFFFD\uFFFD 残留字节',
  ].join('\n')
  const r = factLineOf(raw)
  assert.ok(r.text.includes('11,761'), `事实丢了：${r.text}`)
  assert.ok(!r.text.includes('[ENC:') && !r.text.includes('\uFFFD'))
})

test('C7 ⑧：混合行（状态|复发形态）→ 剥前缀，保留复发形态', () => {
  const raw = '- 状态: [confirmed] | 复发类型: 流程疏漏（用户质问三连）'
  const r = factLineOf(raw)
  assert.ok(!r.text.includes('[confirmed]'), `状态标记漏进注入：${r.text}`)
  assert.ok(r.text.includes('用户质问三连'), `事实丢了：${r.text}`)
})

test('C7 ⑨：幂等（同输入同输出）——C2 定版按文本逐字节比较', () => {
  const raw = '# 功能名 #106. market-analysis 漏跑 check_prior_mis\n# 生效条件 复盘时'
  const a = factLineOf(raw)
  const b = factLineOf(raw)
  assert.equal(a.text, b.text)
  assert.equal(a.fallback, b.fallback)
})

test('C7 ⑩：预算截断不切掉可引用编号', () => {
  const long = '2026-11-19 复盘结论：' + '背景铺垫'.repeat(40) + ' 关键是 #106 漏跑 check_prior_mis 与 #107 成交额口径'
  const r = factLineOf(long, 120)
  assert.ok(r.text.length <= 120, `超预算：${r.text.length}`)
  assert.ok(r.text.includes('#106'), `编号被截掉，采纳无法计数：${r.text}`)
})

test('C7 ⑪：空输入不抛、返回空串并标 fallback', () => {
  const r = factLineOf('')
  assert.equal(r.text, '')
  assert.equal(r.fallback, true)
  assert.doesNotThrow(() => factLineOf(undefined as unknown as string))
})

test('C8a：citeTokens 认 #NNN 与 HR#N，不误吞 ## 标题与 #hashtag', () => {
  assert.deepEqual(citeTokens('#106. market-analysis 漏跑；HR#24 禁止捏造'), ['#106', 'HR#24'])
  assert.deepEqual(citeTokens('## 事实（实测）\n#103 信号池'), ['#103'])
  assert.deepEqual(citeTokens('no cites here'), [])
})

// ---------------------------------------------------------------------------
// 多行 CCG 格式（2026-11-22 真机 #105 节点实测补的形态——抬头率的主体）：
// 标签一行、值另起一行，`[confirmed] [confidence: 1.0 | hits: 1] #105. …` 整簇作前缀。
// 此前空值标签推入空串污染首句位 → 整类节点全部回退原文，C7 对它们不生效。
// ---------------------------------------------------------------------------

test('C7 ⑬：多行格式（#105 真实形态）→ 取出 #105 事实句，簇与标签不残留', () => {
  const raw = [
    '# 功能名',
    '[confirmed] [confidence: 1.0 | hits: 1] #105. git push 失败勿想当然"环境无key"——先查认证方式(2026-08-27) — 用户暴怒纠偏',
    '',
    '# 生效条件',
    '复盘/分析时适用',
    '',
    '# 子功能',
    'correction、已确认教训',
    '',
    '# 执行',
    '逐条核对，确认本次是否重犯',
    '',
    '# 验证方式',
    '人工评审或离线工序声明',
    '',
    '# 不适用条件',
    '无',
    '',
    '',
    '## [confirmed] [confidence: 1.0 | hits: 1] #105. git push 失败勿想当然"环境无key"——先查认证方式(2026-08-27) — 用户暴怒纠偏',
    '- 错误: push 报 Permission denied (publickey) 后直接断言"环境没有 GitHub SSH 私钥"。',
  ].join('\n')
  const r = factLineOf(raw)
  assert.equal(r.fallback, false, `应取出事实而非回退原文：${r.text}`)
  assert.equal(r.headRemoved, true)
  assert.ok(r.text.includes('#105') && r.text.includes('git push'), `事实丢了：${r.text}`)
  assert.ok(!r.text.includes('[confirmed]') && !r.text.includes('confidence'), `记账簇漏进注入：${r.text}`)
  assert.ok(!r.text.includes('生效条件') && !r.text.includes('验证方式'), `标签漏进注入：${r.text}`)
})

test('C7 ⑭：值行的记账值（复盘/人工评审）整行丢，真事实行保留', () => {
  const raw = [
    '# 功能名',
    '# 生效条件',
    '复盘/分析时适用',
    '# 验证方式',
    '人工评审或离线工序声明',
    '# 执行',
    '逐条核对，确认本次是否重犯',
    '2026-11-18 09:37 开盘轮（周三）：三闸全❌维持空仓（连续第52轮）',
  ].join('\n')
  const r = factLineOf(raw)
  assert.equal(r.fallback, false)
  assert.ok(r.text.includes('三闸全❌维持空仓'), `事实丢了：${r.text}`)
  assert.ok(!r.text.includes('复盘/分析时适用') && !r.text.includes('人工评审'), `记账值漏进注入：${r.text}`)
})

test('C7 ⑮：纯标签节点（值全是记账）→ 无可取事实，回退原文且非空', () => {
  const raw = [
    '# 功能名',
    '# 生效条件',
    '复盘/分析时适用',
    '# 验证方式',
    '人工评审或离线工序声明',
    '# 不适用条件',
    '无',
  ].join('\n')
  const r = factLineOf(raw)
  assert.equal(r.fallback, true, '全部是记账 → 如实回退，不编造')
  assert.ok(r.text.length > 0, '回退不得为空串')
  assert.equal(r.headRemoved, true)
})

// ---------------------------------------------------------------------------
// 2026-11-22 真机重启后验收抓到的第三、四种残余形态（当场修）：
// ⑯ markdown 粗体标签（`**状态**: [confirmed]` / `*功能名**: …`，bullet 剥星后
//   剩 `*状态**:`，与普通标签同口径处理）；
// ⑰ 行尾状态簇（`…均已在执行 [confirmed]`）——只剥状态词白名单，不碰 `[#106]`。
// ---------------------------------------------------------------------------

test('C7 ⑯：markdown 粗体标签与普通标签同口径（白名单仍把关）', () => {
  const raw = [
    '**状态**: [confirmed]',
    '*功能名**: #85. 用户钦定: 所有建仓必须先过"根治"把关 (2026-08-11)',
    '**验证方式**: 人工评审',
  ].join('\n')
  const r = factLineOf(raw)
  assert.equal(r.fallback, false, `应取出事实：${r.text}`)
  assert.ok(r.text.includes('#85') && r.text.includes('用户钦定'), `事实丢了：${r.text}`)
  assert.ok(!r.text.includes('状态') && !r.text.includes('[confirmed]') && !r.text.includes('验证方式'),
    `标签/记账漏进注入：${r.text}`)
})

test('C7 ⑰：行尾状态簇剥掉，但 `[#106]` 这类锚点括号不碰', () => {
  const withState = factLineOf('提议前未查现行规则(第二次) — 仓位5%与-8%止损均已在执行 [confirmed]')
  assert.ok(!withState.text.includes('[confirmed]'), `状态簇漏进注入：${withState.text}`)
  assert.ok(withState.text.includes('仓位5%与-8%止损'), `事实丢了：${withState.text}`)
  const withCite = factLineOf('复盘漏跑 check_prior_mis [#106]')
  assert.ok(withCite.text.includes('[#106]'), `锚点括号被误删：${withCite.text}`)
})