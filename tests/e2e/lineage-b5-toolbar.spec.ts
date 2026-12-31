// [B5 设计稿 §12——工具栏稳定外壳/告警分流]（W12-E3 02a 中性拆件：自 lineage.spec
// B5 describe 逐字迁驻，原 test 注册与标题映射零丢失；共享夹具=
// helpers/lineage-b5-fixtures。#44/#45/#46 迁移面：E09/E12 按 §4.1 配方迁移——见各格内注；
// E07 不再由 #44/#45 的真实重放队列承载，改走残稿旅程＋固定触发器真实中止
// [Task 4 Q1：世界开关=helpers/lineage-residue-world，步骤与判别=helpers/lineage-residue-retry]）
// [UI02 脉络图直接操作] 三模式钮撤下：E09 的 1024 横滚改用长名真实图名保证轨道溢出，
// E12 的共壳改核一排直接工具在场且禁用，E14 的聚焦标记经专用钮添加。题名机器键不变。
import { test, expect } from '@playwright/test'
import { launch, liveDbScript } from './e2e-env'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installNoteWriteGate } from './helpers/lineage-note-write-gate'
import { countEditorFocusins, installNoteDomTrace, readNoteDomTrace } from './helpers/lineage-note-dom-trace'
import { dismissToasts } from './helpers/lineage-conflict-toasts'
import {
  B5_LONG_GRAPH, B5_NARROW, B5_WIDE, b5DismissToasts, b5Open, b5OpenFolder, b5Seed, b5SeedLongGraph, cardState,
  focusViaToggle, nodeG, type IpcMainStub
} from './helpers/lineage-b5-fixtures'
import { TEXT_B } from './helpers/lineage-residue-journey'
import { SAVE_BTN } from './helpers/lineage-residue-observe'
import { runResidueWorld } from './helpers/lineage-residue-world'
import {
  FAILED_CODE, FAILED_MESSAGE, FINALIZE_TITLE, RETRY_BTN, SAVE_FAILED_PREFIX, expectRetriedSettled, judgeFailedRound,
  releaseToFailedRound, removeFault, residueToHeldFirst, retryAfterFaultRemoved
} from './helpers/lineage-residue-retry'

