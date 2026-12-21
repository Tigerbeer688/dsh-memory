/**
 * 回归测试（2026-12-21）：brain 工具面必须动态跟随服务端工具清单。
 *
 * 事故：lingshu 0.12.1 新增 mdcg_adopt，服务端 tools/list 有了，但 DSH 侧
 * BRAIN_TOOLS 硬编码白名单没跟上 → 会话注册不上 → 调用报 unknown tool，
 * 与 tools.ts 文件头"动态拉取、升级零改动即可获得新能力"承诺相悖。
 *
 * 本测试锁定：brain = 服务端全量 - 风险黑名单（RISK_TOOLS），
 * 今后灵枢升级新增任意工具都自动进入 brain，无需改本仓白名单。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectTools, RISK_TOOLS } from '../src/tools.js'

test('brain 面动态包含服务端新工具（含 0.12.1 新增 mdcg_adopt）', () => {
  // 模拟服务端升级后的工具清单：含一个"未来新增"工具
  const all = ['cg', 'stg', 'mdcg_remember', 'mdcg_search', 'mdcg_adopt', 'mdcg_future_tool_v999']
  const got = selectTools(all, 'brain')
  assert.ok(got.includes('mdcg_adopt'), 'brain 应含 0.12.1 新增 mdcg_adopt')
  assert.ok(got.includes('mdcg_future_tool_v999'), 'brain 应自动包含未来新增工具（升级零改动）')
})

test('brain 面仍排除 RISK_TOOLS 管理类危险工具', () => {
  const all = ['cg', 'stg', 'mdcg_remember', ...RISK_TOOLS]
  const got = selectTools(all, 'brain')
  for (const risk of RISK_TOOLS) {
    assert.ok(!got.includes(risk), `brain 不应暴露风险工具 ${risk}`)
  }
})

test('core 面仍固定为 cg/stg 两基元', () => {
  const all = ['cg', 'stg', 'mdcg_remember', 'mdcg_adopt']
  assert.deepEqual(selectTools(all, 'core'), ['cg', 'stg'])
})

test('显式名称数组仍精确生效（不受 brain 动态化影响）', () => {
  const all = ['cg', 'stg', 'mdcg_remember', 'mdcg_adopt']
  assert.deepEqual(selectTools(all, ['mdcg_adopt', 'cg']), ['cg', 'mdcg_adopt'])
})
