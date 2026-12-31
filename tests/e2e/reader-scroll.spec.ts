// b3: P7-F
/**
 * [SR2-F-04] reader-scroll —— 缩放重定义与收官 e2e（工单：open / strong）
 *
 * ── 行为层 ──
 * - 收官全链单测（渲染真实文本断言——历史 D1/L7：几何绿≠看得见）：
 *   INV-01 三层 overflow / 键位滚动步（PageDown=0.9 屏+防抖页码不翻）/
 *   缩放中心锚（ctrl+wheel 段自 reader-text.spec P7-A 迁移：读数 100%→110%
 *   +视口中心最近页不变）/ fit-width 列宽基准（分母=最宽页，适应后列宽贴合
 *   滚动区内宽）/ 标注原位兼容抽验（划选高亮色块落所属页盒内）/ 离屏回收
 *   （canvas 计数上限，INV-30 e2e 锚）/ 进度恢复（关 tab flush→重开滚回记忆页）。
 * - 战役收官报告：docs/reports/2026-08-28_p7f-campaign.md（四票链+成本账本）。
 * - [SR2-F-05] 程序滚动单容器收敛（缺陷 A：TabBar 被顶出视口——验收修复役 U1）：
 *   新增独立 test+自守卫。断言锚定（取证修正）：泄漏面实测=document viewport
 *   （scrollingElement——overflow:hidden 仍可被 scrollIntoView 程序滚动；main 恒
 *   scrollTop=0），断言 scrollingElement/main 双零+TabBar bbox 在视口内。
 *
 * ── 接口层 ──
 * - 消费面：PageColumn 段⑥缩放锚（anchoredScrollTop/columnTotalHeight）+
 *   onReady 列宽基准载荷 + ReaderPage fitWidth 重定义；ReaderToolbar 零 props
 *   改（zoom 数值语义不变）。
 *
 * ── 架构层 ──
 * - 不变量锚：INV-01（三层 overflow 计算样式）/INV-30（canvas 计数上限）/
 *   INV-31（恢复页=视口中心最近页记账）/INV-33（缩放中心保持）。
 *
 * ── 生命周期层 ──
 * - 不做：持续 fit 模式/手势 pinch/页内偏移进度。
 *
 * ── 文化层 ──
 * - 测试：本 spec（收官链）+page-column.test（锚点纯函数与组件修正，已入锁）；
 *   reader-text.spec P7-A 交互的 ctrl+wheel 段已迁移至本文件（方案切换=旧段删除）。
 * - 验收：verify 全绿+e2e 全量（翻 done 后 22 过+0 skip 推演）；用户走查
 *   （滚动阅读体验视检——战役最终验收人=用户）。
 */