test.describe('B5 设计稿 §12——工具栏稳定外壳/告警分流 e2e', () => {
  test('B5-E07 普通写失败：「保存失败」+保存重试在场（主保存钮名称恒为显式保存）；重试成功清告警且笔记真实落库', async ({}, testInfo) => {
    // [Task 4 Q1] 普通写失败由残稿旅程承载（恢复槽预置与重放桩随 L2 停止磁盘恢复读写退役）：
    // 界面建空笔记→甲稿 idle 提交→原框续写乙后离图→图外删原行→回原图，残稿以新 id 排进普通 Q；
    // 尽早真实点主保存钮，该新 id 的首笔普通 upsert 在委托前被闸扣住（可信点击先于首笔写，
    // idle 未先自动派发）。扣住期间装固定触发器，放行后首轮真实回滚：零落库、Q 仍 pending、
    // F 已终结、「保存失败：」＋回执 message、保存重试在场、无过期出口、主钮名称不变且不再在途。
    // 撤触发器后跨一个 idle 周期零补发；点原重试，同一笔落库恰一次、告警消失、实字与库单行一致，
    // 不新增用户历史。新笔记用户写失败另验=N6（topic 链 fail-first 真实拒绝）。
    await runResidueWorld('b5-e07', testInfo, async (j) => {
      const w = await residueToHeldFirst(j)
      const { f, receipt } = await releaseToFailedRound(j, w)
      const failed = judgeFailedRound(f)
      expect([failed.ok, failed.reasons]).toEqual([true, []])
      // 真实原因＝该笔写的 main 回执：INTERNAL 与通用文案（SQLite 中止经 toAppError 折叠）
      expect(receipt).toEqual({ code: FAILED_CODE, message: FAILED_MESSAGE })
      const errorRow = j.win.getByTestId('lineage-save-error')
      await expect(errorRow).toBeVisible()
      await expect(errorRow).toContainText('保存失败：')
      await expect(errorRow).toContainText(FAILED_MESSAGE) // main 真实原因
      await expect(j.win.locator('.lg-save-error-text')).toHaveText(SAVE_FAILED_PREFIX + FAILED_MESSAGE)
      await expect(j.win.getByTestId(RETRY_BTN)).toBeVisible() // save 来源=保存重试在场
      await expect(j.win.getByTestId('lineage-stale-drop')).toHaveCount(0) // 无 history 失败=无丢弃出口
      // [#44 §4.1] 主保存钮名称恒=定稿当前文件夹（failed 态不变通用重试——标题随 W5 薄钮退役翻转）
      await expect(j.win.getByTestId(SAVE_BTN)).toHaveAttribute('title', FINALIZE_TITLE)
      await expect(j.win.getByTestId(SAVE_BTN)).toBeEnabled()
      await dismissToasts(j.win)
      await j.win.screenshot({ path: testInfo.outputPath('b5-e07-save-error-1280x800.png') })
      // 撤触发器（解除仅写一次：零补发）→点保存重试→告警消失、笔记真实落库
      // （旧 disabled 锚退役——落库面=DB 行+展示态实字）
      const faultGone = await removeFault(j)
      const retried = await retryAfterFaultRemoved(j, w, faultGone)
      expect([retried.v.ok, retried.v.reasons]).toEqual([true, []])
      await expect(errorRow).toHaveCount(0)
      expect(retried.r.dbRows).toEqual([[w.newId, j.folderId, TEXT_B]])
      await expect(j.win.locator(`.tl-note[data-note-id="${w.newId}"] .tl-note-text`)).toHaveText(TEXT_B)
      await expectRetriedSettled(j, w)
      await j.shot?.('retried-once')
    })
  })

  test('B5-E09 工具栏横滚（1024×768）：控件单行同心、轨道不增高；scrollWidth>clientWidth；滚到最右真实点击右详情开关；告警前后轨道高度不变', async ({}, testInfo) => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e09-'))
    // [UI02] 三模式钮撤下后「主图」两字在 1024 档不再使轨道溢出：同一链图改放长名文件夹
    // （图名=文件夹名单源，b5OpenFolder 核对真实图名）。溢出是产品真实前提，门槛不变。
    await b5SeedLongGraph(userData)
    const app = await launch(userData)
    const win = await app.firstWindow()
    await b5OpenFolder(win, B5_NARROW, B5_LONG_GRAPH, '脉络根文献')
    const rowGeo = (): Promise<{ centers: number[]; height: number; top: number; scrollW: number; clientW: number }> =>
      win.evaluate(() => {
        const t = document.querySelector('.lg-toolbar')
        const s = document.querySelector('.lg-toolbar-scroll')
        if (t === null || s === null) throw new Error('.lg-toolbar/.lg-toolbar-scroll 缺席')
        const centers = Array.from(t.children).map((c) => {
          const r = c.getBoundingClientRect()
          return r.y + r.height / 2
        })
        const tr = t.getBoundingClientRect()
        return { centers, height: tr.height, top: tr.y, scrollW: s.scrollWidth, clientW: s.clientWidth }
      })
    const before = await rowGeo()
    expect(before.scrollW, `工具栏横滚（scrollWidth ${before.scrollW}>clientWidth ${before.clientW}）`).toBeGreaterThan(before.clientW)
    // 页面级零横向溢出（§3.2「overflow 只发生在 .lg-toolbar-scroll，不得把 body/画布/侧栏一起撑宽」）：
    // main 不出页面级横向滚动条（原缺陷：轨内 sr-only 标签 absolute 的包含块=壳层 relative，逃出横滚
    // 容器裁剪面→main 右溢 4px→页面底部多出 15px 横向滚动条）
    const page = await win.evaluate(() => {
      const m = document.querySelector<HTMLElement>('main.app-main')
      if (m === null) throw new Error('main.app-main 缺席')
      return { sw: m.scrollWidth, cw: m.clientWidth, sb: m.offsetHeight - m.clientHeight }
    })
    expect(page.sw, `页面级零横向溢出（main scrollWidth ${page.sw}===clientWidth ${page.cw}）`).toBe(page.cw)
    expect(page.sb, 'main 无横向滚动条占位（offsetHeight−clientHeight）').toBe(0)
    const spread = Math.max(...before.centers) - Math.min(...before.centers)
    expect(spread, `控件单行（各直接子组垂直中心离散 ${spread.toFixed(1)}px ≤1——不折行）`).toBeLessThanOrEqual(1)
    expect(before.height, `控件轨道高度 ${before.height}（<60——原 1024 下 172.75px 高工具组不复现）`).toBeLessThan(60)
    // 滚到最右→右详情开关落壳层可视区→真实点击→右栏收起（宿主零 DOM）
    await expect(win.getByTestId('lineage-sidebar')).toBeVisible()
    await win.locator('.lg-toolbar-scroll').evaluate((el) => {
      el.scrollLeft = el.scrollWidth
    })
    const toggle = win.getByTestId('lineage-sidebar-collapse')
    await toggle.scrollIntoViewIfNeeded()
    expect(
      await toggle.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return at !== null && el.contains(at)
      }),
      '滚到最右后右详情开关可点（中心命中自身）'
    ).toBe(true)
    await toggle.click()
    await expect(win.getByTestId('lineage-sidebar')).toHaveCount(0)
    await expect(win.getByTestId('lineage-sidebar-expand')).toHaveAttribute('aria-label', '展开详情面板')
    // 创建写传输未知：失败行保原 id/位置与真实原因，无可写框、零自动复焦；
    // 告警前后控件轨道 top/height 不变（告警=滚动容器的兄弟节点）。
    await installNoteWriteGate(app, { mode: 'fail-first', message: '模拟写库失败（e2e 桩）' })
    await installNoteDomTrace(win)
    // [UI02] 冷启动直接进图（默认选择）——空白右键即可建笔记，不再先点编辑与选择
    const content9 = win.locator('.tl-content')
    const cb9 = await content9.boundingBox()
    if (cb9 === null) throw new Error('内容层不可见')
    await content9.click({ button: 'right', position: { x: cb9.width - 60, y: cb9.height - 60 } })
    await win.getByTestId('note-anchor-menu').getByRole('menuitem', { name: '新建悬浮笔记' }).click()
    const failedNote = win.locator('.tl-note').first()
    await expect(failedNote).toBeVisible()
    const failedId = await failedNote.getAttribute('data-note-id')
    expect(failedId).not.toBeNull()
    const noteBefore = await failedNote.evaluate((el) => ({ left: el.style.left, top: el.style.top }))
    const errorRow = win.getByTestId('lineage-save-error')
    await expect(errorRow).toContainText('保存结果待确认：', { timeout: 15_000 })
    await expect(errorRow).toContainText('模拟写库失败（e2e 桩）')
    await expect(win.getByTestId('lineage-save-retry')).toBeVisible()
    await expect(failedNote.locator('textarea')).toHaveCount(0)
    await expect(failedNote).toHaveAttribute('data-note-id', failedId as string)
    expect(await failedNote.evaluate((el) => ({ left: el.style.left, top: el.style.top })), '失败前后笔记原位置不变').toEqual(noteBefore)
    expect(countEditorFocusins(await readNoteDomTrace(win), failedId ?? ''), '失败零自动复焦').toBe(0)
    expect(await liveDbScript(userData, 'get', 'SELECT id FROM floating_notes WHERE id = ?', [failedId]), '写前拒绝未建行').toBeNull()
    await b5DismissToasts(win)
    const after = await rowGeo()
    expect(Math.abs(after.top - before.top), '告警前后控件轨道 top 不变').toBeLessThanOrEqual(0.5)
    expect(Math.abs(after.height - before.height), '告警前后控件轨道 height 不变（不增高）').toBeLessThanOrEqual(0.5)
    const alertGeo = await win.evaluate(() => {
      const a = document.querySelector('.lg-save-error')
      const s = document.querySelector('.lg-toolbar-scroll')
      if (a === null || s === null) return null
      return { inScroll: s.contains(a), h: a.getBoundingClientRect().height }
    })
    expect(alertGeo, '告警在场').not.toBeNull()
    expect(alertGeo!.inScroll, '告警不在滚动容器内').toBe(false)
    expect(alertGeo!.h, '告警区高度<80（完整可读，不挤压控件轨道）').toBeLessThan(80)
    await win.screenshot({ path: testInfo.outputPath('b5-e09-narrow-alert-1024x768.png') })
    await app.close()
  })

  test('B5-E10 工具栏满宽（1280×800）：轨道左右缘=页面内容缘；−/+ 到边界禁用；百分比复位 110%→100%；.tl-content transform 与真实卡同步', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e10-'))
    await b5Seed(userData)
    const app = await launch(userData)
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, '脉络根文献')
    const trackBox = (await win.locator('.lg-toolbar').boundingBox())!
    const mainBox = (await win.locator('main.app-main').boundingBox())!
    expect(Math.abs(trackBox.x - mainBox.x), '轨道左缘与页面内容左缘一致').toBeLessThanOrEqual(1)
    expect(Math.abs(trackBox.x + trackBox.width - (mainBox.x + mainBox.width)), '轨道右缘与页面内容右缘一致（满宽）').toBeLessThanOrEqual(1)
    const out = win.getByTestId('lineage-zoom-out')
    const inn = win.getByTestId('lineage-zoom-in')
    const badge = win.getByTestId('zoom-badge')
    await expect(badge).toHaveText('100%')
    for (let i = 0; i < 10; i++) await inn.click()
    await expect(badge).toHaveText('200%')
    await expect(inn).toBeDisabled() // 上边界
    await expect(out).toBeEnabled()
    await badge.click()
    await expect(badge).toHaveText('100%')
    for (let i = 0; i < 5; i++) await out.click()
    await expect(badge).toHaveText('50%')
    await expect(out).toBeDisabled() // 下边界
    await expect(inn).toBeEnabled()
    await badge.click()
    await expect(badge).toHaveText('100%')
    const card = nodeG(win, '脉络甲文献')
    const transformOf = (): Promise<string> => win.locator('.tl-content').evaluate((el) => getComputedStyle(el).transform)
    const w100 = (await card.boundingBox())!.width
    expect(await transformOf(), '100%=无变换').toBe('none')
    await inn.click()
    await expect(badge).toHaveText('110%')
    await expect.poll(transformOf, { timeout: 5_000 }).toBe('matrix(1.1, 0, 0, 1.1, 0, 0)')
    const w110 = (await card.boundingBox())!.width
    expect(w110 / w100, '真实卡随 .tl-content transform 同步缩放').toBeCloseTo(1.1, 1)
    await expect(card).toContainText('脉络甲文献')
    await badge.click() // 百分比复位
    await expect(badge).toHaveText('100%')
    await expect.poll(transformOf, { timeout: 5_000 }).toBe('none')
    expect(((await card.boundingBox())!.width) / w100, '复位后卡宽回基态').toBeCloseTo(1, 1)
    await expect(card).toContainText('脉络甲文献')
    await app.close()
  })

  test('B5-E12 loading 共壳→graph「db locked」失败告警→lineage-load-retry 后真实卡标题出现（1024×768）', async ({}, testInfo) => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e12-'))
    await b5Seed(userData)
    const app = await launch(userData)
    // 既有 IPC 桩：首载 lineage/graph 挂起（请求入 parked）；b5Stage('fail')=挂起请求以「db locked」
    // 拒绝；b5Stage('real')=此后委托原 handler（阶段推进由测试显式触发——无固定 sleep）
    await app.evaluate(({ ipcMain }) => {
      const im = ipcMain as unknown as IpcMainStub
      const real = im._invokeHandlers.get('lineage/graph')
      if (real === undefined) throw new Error('lineage/graph handler 缺席')
      let stage: 'hang' | 'fail' | 'real' = 'hang'
      const parked: Array<{ args: unknown[]; resolve: (v: unknown) => void; reject: (e: unknown) => void }> = []
      const run = (args: unknown[]): Promise<unknown> =>
        stage === 'fail' ? Promise.reject(new Error('db locked')) : Promise.resolve(real(...args))
      im.b5Stage = (next) => {
        stage = next
        for (const p of parked.splice(0)) run(p.args).then(p.resolve, p.reject)
      }
      im.removeHandler('lineage/graph')
      im.handle('lineage/graph', (...args) =>
        stage === 'hang' ? new Promise((resolve, reject) => parked.push({ args, resolve, reject })) : run(args)
      )
    })
    const win = await app.firstWindow()
    const setStage = (stage: 'fail' | 'real'): Promise<void> =>
      app.evaluate(({ ipcMain }, s) => {
        (ipcMain as unknown as IpcMainStub).b5Stage?.(s)
      }, stage)
    await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize(B5_NARROW)
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    // loading 共壳：画布占位 aria-busy=true＋sr-only 文案；同一工具栏在场；数据控件禁用
    const loadingHost = win.getByTestId('lineage-timeline') // loading 共壳的画布占位宿主
    await expect(loadingHost).toHaveAttribute('aria-busy', 'true', { timeout: 10_000 })
    await expect(loadingHost).toHaveText('正在加载脉络图')
    await expect(win.locator('.tl-content')).toHaveCount(0)
    await expect(win.getByTestId('lineage-toolbar')).toBeVisible()
    // [UI02] 三模式钮退役：共壳改核一排直接工具在场——图非 ready 时线型、色板展开钮与专用聚焦钮禁用
    for (const id of [
      'lineage-undo',
      'lineage-redo',
      'lineage-tool-select',
      'lineage-tool-solid',
      'lineage-tool-solid-expand',
      'lineage-tool-dashed',
      'lineage-tool-dashed-expand',
      'lineage-zoom-out',
      'zoom-badge',
      'lineage-zoom-in',
      'lineage-focus-toggle',
      'lineage-focus-clear'
    ]) {
      await expect(win.getByTestId(id), `${id}：loading 态禁用`).toBeDisabled()
    }
    // [#46 §4.1 / R20] 加载不卸载定稿钮。本夹没有修改，不能把读图本身算作工作。
    await expect(win.getByTestId('workspace-bar')).toContainText('无需定稿')
    await expect(win.getByTestId('lineage-save-btn')).toBeVisible()
    await expect(win.getByTestId('lineage-save-btn')).toBeDisabled()
    expect(await win.getByTestId('lineage-save-btn').textContent()).toContain('定稿当前文件夹')
    await expect(win.getByTestId('lineage-nav-collapse')).toBeInViewport()
    await win.screenshot({ path: testInfo.outputPath('b5-e12-loading-1024x768.png') })
    // graph 以真实「db locked」失败：同一工具栏仍在；role=alert 含该原因；与写失败告警分离
    await setStage('fail')
    const loadAlert = win.getByRole('alert').filter({ hasText: '脉络图加载失败' })
    await expect(loadAlert).toBeVisible({ timeout: 10_000 })
    await expect(loadAlert).toContainText('db locked')
    await expect(win.getByTestId('lineage-toolbar')).toBeVisible()
    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0)
    await expect(win.getByTestId('lineage-save-retry')).toHaveCount(0)
    // 点 lineage-load-retry（只调 load()）→真实卡标题出现
    await setStage('real')
    await win.getByTestId('lineage-load-retry').click()
    await expect(nodeG(win, '脉络甲文献')).toBeVisible({ timeout: 10_000 })
    await expect(loadAlert).toHaveCount(0)
    await expect(win.getByTestId('lineage-zoom-in')).toBeEnabled()
    await app.close()
  })

  for (const vp of [
    { ...B5_NARROW, tag: '1024x768' },
    { ...B5_WIDE, tag: '1280x800' }
  ]) {
    test(`B5-E14 focus 视觉（${vp.tag}）：非空/空聚焦——真实卡标题、基态 opacity=1、无 dim 类、accent 描边；两张截图`, async ({}, testInfo) => {
      const userData = await mkdtemp(join(tmpdir(), `synapse-b5-e14-${vp.tag}-`))
      await b5Seed(userData)
      const app = await launch(userData)
      const win = await app.firstWindow()
      await b5Open(win, vp, '脉络甲文献')
      const TITLES = ['脉络根文献', '脉络甲文献', '脉络乙文献']
      // [UI02] 聚焦标记经专用钮添加（原「聚焦模式点卡」退役）；不降亮——非聚焦卡与连线保持基态
      await focusViaToggle(win, nodeG(win, '脉络甲文献'))
      await expect(win.getByTestId('lineage-focus-count')).toHaveText('聚焦 1')
      await win.mouse.move(1, 1) // 指针离卡（无 hover 的基态读数）
      // 非空聚焦
      const full = await cardState(win)
      expect(full.titles).toEqual(TITLES) // 真实卡标题
      expect(full.ops).toEqual(['1', '1', '1']) // 基态 computed opacity=1
      expect(full.dimNodes).toBe(0) // 无 dim 类
      expect(full.focused).toBe(1)
      const accent = await win
        .locator('.tl-card.focused')
        .evaluate((el) => `${getComputedStyle(el).outlineStyle} ${getComputedStyle(el).outlineWidth} ${getComputedStyle(el).outlineOffset}`)
      expect(accent, '聚焦卡 accent 描边').toBe('solid 2px 1px')
      await expect(win.getByTestId('lineage-graph-title')).toHaveText('主图')
      await win.screenshot({ path: testInfo.outputPath(`b5-focus-nonempty-${vp.tag}.png`) })
      // 空聚焦（清空后——视觉与非空集下的未聚焦卡同为基态）
      const clearBtn = win.getByTestId('lineage-focus-clear')
      await clearBtn.scrollIntoViewIfNeeded()
      await clearBtn.click()
      await expect(win.getByTestId('lineage-focus-count')).toHaveCount(0)
      await expect(clearBtn).toBeDisabled()
      await win.mouse.move(1, 1)
      const empty = await cardState(win)
      expect(empty.titles).toEqual(TITLES)
      expect(empty.ops).toEqual(['1', '1', '1'])
      expect(empty.dimNodes).toBe(0)
      expect(empty.focused).toBe(0)
      await win.screenshot({ path: testInfo.outputPath(`b5-focus-empty-${vp.tag}.png`) })
      await app.close()
    })
  }
})
