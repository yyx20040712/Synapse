// [B5 设计稿 §12——工具栏稳定外壳/聚焦生命周期]（W12-E3 02a 中性拆件：
// 自 lineage.spec B5 describe 逐字迁驻，原 test 注册与标题映射零丢失；共享夹具=
// helpers/lineage-b5-fixtures。#42/#43 本批迁移面：聚焦生命周期格按 §4.1 配方
// 迁 J/S 观测——见各格内注）
// [UI02 脉络图直接操作] 三模式退役后的等强对照：冷启动直接进图（默认选择）；
// 聚焦标记只经专用钮 lineage-focus-toggle 添加／取消，卡身单击只选中；计数非空常显。
// 原模式切换矩阵改为真实线型切换、聚焦与清除、同图重新进入。题名机器键不变。
import { test, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { launch, liveDbScript, seedLineageGraph, seedPaperRow } from './e2e-env'
import { switchGraphViaDirectory } from './helpers/directory-graph'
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
  focusViaToggle,
  nodeG,
  settleFrames,
  type IpcMainStub
} from './helpers/lineage-b5-fixtures'

test.describe('B5 设计稿 §12——模式与聚焦生命周期 e2e', () => {
  test('B5-E01 同图重挂（1280×800）：首次进图标记甲，返回后保留线型、计数、标题和描边，不重复读图或闪回加载', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e01-'))
    await b5Seed(userData)
    const app = await launch(userData)
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, '脉络根文献')
    const jia = nodeG(win, '脉络甲文献')
    const dashed = win.getByTestId('lineage-tool-dashed')
    // [UI02] 冷启动直接进图：默认「选择」按下，三模式入口与模式类不在场（原「冷启动缺省 browse」退役）
    await expect(win.getByTestId('lineage-tool-select')).toHaveAttribute('aria-pressed', 'true')
    await expect(
      win.locator('[data-testid^="lineage-mode-"], [aria-label="脉络模式"], .timeline.editing, .timeline.mode-browse, .timeline.mode-focus')
    ).toHaveCount(0)
    // 同图所选线型：选虚线（重挂后线型保留）
    await dashed.click()
    await expect(dashed).toHaveAttribute('aria-pressed', 'true')
    // 聚焦甲：卡身单击只选中，专用聚焦钮添加标记（原「聚焦模式点卡」退役）
    await focusViaToggle(win, jia)
    await expect(win.getByTestId('lineage-focus-count')).toHaveText('聚焦 1')
    // 离开前展开虚线色板（重挂后色板收起；列表不压画布操作——置于选卡之后）
    await win.getByTestId('lineage-tool-dashed-expand').click()
    await expect(win.getByTestId('lineage-tool-dashed-expand')).toHaveAttribute('aria-expanded', 'true')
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
    await expect(win.getByTestId('lineage-toolbar')).toHaveCount(0)
    await win.getByRole('button', { name: '脉络', exact: true }).click() // 返回
    await expect(jia).toBeVisible({ timeout: 10_000 })
    await settleFrames(win)
    await expect(win.getByTestId('lineage-focus-count')).toHaveText('聚焦 1')
    await expect(jia).toHaveClass(/focused/)
    await expect(jia).toContainText('脉络甲文献') // 真实标题
    await expect(jia).toHaveCSS('outline-style', 'solid') // accent 描边
    await expect(jia).toHaveCSS('outline-width', '2px')
    await expect(jia).toHaveCSS('outline-offset', '1px')
    // 同图所选线型保留、色板收起
    await expect(dashed).toHaveAttribute('aria-pressed', 'true')
    await expect(win.getByTestId('lineage-tool-solid')).toHaveAttribute('aria-pressed', 'false')
    await expect(win.getByTestId('lineage-tool-dashed-expand')).toHaveAttribute('aria-expanded', 'false')
    await expect(win.getByTestId('lineage-linetype-list')).toHaveCount(0)
    expect(await app.evaluate(({ ipcMain }) => (ipcMain as unknown as IpcMainStub).b5GraphCalls ?? 0), '返回零 graph IPC').toBe(0)
    expect(await win.evaluate(() => (window as unknown as { b5BusySeen: number }).b5BusySeen), '返回零 loading 占位').toBe(0)
    await app.close()
  })

  test('B5-E02 多卡聚焦：换线型、切回、重选和点卡均保留计数与描边；Esc 不清线型和聚焦', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e02-'))
    await b5Seed(userData)
    const app = await launch(userData)
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, '脉络根文献')
    const focusCount = win.getByTestId('lineage-focus-count')
    const root = nodeG(win, '脉络根文献')
    const jia = nodeG(win, '脉络甲文献')
    const solid = win.getByTestId('lineage-tool-solid')
    const dashed = win.getByTestId('lineage-tool-dashed')
    await focusViaToggle(win, root)
    await focusViaToggle(win, jia)
    await expect(focusCount).toHaveText('聚焦 2')
    // [UI02] 原模式切换矩阵改真实线型切换：集合随工具态保留，描边与计数在各线型下同样可见
    // （计数非空常显——不再只在某一模式显示）
    for (const tool of [dashed, solid]) {
      await tool.click()
      await expect(tool).toHaveAttribute('aria-pressed', 'true')
      await expect(focusCount).toHaveText('聚焦 2')
      await expect(win.locator('.tl-card.focused')).toHaveCount(2)
      await expect(root).toHaveClass(/focused/)
      await expect(jia).toHaveClass(/focused/)
    }
    // 卡身不切换聚焦：再点已聚焦卡身只选中，集合与计数不变
    await jia.click()
    await expect(jia).toHaveClass(/\bsel\b/)
    await expect(focusCount).toHaveText('聚焦 2')
    await expect(win.locator('.tl-card.focused')).toHaveCount(2)
    // 再点当前线型（实线）=完全 no-op：工具态与聚焦集均不变（原「再点当前 mode」）
    await solid.click()
    await expect(solid).toHaveAttribute('aria-pressed', 'true')
    await expect(dashed).toHaveAttribute('aria-pressed', 'false')
    await expect(focusCount).toHaveText('聚焦 2')
    await expect(win.locator('.tl-card.focused')).toHaveCount(2)
    // Esc 分层：色板开→第一下只收色板；第二下只清选卡——线型与聚焦集都不动
    await win.getByTestId('lineage-tool-solid-expand').click()
    await expect(win.getByTestId('lineage-linetype-list')).toHaveCount(1)
    await win.keyboard.press('Escape')
    await expect(win.getByTestId('lineage-linetype-list')).toHaveCount(0)
    await expect(solid).toHaveAttribute('aria-pressed', 'true')
    await expect(focusCount).toHaveText('聚焦 2')
    await expect(jia).toHaveClass(/\bsel\b/)
    await settleFrames(win)
    await win.keyboard.press('Escape')
    await expect(jia).not.toHaveClass(/\bsel\b/)
    await expect(solid).toHaveAttribute('aria-pressed', 'true')
    await expect(focusCount).toHaveText('聚焦 2')
    await expect(win.locator('.tl-card.focused')).toHaveCount(2)
    await app.close()
  })

  test('B5-E03 清空聚焦：保留线型、计数消失、按钮禁用、全部真实卡标题可见且基态 opacity=1；再聚焦其他卡可用', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e03-'))
    await b5Seed(userData)
    const app = await launch(userData)
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, '脉络根文献')
    const solid = win.getByTestId('lineage-tool-solid')
    await solid.click()
    await focusViaToggle(win, nodeG(win, '脉络根文献'))
    await focusViaToggle(win, nodeG(win, '脉络甲文献'))
    await expect(win.getByTestId('lineage-focus-count')).toHaveText('聚焦 2')
    const clearBtn = win.getByTestId('lineage-focus-clear')
    await expect(clearBtn).toBeEnabled()
    await clearBtn.click()
    await expect(win.getByTestId('lineage-focus-count')).toHaveCount(0) // 计数消失
    await expect(clearBtn).toBeDisabled()
    await expect(solid).toHaveAttribute('aria-pressed', 'true') // [UI02] 清空聚焦不清线型
    const after = await cardState(win)
    expect(after.titles).toEqual(['脉络根文献', '脉络甲文献', '脉络乙文献']) // 所有真实卡标题在场
    expect(after.ops).toEqual(['1', '1', '1']) // 基态全亮
    expect(after.focused).toBe(0)
    expect(after.dimNodes).toBe(0)
    // 再聚焦其他卡（乙）可用
    await focusViaToggle(win, nodeG(win, '脉络乙文献'))
    await expect(win.getByTestId('lineage-focus-count')).toHaveText('聚焦 1')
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
    // [T6.2，#42] 纯聚焦是视图态，往返不定稿；笔记和边写仍按真实接收次数核对。
    await installTopicGate(app)
    const jia = nodeG(win, E4[0].title)
    const bing = nodeG(win, E4[2].title)
    const focusCount = win.getByTestId('lineage-focus-count')
    await focusViaToggle(win, jia)
    await expect(focusCount).toHaveText('聚焦 1')
    // A→B：新图不继承 A 的集合（按图挂起恢复——各图只显示自身聚焦集）
    await expect(win.getByTestId('lineage-graph-title')).toHaveText('主图')
    await switchGraphViaDirectory(win, 'f-e4-b', 'E4图乙')
    await expect(bing).toBeVisible({ timeout: 10_000 })
    await expect(jia).toHaveCount(0)
    await expect(focusCount).toHaveCount(0)
    await focusViaToggle(win, bing)
    await expect(focusCount).toHaveText('聚焦 1')
    await switchGraphViaDirectory(win, '__main__', '主图')
    await expect(jia).toHaveClass(/focused/)
    await expect(jia).toContainText(E4[0].title)
    await expect(bing).toHaveCount(0)
    await expect(focusCount).toHaveText('聚焦 1')
    await switchGraphViaDirectory(win, 'f-e4-b', 'E4图乙')
    await expect(bing).toHaveClass(/focused/)
    await expect(bing).toContainText(E4[2].title)
    await expect(jia).toHaveCount(0)
    await expect(focusCount).toHaveText('聚焦 1')
    {
      const trace = await topicGateTrace(app)
      expect(trace.filter((e) => e.where === 'receive' && e.op.startsWith('floating-note')), '聚焦旅程零笔记写').toHaveLength(0)
      expect(trace.filter((e) => e.where === 'receive' && e.op.startsWith('edge-')), '聚焦旅程零边写').toHaveLength(0)
    }
    await app.close()
  })

  test('B5-E05 删除甲→undo 恢复并定位甲→redo 删除：真实卡消失、集合收敛（无「聚焦 1」）、其余卡全亮，DB 与 UI 一致', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e05-'))
    await b5Seed(userData)
    const app = await launch(userData)
    await installTopicGate(app) // [#43 §3.1 J] 删节点写链核账
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, '脉络根文献')
    const jia = nodeG(win, '脉络甲文献')
    const focusCount = win.getByTestId('lineage-focus-count')
    // [UI02] 冷启动直接进图：节点菜单即删，不再先点编辑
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
    await win.getByTestId('lineage-undo').click()
    await expect(jia).toBeVisible({ timeout: 10_000 })
    await expect(jia).toContainText('脉络甲文献')
    // [02a 实测合同·前提翻转] 课题链撤销=全态恢复：甲回卡且聚焦集成员同帧恢复
    // （旧「undo 恢复的卡不自动回到集合」前提随全态 undo 退役）。[UI02] 历史主动定位会入集
    // （lineage-history-locate 双置位）：不再切聚焦模式，甲回卡即带描边与计数
    await expect(jia).toHaveClass(/focused/)
    await expect(focusCount).toHaveText('聚焦 1')
    // redo 再删除（同一命令面）：卡消失且 id 同帧出集
    await win.getByTestId('lineage-redo').click()
    await expect(jia).toHaveCount(0, { timeout: 10_000 })
    await expect(focusCount).toHaveCount(0) // 集合收敛——无「聚焦 1」
    await expect(win.locator('.tl-card.focused')).toHaveCount(0)
    await expect(win.getByTestId('lineage-focus-clear')).toBeDisabled()
    const state = await cardState(win)
    expect(state.titles).toEqual(['脉络根文献', '脉络乙文献'])
    expect(state.ops).toEqual(['1', '1']) // 其余卡全亮
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 10_000 })
    await finalizeTopicS(win) // [#43] S#2（重删封口——查 DB/卡/出集与全亮后）
    expect(await liveDbScript(userData, 'all', 'SELECT n.id FROM lineage_nodes n JOIN papers p ON p.id = n.paper_id WHERE p.id = ?', ['e2e-lg-a'])).toEqual([]) // DB 与 UI 一致
    await app.close()
  })

})