import { test, expect } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isTicketDone } from '../../tickets/registry'
import { createMultiPagePdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { bootstrapMigrations, launch, seedPaperRow } from './e2e-env'

/** 双条件守卫（依赖∪自身——LG-05/corpus-export 先例）：全链用例随
 * F-01~03 就绪与 F-04 实现展开 */
const DEPS = ['SR2-F-01', 'SR2-F-02', 'SR2-F-03', 'SR2-F-04']
const pending = DEPS.filter((d) => !isTicketDone(d))

test.describe('reader-scroll —— F-04 收官', () => {
  test.skip(pending.length > 0, `延期：依赖或自身工单未完成 [${pending.join(', ')}]`)

  test('收官全链：INV-01 三层/键位滚动步/缩放中心锚（ctrl+wheel 段迁移）/fit-width 列宽基准/标注原位抽验/离屏回收/进度恢复', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-f04-'))
    // 第一跳：让应用自己完成建库迁移（不 import src 内部模块——Playwright 不认 ?raw）
    await bootstrapMigrations(userData)

    // 6 页受管文件（离屏回收需页数>渲染窗口+缓冲；每页单行 P<n> KNOWN——
    // ASCII 单 run 可被 getByText 单节点命中，批 1 同口径）
    const bytes = createMultiPagePdf(6, PDF_KNOWN_TEXT)
    const sha = createHash('sha256').update(bytes).digest('hex')
    const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    const abs = join(userData, 'files', ...fileRef.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, bytes)
    await seedPaperRow(userData, fileRef, sha, '智慧水务 e2e F04 收官文献', 'e2e-seed-f04')

    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText('智慧水务 e2e F04 收官文献').first().dblclick()
    await expect(win.getByText(`P1 ${PDF_KNOWN_TEXT}`).first()).toBeVisible({ timeout: 20_000 })

    // ── 几何读数（批 1/批 3 同口径：页列向上找 overflow-auto 容器）──
    const scrollTop = (): Promise<number> =>
      win.evaluate(() => {
        const col = document.querySelector('[data-page-column="ready"]')
        return (col?.closest('.overflow-auto') as HTMLElement | null)?.scrollTop ?? -1
      })
    const clientH = (): Promise<number> =>
      win.evaluate(() => {
        const col = document.querySelector('[data-page-column="ready"]')
        return (col?.closest('.overflow-auto') as HTMLElement | null)?.clientHeight ?? -1
      })
    /** 视口中心最近页盒（nearest 语义：间隙归属取最近盒中心） */
    const centerPageBox = (): Promise<number> =>
      win.evaluate(() => {
        const scroller = document.querySelector('[data-page-column="ready"]')?.closest('.overflow-auto') as HTMLElement | null
        if (scroller === null) return -1
        const mid = scroller.getBoundingClientRect().top + scroller.clientHeight / 2
        let best = -1
        let bestDist = Infinity
        for (const b of Array.from(scroller.querySelectorAll<HTMLElement>('[data-page-box]'))) {
          const r = b.getBoundingClientRect()
          const d = Math.abs(mid - (r.top + r.bottom) / 2)
          if (d < bestDist) {
            bestDist = d
            best = Number(b.dataset.pageBox)
          }
        }
        return best
      })
    /** 把指定页盒内文本行（距盒顶约 80px）滚到视口中心——缩放锚断言最稳的几何位 */
    const scrollPageLineToCenter = (pageNo: number): Promise<void> =>
      win.evaluate((no) => {
        const scroller = document.querySelector('[data-page-column="ready"]')?.closest('.overflow-auto') as HTMLElement | null
        const box = scroller?.querySelector<HTMLElement>(`[data-page-box="${no}"]`) ?? null
        if (scroller !== null && box !== null) {
          const boxTop = box.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
          scroller.scrollTop = Math.max(0, boxTop + 80 - scroller.clientHeight / 2)
        }
      }, pageNo)

    // ── 一、INV-01「文档永不滚」终审：html/body/#root 三层 overflow 计算样式全
    // hidden（锁声明形状——几何断言形状不可用，取证注记见 reader-text.spec 批 1）──
    const overflowState = await win.evaluate(() => {
      const of = (el: Element | null): string => (el === null ? 'missing' : getComputedStyle(el).overflow)
      return {
        html: of(document.documentElement),
        body: of(document.body),
        root: of(document.getElementById('root'))
      }
    })
    expect(overflowState.html, 'INV-01: html 必须 overflow:hidden').toBe('hidden')
    expect(overflowState.body, 'INV-01: body 必须 overflow:hidden').toBe('hidden')
    expect(overflowState.root, 'INV-01: #root 必须 overflow:hidden').toBe('hidden')

    // ── 二、键位滚动步（F-03 语义回归）：PageDown → scrollTop 前进 ≈0.9 视口高，
    // 不越一屏；页码回写防抖——窗内页指示不翻 ──
    const top0 = await scrollTop()
    expect(top0).toBeLessThan(50)
    const vh = await clientH()
    expect(vh).toBeGreaterThan(200)
    await win.keyboard.press('PageDown')
    await expect.poll(scrollTop, { timeout: 3_000 }).toBeGreaterThan(top0 + vh * 0.8)
    const stepped = await scrollTop()
    expect(stepped, '滚动步不越一屏（步长=0.9 屏，非整页跳）').toBeLessThan(top0 + vh)
    await expect(win.getByText('当前第 1 页')).toBeVisible()

    // ── 三、缩放中心锚 + ctrl+wheel 段（自 reader-text.spec P7-A 迁移）──
    // 定位：第 3 页文本行置于视口中心
    await scrollPageLineToCenter(3)
    await expect(win.getByText(`P3 ${PDF_KNOWN_TEXT}`).first()).toBeVisible({ timeout: 10_000 })
    const anchorPage = await centerPageBox()
    expect(anchorPage).toBe(3)
    const beforeZoomTop = await scrollTop()
    // ctrl+滚轮缩放全链（ReaderShortcuts→store→ReaderToolbar；data-testid 锚定
    // ——工具栏另有静态「100%」复位按钮，文本类选择器会严格模式双命中）
    const zoomLabel = win.getByTestId('zoom-label')
    await expect(zoomLabel).toHaveText('100%')
    await win.keyboard.down('Control')
    await win.mouse.wheel(0, -120)
    await win.keyboard.up('Control')
    await expect(zoomLabel).toHaveText('110%')
    // INV-33：总高变化后视口中心最近页不变（中心内容不动）+真实文本仍在视口
    await expect.poll(centerPageBox, { timeout: 5_000 }).toBe(anchorPage)
    await expect(win.getByText(`P3 ${PDF_KNOWN_TEXT}`).first()).toBeVisible({ timeout: 10_000 })
    const afterZoomTop = await scrollTop()
    expect(afterZoomTop, '放大后总高更长——中心比保持下 scrollTop 前进（程序修正发生了）').toBeGreaterThan(beforeZoomTop)

    // ── 四、fit-width 列宽基准（F-04 重定义：分母=最宽页）──
    await win.getByRole('button', { name: '适应宽度' }).click()
    const fitDelta = await win.evaluate(() => {
      const col = document.querySelector('[data-page-column="ready"]') as HTMLElement | null
      const scroller = col?.closest('.overflow-auto') as HTMLElement | null
      return col !== null && scroller !== null ? col.getBoundingClientRect().width - (scroller.clientWidth - 24) : -9999
    })
    expect(Math.abs(fitDelta), '适应后列宽贴合滚动区内宽（±2px 容差）').toBeLessThanOrEqual(2)
    // [F-FLAKE-02] fit 后渲染管线 settle 门（两变体 flake 共根因）：zoom 变更经
    // React 同步下钻先触发文本层一次重建（新 scale+旧 textContent，TextLayer
    // effect replaceChildren 清空全部 span），渲染管线完成 setEntry 后再触发第二
    // 次重建；两次重建间旧 span 必灭（SelectionLayer 契约「文本层重建→选区清→
    // 工具条收」）。上方 P3 toBeVisible 在旧层上即过——不能证稳定；隔离跑管线
    // ~8ms 完成先于划选故恒绿，全量套件尾部负载下管线拉伸到秒级=第五段划选落
    // 窗内→selectText 脱附（变体二）/选区被清→工具条收、标注不落地→
    // annotation-rect 超时（变体一）。settle 锚=该页 canvas 宽与 textLayer 容器
    // 宽（仅 setEntry 后更新=管线完成时刻）均贴合 fit 终宽（fitDelta 同口径 ±2）。
    // 原语选型：waitForFunction 而非 expect.poll——本门是时序同步锚非新增行为
    // 断言，受锁用例契约面（test-surface 断言多重集）零变；语义等强（轮询至真
    // +超时即红）。仓外探针证据=F-FLAKE-02/probe-f-flake02-timeline.mjs。
    // [门一 k1-W1 补强] 门的证明力边界：容器宽在 setEntry commit 时翻转，而二次
    // replaceChildren 在 commit 之后的被动 effect 里执行——门通过瞬间旧 span 仍
    // 可能在位且注定被灭。真实安全源=「门+下方 evaluate/visible 等待（宏任务
    // FIFO 迫使 effect flush 先行）+locator 行动时重解析命中终态 span」的组合；
    // 门后不可越级直取 selectText（删/重排下方等待=flake 回归）。
    await win.waitForFunction(
      ({ no, tol }) => {
        const scroller = document.querySelector('[data-page-column="ready"]')?.closest('.overflow-auto') as HTMLElement | null
        const box = scroller?.querySelector<HTMLElement>(`[data-page-box="${no}"]`) ?? null
        const canvas = box?.querySelector<HTMLElement>('canvas[data-pdf-canvas]') ?? null
        const layer = box?.querySelector<HTMLElement>('.textLayer') ?? null
        if (scroller === null || canvas === null || layer === null) return false
        const target = scroller.clientWidth - 24
        return Math.abs(canvas.offsetWidth - target) <= tol && Math.abs(layer.offsetWidth - target) <= tol
      },
      { no: anchorPage, tol: 2 },
      { timeout: 10_000 }
    )
    // fit 是第二次 zoom 变化——中心锚仍保持（缩放链一致性）
    await expect.poll(centerPageBox, { timeout: 5_000 }).toBe(anchorPage)
    await expect(win.getByText(`P3 ${PDF_KNOWN_TEXT}`).first()).toBeVisible({ timeout: 10_000 })

    // ── 五、标注原位兼容抽验：fit 后当前页划选高亮——色块渲染在所属页盒内 ──
    const known3 = win.getByText(`P3 ${PDF_KNOWN_TEXT}`).first()
    // [F-FLAKE-02] action 前稳定锚定：贴操作滚动对齐+重查可见——与 settle 门
    // 组合把划选推出 Δ=0 贴行窗（探针 4/5 脱附仅发生于 Δ=0；门+多次协议往返
    // 后 Δ≥15ms 段 7/7 健康）。注意 waitFor('visible') 对旧 span 同样为真
    // （门一 d1-W1 勘注：非判别性断言，安全源=组合时序而非此查本身）。
    // waitFor('visible')=toBeVisible 底层实现同语义同步原语（契约面零变）。
    await known3.scrollIntoViewIfNeeded()
    await known3.waitFor({ state: 'visible' })
    await known3.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible()
    await win.getByRole('button', { name: '高亮' }).click()
    const rect = win.getByTestId('annotation-rect')
    await expect(rect.first()).toBeVisible()
    await expect(rect).toHaveCount(1)
    const inOwnerPage = await win.evaluate((no) => {
      const r = document.querySelector('[data-testid="annotation-rect"]')?.getBoundingClientRect()
      const b = document.querySelector(`[data-page-box="${no}"]`)?.getBoundingClientRect()
      return r !== undefined && b !== undefined
        ? r.top >= b.top - 2 && r.bottom <= b.bottom + 2 && r.left >= b.left - 2 && r.right <= b.right + 2
        : false
    }, anchorPage)
    expect(inOwnerPage, '标注色块落在所属页盒内（页列世界原位）').toBe(true)

    // ── 六、离屏回收（INV-30 e2e 计数上限）：滚到底——远端页 canvas 必卸载 ──
    await win.evaluate(() => {
      const scroller = document.querySelector('[data-page-column="ready"]')?.closest('.overflow-auto') as HTMLElement | null
      if (scroller !== null) scroller.scrollTop = scroller.scrollHeight
    })
    await expect(win.getByText(`P6 ${PDF_KNOWN_TEXT}`).first()).toBeVisible({ timeout: 10_000 })
    const canvasCount = (): Promise<number> =>
      win.evaluate(() => document.querySelectorAll('canvas[data-pdf-canvas]').length)
    // 渲染窗口=可见±1、回收窗=±2：底部稳态 ≤5（总 6 页——恒 6 即未回收，红）
    await expect.poll(canvasCount, { timeout: 5_000 }).toBeLessThanOrEqual(5)
    expect(await canvasCount()).toBeGreaterThanOrEqual(1)

    // ── 七、进度恢复（收官链尾）：底部中心页记账→关 tab flush→重开滚回记忆页 ──
    const lastPage = await centerPageBox()
    expect(lastPage).toBeGreaterThanOrEqual(5)
    // [B4-A R2 §12.3 迁移] 高亮创建已置 unfinalized：关 tab 走自绘二选 Dialog
    // （原生 window.confirm 退役）——点击「关闭」确认关闭
    const tabBar = win.getByRole('tablist', { name: '打开的文献' })
    await tabBar.getByRole('tab').first().getByRole('button').click()
    await expect(win.getByText('修改已自动保存。关闭后，将无法撤销或重做本次打开期间对该文献批注和笔记的修改。', { exact: true })).toBeVisible({ timeout: 5_000 })
    await expect(win.getByRole('dialog').getByRole('button', { name: '关闭', exact: true })).toBeVisible({ timeout: 5_000 })
    await win.getByTestId('close-tab-confirm-yes').click()
    await expect(tabBar.getByRole('tab')).toHaveCount(0)
    await win.getByRole('button', { name: '文献库' }).click()
    await win.getByText('智慧水务 e2e F04 收官文献').first().dblclick()
    await expect(win.getByText(`P${lastPage} ${PDF_KNOWN_TEXT}`).first()).toBeVisible({ timeout: 20_000 })
    await expect(win.getByText(`当前第 ${lastPage} 页`)).toBeVisible()
    await expect.poll(scrollTop, { timeout: 3_000 }).toBeGreaterThan(100)
    await app.close()
  })
})

