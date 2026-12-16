// [B5 设计稿 §12——工具栏稳定外壳/模式与聚焦生命周期]（W12-E3 02a 中性拆件：
// 自 lineage.spec B5 describe 逐字迁驻，原 test 注册与标题映射零丢失；共享夹具=
// helpers/lineage-b5-fixtures。#42/#43 本批迁移面：聚焦生命周期格按 §4.1 配方
// 迁 J/S 观测——见各格内注）
import { test, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { launch, liveDbScript, seedLineageGraph, seedPaperRow } from './e2e-env'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import { installTopicGate, topicGateTrace } from './helpers/topic-submit-gate'
import {
  B5_WIDE,
  b5Open,
  b5Seed,
  cardState,
  firstHop,
  nodeG,
  settleFrames,
  type IpcMainStub
} from './helpers/lineage-b5-fixtures'

test.describe('B5 设计稿 §12——模式与聚焦生命周期 e2e', () => {
  test('B5-E01 重挂记忆 focus（1280×800）：冷启动 browse→聚焦甲→离开脉络→返回——mode 仍 focus、「聚焦 1」、甲真实标题+accent 恢复；graph 不双取', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e01-'))
    await b5Seed(userData)
    const app = await launch(userData)
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, '脉络根文献')
    const jia = nodeG(win, '脉络甲文献')
    await expect(win.getByTestId('lineage-mode-browse')).toHaveAttribute('aria-pressed', 'true') // 冷启动缺省 browse
    await win.getByTestId('lineage-mode-focus').click()
    await jia.click()
    await expect(jia).toHaveClass(/focused/)
    await expect(win.getByTestId('lineage-focus-count')).toHaveText('聚焦 1')
    // graph 不双取——直接观测面：首载 ready 后开始计 lineage/graph IPC 调用（委托原 handler，行为不变）
    await app.evaluate(({ ipcMain }) => {
      const im = ipcMain as unknown as IpcMainStub
      const real = im._invokeHandlers.get('lineage/graph')
      if (real === undefined) throw new Error('lineage/graph handler 缺席')
      im.b5GraphCalls = 0
      im.removeHandler('lineage/graph')
      im.handle('lineage/graph', (...args) => {
        im.b5GraphCalls = (im.b5GraphCalls ?? 0) + 1
        return real(...args)
      })
    })
    // 旁证：返回期间 loading 占位（aria-busy=true）出现次数
    await win.evaluate(() => {
      const g = window as unknown as { b5BusySeen?: number }
      g.b5BusySeen = 0
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="lineage-timeline"][aria-busy="true"]') !== null) g.b5BusySeen = (g.b5BusySeen ?? 0) + 1
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-busy'] })
    })
    await win.getByRole('button', { name: '文献库', exact: true }).click() // 离开脉络（视图卸载）
    await expect(win.getByTestId('lineage-mode-focus')).toHaveCount(0)
    await win.getByRole('button', { name: '脉络', exact: true }).click() // 返回
    await expect(jia).toBeVisible({ timeout: 10_000 })
    await settleFrames(win)
    await expect(win.getByTestId('lineage-mode-focus')).toHaveAttribute('aria-pressed', 'true') // mode 仍 focus
    await expect(win.getByTestId('lineage-focus-count')).toHaveText('聚焦 1')
    await expect(jia).toHaveClass(/focused/)
    await expect(jia).toContainText('脉络甲文献') // 真实标题
    expect(await app.evaluate(({ ipcMain }) => (ipcMain as unknown as IpcMainStub).b5GraphCalls ?? 0), '返回零 graph IPC').toBe(0)
    expect(await win.evaluate(() => (window as unknown as { b5BusySeen: number }).b5BusySeen), '返回零 loading 占位').toBe(0)
    await app.close()
  })

  test('B5-E02 focus 多卡→切 browse/edit→回 focus：集合不丢（仅 focus 模式显示描边与计数）；再点当前 mode 完全 no-op；Esc 只收工具不清聚焦', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e02-'))
    await b5Seed(userData)
    const app = await launch(userData)
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, '脉络根文献')
    const focusCount = win.getByTestId('lineage-focus-count')
    await win.getByTestId('lineage-mode-focus').click()
    await nodeG(win, '脉络根文献').click()
    await nodeG(win, '脉络甲文献').click()
    await expect(focusCount).toHaveText('聚焦 2')
    for (const button of ['lineage-mode-browse', 'lineage-mode-edit']) {
      await win.getByTestId(button).click()
      await expect(focusCount).toHaveCount(0) // 计数仅 focus 模式显示
      await expect(win.locator('.tl-card.focused')).toHaveCount(0) // 非 focus 模式不显示聚焦描边
    }
    await win.getByTestId('lineage-mode-focus').click()
    await expect(focusCount).toHaveText('聚焦 2') // 集合不丢（不重建第二份）
    await expect(win.locator('.tl-card.focused')).toHaveCount(2)
    await expect(nodeG(win, '脉络根文献')).toHaveClass(/focused/)
    await expect(nodeG(win, '脉络甲文献')).toHaveClass(/focused/)
    // 再点当前 mode（focus）=完全 no-op：集合与工具态均不变
    await win.getByTestId('lineage-mode-focus').click()
    await expect(focusCount).toHaveText('聚焦 2')
    await expect(win.locator('.tl-card.focused')).toHaveCount(2)
    await expect(win.getByTestId('lineage-tool-solid')).not.toHaveClass(/\bon\b/)
    // Esc 只收工具：edit 态 armed 画线→Esc 退画线；模式不动
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-solid').click()
    await expect(win.getByTestId('lineage-tool-solid')).toHaveClass(/\bon\b/)
    await win.keyboard.press('Escape')
    await expect(win.getByTestId('lineage-tool-solid')).not.toHaveClass(/\bon\b/)
    await expect(win.getByTestId('lineage-mode-edit')).toHaveAttribute('aria-pressed', 'true')
    // Esc 不是清空聚焦入口：focus 态按 Esc→集合与模式不变
    await win.getByTestId('lineage-mode-focus').click()
    await expect(focusCount).toHaveText('聚焦 2')
    await win.keyboard.press('Escape')
    await settleFrames(win)
    await expect(focusCount).toHaveText('聚焦 2')
    await expect(win.locator('.tl-card.focused')).toHaveCount(2)
    await expect(win.getByTestId('lineage-mode-focus')).toHaveAttribute('aria-pressed', 'true')
    await app.close()
  })

  test('B5-E03 清空聚焦：停留 focus、计数消失、按钮禁用、全部真实卡标题可见且基态 opacity=1；再聚焦其他卡可用', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e03-'))
    await b5Seed(userData)
    const app = await launch(userData)
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, '脉络根文献')
    await win.getByTestId('lineage-mode-focus').click()
    await nodeG(win, '脉络根文献').click()
    await nodeG(win, '脉络甲文献').click()
    await expect(win.getByTestId('lineage-focus-count')).toHaveText('聚焦 2')
    const clearBtn = win.getByTestId('lineage-focus-clear')
    await expect(clearBtn).toBeEnabled()
    await clearBtn.click()
    await expect(win.getByTestId('lineage-focus-count')).toHaveCount(0) // 计数消失
    await expect(win.getByTestId('lineage-mode-focus')).toHaveAttribute('aria-pressed', 'true') // 停留 focus
    await expect(clearBtn).toBeDisabled()
    const after = await cardState(win)
    expect(after.titles).toEqual(['脉络根文献', '脉络甲文献', '脉络乙文献']) // 所有真实卡标题在场
    expect(after.ops).toEqual(['1', '1', '1']) // 基态全亮
    expect(after.focused).toBe(0)
    expect(after.dimNodes).toBe(0)
    // 再聚焦其他卡（乙）可用
    await nodeG(win, '脉络乙文献').click()
    await expect(win.getByTestId('lineage-focus-count')).toHaveText('聚焦 1')
    await expect(nodeG(win, '脉络乙文献')).toHaveClass(/focused/)
    await expect(clearBtn).toBeEnabled()
    await app.close()
  })

  test('B5-E04 A/B 各聚焦不同真实卡，A→B→A→B：各自计数/accent/标题恢复（图域隔离；新图不继承）', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e04-'))
    await firstHop(userData)
    const E4 = [
      { id: 'e2e-e4-jia', title: 'E4主图甲文献', year: 2021, folderId: undefined },
      { id: 'e2e-e4-yi', title: 'E4图乙乙文献', year: 2022, folderId: 'f-e4-b' },
      { id: 'e2e-e4-bing', title: 'E4图乙丙文献', year: 2022, folderId: 'f-e4-b' }
    ] as const
    for (const p of E4) {
      const ghostSha = createHash('sha256').update(`e4-ghost-${p.id}`).digest('hex')
      await seedPaperRow(userData, `${ghostSha.slice(0, 2)}/${ghostSha.slice(2, 4)}/${ghostSha}.pdf`, ghostSha, p.title, p.id, { year: p.year })
    }
    await seedLineageGraph(userData, {
      folders: [{ id: 'f-e4-b', name: 'E4图乙' }],
      nodes: E4.map((p) => ({ paperId: p.id, title: p.title, year: p.year, folderId: p.folderId })),
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, E4[0].title) // 甲=主图；乙/丙=图乙
    // [#42 §4.1] 先 G：主图 S 签发凭证（异值切图前置义务）；图域纯聚焦=视图态零写
    // （J 门证：全程 floating-note/edge 族零提交）
    await installTopicGate(app)
    await finalizeTopicS(win, app)
    const jia = nodeG(win, E4[0].title)
    const bing = nodeG(win, E4[2].title)
    const focusCount = win.getByTestId('lineage-focus-count')
    await win.getByTestId('lineage-mode-focus').click()
    await jia.click()
    await expect(focusCount).toHaveText('聚焦 1')
    // A→B（凭证放行）：B 的集合为空（新图不继承 A 的成员）；模式保持 focus
    await expect(win.getByTestId('lineage-nav-graph')).toContainText('主图')
    await win.getByTestId('lineage-nav-graph').click()
    const menuB = win.getByTestId('lineage-nav-graph-menu')
    await expect(menuB).toBeVisible({ timeout: 5_000 })
    await menuB.locator('[data-folder-id="f-e4-b"]', { hasText: 'E4图乙' }).click()
    await expect(bing).toBeVisible({ timeout: 10_000 })
    await expect(jia).toHaveCount(0)
    await expect(focusCount).toHaveCount(0)
    await bing.click()
    await expect(focusCount).toHaveText('聚焦 1')
    await expect(win.getByTestId('lineage-mode-focus')).toHaveAttribute('aria-pressed', 'true')
    // [凭证×会话物化边界（01a §7.2/01b U04 实证面）] 访问未物化图乙后捕获向量失配
    // ——回 A 真实被拦（toast＋驻留图乙）：A→B→A 往返不可达，其「A 集合恢复/成员
    // 不互串」义务由 W8 双向隔离与 E01 同图重挂记忆承载（台账申报）
    await win.getByTestId('lineage-nav-graph').click()
    const menuA = win.getByTestId('lineage-nav-graph-menu')
    await expect(menuA).toBeVisible({ timeout: 5_000 })
    await menuA.locator('[data-folder-id="__main__"]', { hasText: '主图' }).click()
    await expect(win.getByText('请先定稿课题，再切换')).toBeVisible()
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: E4[2].title })).toBeVisible()
    await expect(focusCount).toHaveText('聚焦 1') // B 侧聚焦态未被打断
    {
      const trace = await topicGateTrace(app)
      expect(trace.filter((e) => e.where === 'receive' && e.op.startsWith('floating-note')), '聚焦旅程零笔记写').toHaveLength(0)
      expect(trace.filter((e) => e.where === 'receive' && e.op.startsWith('edge-')), '聚焦旅程零边写').toHaveLength(0)
    }
    await app.close()
  })

  test('B5-E05 删除甲→undo 恢复→focus 甲→redo 删除：真实卡消失、集合收敛（无「聚焦 1」）、其余卡全亮，DB 与 UI 一致', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e05-'))
    await b5Seed(userData)
    const app = await launch(userData)
    await installTopicGate(app) // [#43 §3.1 J] 删节点写链核账
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, '脉络根文献')
    const jia = nodeG(win, '脉络甲文献')
    const focusCount = win.getByTestId('lineage-focus-count')
    await win.getByTestId('lineage-mode-edit').click()
    await jia.click({ button: 'right' })
    await win.getByTestId('lineage-node-menu').getByRole('menuitem', { name: '删除节点' }).click()
    await expect(jia).toHaveCount(0)
    await expect
      .poll(async () => (await topicGateTrace(app)).filter((e) => e.op === 'remove-node' && e.where === 'result').length, { timeout: 10_000 })
      .toBe(1)
    expect((await topicGateTrace(app)).find((e) => e.op === 'remove-node' && e.where === 'result')!.status).toBe('committed') // J 后直接撤恢复的前提=删除已真实落库
    // [#43] 删除已落库未封口（撤销窗口开放）——S 仅在旅程末段
    expect(await liveDbScript(userData, 'all', 'SELECT n.id FROM lineage_nodes n JOIN papers p ON p.id = n.paper_id WHERE p.id = ?', ['e2e-lg-a'])).toEqual([])
    // undo 恢复甲（真实标题）
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-undo').click()
    await expect(jia).toBeVisible({ timeout: 10_000 })
    await expect(jia).toContainText('脉络甲文献')
    // [02a 实测合同·前提翻转] 课题链撤销=全态恢复：甲回卡且聚焦集成员同帧恢复
    // （旧「undo 恢复的卡不自动回到集合」前提随全态 undo 退役）——聚焦模式直证
    await win.getByTestId('lineage-mode-focus').click()
    await expect(jia).toHaveClass(/focused/)
    await expect(focusCount).toHaveText('聚焦 1')
    // redo 再删除（聚焦模式下同一命令面）：卡消失且 id 同帧出集
    await win.getByTestId('lineage-redo').click()
    await expect(jia).toHaveCount(0, { timeout: 10_000 })
    await expect(focusCount).toHaveCount(0) // 集合收敛——无「聚焦 1」
    await expect(win.locator('.tl-card.focused')).toHaveCount(0)
    await expect(win.getByTestId('lineage-focus-clear')).toBeDisabled()
    await expect(win.getByTestId('lineage-mode-focus')).toHaveAttribute('aria-pressed', 'true') // 停留 focus
    const state = await cardState(win)
    expect(state.titles).toEqual(['脉络根文献', '脉络乙文献'])
    expect(state.ops).toEqual(['1', '1']) // 其余卡全亮
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 10_000 })
    await finalizeTopicS(win) // [#43] S#2（重删封口——查 DB/卡/出集与全亮后）
    expect(await liveDbScript(userData, 'all', 'SELECT n.id FROM lineage_nodes n JOIN papers p ON p.id = n.paper_id WHERE p.id = ?', ['e2e-lg-a'])).toEqual([]) // DB 与 UI 一致
    await app.close()
  })

})