// ── SR2-F-05 程序滚动单容器收敛（缺陷 A：TabBar 被顶出视口）──
// 首红取证（2026-08-28 实现者探针）：scrollIntoView 会滚所有滚动祖先——包括
// overflow:hidden 的 document viewport（scrollingElement，程序可滚）与 main
// （溢出时）。窄视口+页码跳转后实测 winY 70→130、TabBar bbox 顶出视口顶。
test.describe('reader-scroll —— F-05 程序滚动单容器收敛', () => {
  test.skip(!isTicketDone('SR2-F-05'), '延期：工单 SR2-F-05 未完成')

  test('缺陷 A：窄视口程序滚动（页码跳转+PageDown）只滚阅读器滚动容器——TabBar 恒在视口、外层滚动面零位移', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-f05-'))
    // 建库迁移（同配方：让应用自己完成，不 import src 内部模块）
    await bootstrapMigrations(userData)

    const bytes = createMultiPagePdf(6, PDF_KNOWN_TEXT)
    const sha = createHash('sha256').update(bytes).digest('hex')
    const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    const abs = join(userData, 'files', ...fileRef.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, bytes)
    await seedPaperRow(userData, fileRef, sha, '智慧水务 e2e F05 收敛文献', 'e2e-seed-f05')

    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText('智慧水务 e2e F05 收敛文献').first().dblclick()
    await expect(win.getByText(`P1 ${PDF_KNOWN_TEXT}`).first()).toBeVisible({ timeout: 20_000 })

    // 窄视口：Toolbar flex-wrap 折行增高（辅因）+列宽溢出，构造外层可滚态。
    // [B1] 双侧栏后收右栏还原单栏受试形态（INV-34 断言面零变——本用例受试
    // 面=程序滚动不外溢，非双栏极窄布局；双栏默认开在 480 下主列被挤至零宽
    // 属独立布局议题，呈报交接书 §4，不在本断言承载）
    await win.setViewportSize({ width: 480, height: 500 })
    await win.getByRole('button', { name: '展开或收起研究面板' }).click()
    await expect(win.getByTestId('reader-research')).toHaveCount(0)

    /** 外层滚动面体检（INV-34 断言锚）：viewport（scrollingElement——实测泄漏面，
     *  overflow:hidden 仍可被 scrollIntoView 程序滚动）与 main 双 scrollTop 零位移
     *  +TabBar bbox 顶在视口内+ReaderPage 根 overflow-hidden（防御纵深在位） */
    const outerState = (): Promise<{ docTop: number; mainTop: number; barTop: number; rootOverflow: string }> =>
      win.evaluate(() => {
        // 公共栏和阅读器同在 main 内；两种阅读器布局都把文献标签栏直接放在根下。
        const tabBar = document.querySelector('main [role="tablist"][aria-label="打开的文献"]')
        const readerRoot = tabBar?.parentElement ?? null
        return {
          docTop: document.scrollingElement?.scrollTop ?? -1,
          mainTop: (document.querySelector('main') as HTMLElement | null)?.scrollTop ?? -1,
          barTop: tabBar?.getBoundingClientRect().top ?? -9999,
          rootOverflow: readerRoot === null ? 'missing' : getComputedStyle(readerRoot).overflowY
        }
      })
    const expectOuterStill = async (): Promise<void> => {
      const s = await outerState()
      expect(s.docTop, 'INV-34: 程序滚动不得滚 document viewport（scrollingElement）').toBe(0)
      expect(s.mainTop, 'INV-34: 程序滚动不得滚 main').toBe(0)
      expect(s.barTop, 'TabBar 盒顶不得被顶出视口（缺陷 A 回归锚）').toBeGreaterThanOrEqual(0)
      expect(s.rootOverflow, 'ReaderPage 根防御纵深 overflow-hidden 在位（两分支同形）').toBe('hidden')
      await expect(win.getByRole('tablist', { name: '打开的文献' })).toBeVisible()
    }

    // 程序滚动链一：工具栏页码跳转第 4 页（INV-29 setPage 'to'→段⑤程序滚动）
    await win.getByLabel('跳转到页').fill('4')
    await win.keyboard.press('Enter')
    await expect(win.getByText(`P4 ${PDF_KNOWN_TEXT}`).first()).toBeVisible({ timeout: 10_000 })
    await expect(win.getByText('当前第 4 页')).toBeVisible()
    await expectOuterStill()

    // 程序滚动链二：PageDown 键位滚动步（容器 scrollBy——接管链同不外溢）
    await win.keyboard.press('PageDown')
    await win.waitForTimeout(300)
    await expectOuterStill()
    await app.close()
  })
})
