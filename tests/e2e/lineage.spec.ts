// b3: P7-H
/**
 * [SR2-LG-05] 脉络图 e2e 全链（工单：open / strong——实现时展开）
 *
 * ── 行为层（验收面，蓝图 N3+ROADMAP P7-H 验收行）──
 * - 全链用例组：①脉络页时间线渲染**真实文本**（节点标题/年份可见——宪法
 *   e2e 纪律；[F-BAKRET-01] 原导入草稿链随退役改述，用户裁决 2026-09-30
 *   ——ADR-0022；[F-ALIGN-01] UI 添加节点路径退役——T1 节点改种子直写，
 *   UI 交互面=连线/编辑/保存）；②
 *   滚动容器锚（[T3-P6] pan/zoom 随 SVG 画布退役——scrollTo 后节点文本仍可断言）；
 *   ③时间线真文本 reload 持久（core_idea 编辑持久面随 [A3 F-CONTRACTA-01
 *   2026-10-04] core_idea 全退役删除——节点写链 reload 持久由 T9 调序全流承载
 *   ；[F-UIRES-03 C3] T10 改月全流随改月链退役删除 INV-107）；
 *   ④加边重复端点对拒绝
 *   toast（②U8 起多父守卫文本）；⑤节点单击→侧板「AI 评估与建议」分节
 *   分色呈现（[F-UIRES-03 B2] 三节新序：全文笔记→片段笔记→AI 评估与建议；
 *   AI 条目双击链退役负锚）；⑥片段条目双击→阅读器打开+目标页可见
 *   （B2 后全应用唯一保留双击链）；⑦
 *   自动保存失败路径→退出拦截弹窗（聚合面）——**mock 实现路径注
 *   （门一 N8）：contextIsolation 下 renderer 不可 mock contextBridge；
 *   须 electronApp.evaluate 在 main 侧 patch 写通道 handler，禁静默降级
 *   删用例**
 * - 环境：SYNAPSE_USER_DATA 隔离（e2e-env 既有机制——08/10 同型）；
 *   [F-BAKRET-01] 种子链=launch 前子进程直写库（e2e-env.seedLineageGraph
 *   ——seedPaperRow 同型基建）+[F-VISFB-66 裁定 2] 建边唯一产品路径=锚点拖拽（右键链路退役——T1 随删）
 *
 * ── 文化层 ──
 * - **e2e 原生守卫（双条件，门一 W2 处置）**：skip=自身工单未 done
 *   **或**依赖组（SR2-LG-01~04）任一未 done。翻 done 时占位 test
 *   必须已被全链用例替换——**防作弊闭合=主控收口亲验**。
 * - 完成后：npm run verify 绿 → 人工审查 git diff → 翻 registry
 *
 * ── 实现注（LG-05 交付，主控简报六段裁决落点；[F-BAKRET-01] 种子链改述）──
 * - **守卫修订（主控裁定 5）**：skip 条件从「依赖组∪自身」收敛为**仅依赖组**。
 * - **用例组映射（裁决 1）**：T1=①时间线真文本渲染（种子直写）+②滚动容器锚；
 *   T2=③时间线真文本 reload 持久（[A3] core_idea 编辑持久段退役删——
 *   写链持久面由 T9 拖拽调序全流承载）；T3=④重复加边拒绝
 *   toast（②U8 迁移面）+⑦写通道 patch 失败→保存失败指示条→真聚合脏态→close
 *   拦截两态；T4=⑤侧板「AI 评估与建议」分节分色（B2 三节新序+AI 双击退役
 *   负锚）+⑥片段条目双击跳阅读器目标页可见。
 * - **种子链（[F-BAKRET-01] 改述+[F-ALIGN-01]）**：papers 经 e2e-env.seedPaperRow
 *   （甲=真实 PDF 供⑥跳转与⑤产物重锚；根/乙=幽灵行+year 元数据）；
 *   T1=launch 前 seedLineageGraph 直写节点+右键连线走产品路径（UI 添加节点
 *   随 [F-ALIGN-01] 退役——节点唯一来源=入库/移动两路）；
 *   T2-T9/T-P1b=launch 前 seedLineageGraph 直写库（month/slot 形态
 *   由种子载荷精确控制——UI 链无法表达的月组场景）。[F-UIRES-03 B2] AI
 *   评估+片段种子=launch 前经 e2e-env.seedAiNote/seedAnnotation 直写库
 *   （08 传感器预置+07 导入器链随阅读器 AI 区整删退役——INV-105 后唯一
 *   显示面=脉络侧板，种子直写即断言面）。
 * - **⑦ mock**：app.evaluate 于 main 侧 ipcMain.removeHandler+handle 重注册
 *   'lineage/patch-node' 抛错（[F-ALIGN-01] 通道拆分换名）；退出拦截走
 *   **真聚合链**，close/断言形态=reader-text.spec.ts:285 退出拦截先例同型。
 * - **写落地证据**：编辑后 poll 落点/序到位（store 回填在 await unwrap
 *   之后）再 reload，不用裸 sleep。
 */
import { test, expect, type Locator, type Page } from '@playwright/test'
import { stubDialogsViaEvaluate, scheduleQuitScript } from '../utils/controlled-dialog'
import { lastAttemptRecord } from '../utils/controlled-attempt'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isTicketDone } from '../../tickets/registry'
import {
  FRAME_PAD_LEFT,
  FRAME_PAD_TOP,
  OFFSET_O,
  PITCH_X,
  PITCH_Y,
  capacityOfRow,
  partitionRows,
  positionOf
} from '../../src/renderer/features/lineage/capacity'
import { candidateSlotAt } from '../../src/renderer/features/lineage/card-drag-grid'
import { createMultiPagePdf, createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { expectRectNear, freezeAnimations, zoomProbe } from './geo-probes'
import {
  bootstrapMigrations,
  launch,
  liveDbScript,
  seedAiNote,
  seedAnnotation,
  seedLineageGraph,
  seedPaperRow,
  switchLineageGraph,
  type LineageSeedEdge,
  type LineageSeedNode
} from './e2e-env'

/** 守卫=仅依赖组（主控裁定 5：自身条件收敛，见文件头实现注） */
const DEPS = ['SR2-LG-01', 'SR2-LG-02', 'SR2-LG-03', 'SR2-LG-04'] as const

/** fixture 三篇：根/甲/乙（甲=真实 PDF；根/乙=幽灵行——不打开） */
const PAPERS = [
  { id: 'e2e-lg-root', title: '脉络根文献', year: 2020, real: false },
  { id: 'e2e-lg-a', title: '脉络甲文献', year: 2022, real: true },
  { id: 'e2e-lg-b', title: '脉络乙文献', year: 2023, real: false }
] as const

/** [T3-P6 回炉 T6] 砖砌锚两篇（幽灵行——月组种子载荷直写） */
const BRICK_PAPERS = [
  { id: 'e2e-lg-brick-a', title: '砖砌文献甲（e2e）' },
  { id: 'e2e-lg-brick-b', title: '砖砌文献乙（e2e）' }
] as const

/** 种子载荷：标准树（根→甲/乙——④的重复拒绝场景=对乙再加同端点对边被拒）；
 *  [A3 F-CONTRACTA-01 2026-10-04] coreIdea 种子键随 core_idea 全退役删除 */
function chainSeed(): { nodes: LineageSeedNode[]; edges: LineageSeedEdge[] } {
  return {
    nodes: PAPERS.map((p) => ({
      paperId: p.id,
      title: p.title,
      year: p.year
    })),
    edges: [
      { from: 'e2e-lg-root', to: 'e2e-lg-a', label: '继承甲' },
      { from: 'e2e-lg-root', to: 'e2e-lg-b', label: '' }
    ]
  }
}

/** 时间线节点小卡（DOM .tl-card）——按内含标题文本过滤
 *  [T3-P6] SVG g[data-node-id]→.tl-card[data-node-id]（同名 id 接缝沿承） */
function nodeG(win: Page, title: string) {
  return win.locator('.tl-card[data-node-id]').filter({ hasText: title })
}

/**
 * [F-VISFB-67 轮 4 W-3] 归一化框宽读数（生产同式）：computed width−padL−padR−
 * borderL−borderR（五值 evaluate 浮点直读——use-capacity-layout
 * readFrameContentWidth 同式；e2e 期望域与生产输入域同源，raw 直读=两域
 * 分叉隐患）。T6/γ1/γ2/γ4 消费。
 */
async function contentWidthOf(loc: Locator): Promise<number> {
  return loc.evaluate((el) => {
    const cs = getComputedStyle(el)
    return (
      parseFloat(cs.width) -
      parseFloat(cs.paddingLeft) -
      parseFloat(cs.paddingRight) -
      parseFloat(cs.borderLeftWidth) -
      parseFloat(cs.borderRightWidth)
    )
  })
}

/** 建库迁移第一跳（reader-text 同型：不 import src 内部模块） */
async function firstHop(userData: string): Promise<void> {
  await bootstrapMigrations(userData)
}

/** 种子三篇（甲真实 PDF+year 元数据——T1 UI 添加节点取元数据；根/乙幽灵行） */
async function seedLineagePapers(userData: string): Promise<void> {
  for (const p of PAPERS) {
    if (!p.real) {
      const ghostSha = createHash('sha256').update(`lg-ghost-${p.id}`).digest('hex')
      const ghostRef = `${ghostSha.slice(0, 2)}/${ghostSha.slice(2, 4)}/${ghostSha}.pdf`
      await seedPaperRow(userData, ghostRef, ghostSha, p.title, p.id, { year: p.year })
      continue
    }
    const bytes = createTinyPdf(`${p.title} ${PDF_KNOWN_TEXT}`)
    const sha = createHash('sha256').update(bytes).digest('hex')
    const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    const abs = join(userData, 'files', ...fileRef.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, bytes)
    await seedPaperRow(userData, fileRef, sha, p.title, p.id, { year: p.year })
  }
}

/** reload 后回脉络视图并等画布 ready（store 模块随 reload 重置→重 load） */
async function reloadToLineage(win: Page): Promise<void> {
  await win.reload()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
}

test.describe('脉络图 e2e 全链（导入/渲染/编辑保存/侧板跳转）', () => {
  const pending = DEPS.filter((d) => !isTicketDone(d))
  test.skip(pending.length > 0, `延期：依赖工单未完成 [${pending.join(', ')}]`)


  /**
   * T2=验收面③：时间线真文本 reload 持久（[T3-P6 主控裁决] 拖拽 x/y
   * 持久随自由拖拽退役——P8 槽位重排接缝；持久锚=年份头/月标签/小卡
   * 题名）。同一 launch 两轮 reload。
   * [A3 F-CONTRACTA-01 2026-10-04] core_idea 编辑持久段随 core_idea 全退役
   * 删除（编辑对话框+详情面板 idea 区+写链同批退役——「核心想法」语义由全文
   * 笔记 notes.contentMd 承接）；节点写链 reload 持久面由 T10 改月全流承载。
   */
  test('T2 时间线真文本 reload 持久', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-t2-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, chainSeed())

    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })

    // ③[退役改写] 拖拽 x/y 持久段随自由拖拽退役（P8 槽位重排接缝）→
    //   时间线真文本持久锚：reload→年份头/月标签/小卡题名仍在
    await reloadToLineage(win)
    expect(await win.locator('.tl-year-num').allTextContents()).toEqual(['2020', '2022', '2023'])
    await expect(win.locator('.month-tag').first()).toHaveText('未定月 · 1 篇')
    await expect(win.getByText('脉络根文献')).toBeVisible()

    // [A3] 退役面负锚：节点菜单无「编辑核心想法」项+详情面板（选中态挂载后）
    // 无 idea 区。菜单关闭=透明遮罩点击（ESC 归 Dialog 域不关菜单——NodeMenu
    // 头注口径）；遮罩 fixed inset-0 全屏——右键菜单恰锚在卡片鼠标位上方，
    // 点卡片=点中菜单本体被拦截，须坐标点击画布空白处落遮罩（RR2 主控亲执：
    // executor 首版两击选卡策略被菜单拦截 60s 超时实测）
    const cardA = nodeG(win, '脉络甲文献')
    await cardA.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await cardA.click({ button: 'right' })
    await expect(win.getByTestId('lineage-node-menu')).toBeVisible()
    await expect(
      win.getByTestId('lineage-node-menu').getByRole('menuitem', { name: '编辑核心想法' })
    ).toHaveCount(0)
    await win.mouse.click(50, 520) // 画布空白落透明遮罩——关菜单
    await expect(win.getByTestId('lineage-node-menu')).toHaveCount(0)
    await cardA.click() // 选中——面板挂载
    await expect(win.getByTestId('lineage-side-panel')).toBeVisible()
    await expect(win.getByTestId('lineage-side-idea')).toHaveCount(0)

    await app.close()
  })

  /**
   * T3=验收面④⑦：重复加边（同端点对）→CONFLICT toast（②U8 多父守卫退役迁移）；
   * 写通道 main 侧 patch 抛错（N8）→保存失败指示条→真聚合脏态→close
   * 拦截两态（取消保持/确认 destroy）。
   */
  test('T3 重复加边拒绝 toast+保存失败→脏态退出拦截两态（②批：多父守卫随 kind 体系退役——拒绝面迁移）', async () => {
    test.slow() // 退出拦截 close 两态+poll
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-t3-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    // 三卡同月单行：root 居中、甲左、乙右，根→甲/乙均为相邻边，最终门前置
    // 几何合法。重复加边对、边数 2、后续拖拽调序与保存失败语义不变；同月
    // 共视继续锁定 CI 画线前置，禁运行时自适应补救。
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2022, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2022, month: 5, slot: 0 },
        { paperId: 'e2e-lg-b', title: '脉络乙文献', year: 2022, month: 5, slot: 2 }
      ],
      edges: [
        { from: 'e2e-lg-root', to: 'e2e-lg-a', label: '继承甲' },
        { from: 'e2e-lg-root', to: 'e2e-lg-b', label: '' }
      ]
    })

    // [64-e2e-hang] T3 测 cancel/confirm 真两态（自带 dialog 桩）——退出 e2e-env
    // 默认 seam（SYNAPSE_E2E_QUIT_AUTOCONFIRM=1 短路 confirmQuit 使 cancel 态不可达）。
    const app = await launch(userData, { SYNAPSE_E2E_QUIT_AUTOCONFIRM: '0' })
    const win = await app.firstWindow()
    // [T3 CI 修] 视口固定 1024×768=CI runner 虚拟屏档（本地默认 1280×860 与
    // CI 布局分叉——两平台统一直拖径先例 F-CIFLK-01；调序落点安全带随档锁定）
    await win.setViewportSize({ width: 1024, height: 768 })
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })

    // [F-VISFB-66 裁定 2] 拒绝面迁移=拖拽径二次画同对：唯一建边径=锚点显式
    // 拖拽（右键链路退役）；查重单点驻 store（duplicate=即时 toast 不入队——
    // S4 连画后同对再画拒绝语义等价迁移；service CONFLICT flush 链入口消失，
    // 该行为面由 lineage-store-write 单测〔drawEdge CONFLICT stub 驱动〕承载
    // ——比对档 unit2-e2e-compare.md 在案）
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-solid').click()
    const root = nodeG(win, '脉络根文献')
    const cardB = nodeG(win, '脉络乙文献')
    // [CI 收口修=F-CIFLK-01 锚回归+四修终态] 旧 T3 滚动锚随 66 改写丢失：CI
    // 1024×768 下 root（2020 顶段）与乙（同月分行错位后 ~780>768）**不可共视**
    // （span≈605>视口半高）——固定 scrollIntoView 单卡锚治不了双端拖拽；四修
    // 终版=种子几何主修（root 移同月 slot0，span 144 恒共视=两平台统一直拖径；
    // 运行时补偿径三现否决史=flake 台账 F-CIFLK-01 条）。behavior=instant
    // 硬化（k1-W2 先例同型）。
    await root.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }))
    const rbT3 = await root.boundingBox()
    if (rbT3 === null) throw new Error('T3 源卡不可见')
    await win.mouse.move(rbT3.x + rbT3.width - 2, rbT3.y + rbT3.height / 2)
    await win.mouse.down()
    // [CI 四修] 判定阈值=完整入容器即可（0.75 上带对末位卡几何永不可达=
    // 三现根因）。v214 §6-1：程序化滚动安全网分支删除，本判定转共视前置
    // 锁——失守=种子被改写回归（同月共视原则），红而非自适应补救。
    const dropVisible = async (): Promise<boolean> => {
      const b = await cardB.boundingBox()
      if (b === null) return false
      const t = await win.evaluate(() => {
        const el = document.querySelector('.timeline')
        if (el === null) throw new Error('.timeline 不在场')
        const r = el.getBoundingClientRect()
        return { top: r.top, bottom: r.bottom }
      })
      return b.y >= t.top && b.y + b.height <= t.bottom
    }
    if (!(await dropVisible())) {
      throw new Error('T3 乙卡未完整入容器——种子同月共视前提失守（F-CIFLK-01 先例：禁运行时自适应补救，回种子级共视设计）')
    }
    const bbT3 = await cardB.boundingBox()
    if (bbT3 === null) throw new Error('T3 目标卡不可见')
    await win.mouse.move(bbT3.x + 2, bbT3.y + bbT3.height / 2, { steps: 4 })
    await win.mouse.up()
    await expect(win.getByText('两节点间已存在连线')).toBeVisible({ timeout: 10_000 })
    // 拒绝不入队——会话恒 clean（行内错误零残留）+边数种子值（2 条）
    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0, { timeout: 10_000 })
    await expect(win.locator('svg.tl-edges path.tl-edge')).toHaveCount(2, { timeout: 10_000 })
    await win.getByTestId('lineage-tool-select').click()

    // ⑦ main 侧 patch 写通道 handler 抛错（系统型——票面 N8 注字面）
    await app.evaluate((electronMod) => {
      const ipcMain = (
        electronMod as unknown as {
          ipcMain: {
            removeHandler(channel: string): void
            handle(channel: string, handler: () => Promise<never>): void
          }
        }
      ).ipcMain
      // [F-ALIGN-01] 写通道=patch-node（upsert-node 随新建路退役换名）
      ipcMain.removeHandler('lineage/patch-node')
      ipcMain.handle('lineage/patch-node', async () => {
        throw new Error('模拟写库失败（e2e 桩）')
      })
    })

    // 写失败触发=[F-UIRES-03 C3] 改月写通道随改月链退役（INV-107）→月内
    //   拖拽调序承载（同一 patch-node 失败面：reorder 落定入暂存→保存→
    //   handler 已 patch 抛错→error 保存态）；[A3 F-CONTRACTA-01] 对话框
    //   写通道同批退役（历史沿革）
    // [F-CIFLK-01] 拖拽前滚动锚：CI runner 虚拟屏 1024×768 钳制窗口→月框
    //   内容宽落入低容量区→同月双卡分行错位（PITCH_Y 144）推乙卡出视口
    //   底缘（CI trace 实测中心 y≈780>768）——attached 查询的 boundingBox
    //   返回视口外坐标，mouse.down 落空=拖拽会话不启动（置入槽零渲染，
    //   四 run 确定性红）。T5 :321 滚动锚同型；滚后重取双卡坐标（视口系
    //   随滚动变——禁用拖前快照）。behavior 显式 instant（k1-W2：防
    //   未来 scroll-behavior:smooth 声明引入动画中间态坐标——现渲染面
    //   零该声明，一词硬化结构性免疫）。
    const bCard = nodeG(win, '脉络乙文献')
    await bCard.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }))
    const bBox = await bCard.boundingBox()
    const aBox = await nodeG(win, '脉络甲文献').boundingBox()
    if (bBox === null || aBox === null) throw new Error('调序双卡不可见')
    // [F-CIFLK-01 d1-N1] 滚后视口内兜底：出视口=布局/滚动异常须直接红
    //   ——间接签名=下游 5s toHaveText 超时（本票四 run 红的诊断成本所在）
    const vpH = await win.evaluate(() => window.innerHeight)
    if (bBox.y + bBox.height / 2 > vpH || aBox.y + aBox.height / 2 > vpH) {
      throw new Error(
        `调序双卡滚后仍出视口（乙 y=${Math.round(bBox.y + bBox.height / 2)} 甲 y=${Math.round(
          aBox.y + aBox.height / 2
        )} 视口高=${vpH}）`
      )
    }
    await win.mouse.move(bBox.x + bBox.width / 2, bBox.y + bBox.height / 2)
    await win.mouse.down()
    // [T3 CI 修] 落点=甲右 1/4（插甲后=真调序 [甲,乙,root]）。旧左 1/4（插甲前）
    // 在 1024 档 x≈158 压在时间线容器左缘横滚自动滚动带+nav 覆盖区：拖拽驻留期
    // 横滚持续左滚推框左缘越过指针→松手按 INV-98「源月框外=回弹不写」正确触发
    // →零 dirty 恒 disabled（CI 44315413077 实测+本地压视口插桩复现）。右 1/4
    // x≈281 距左右两缘均远，两视口档均无横滚带介入。
    await win.mouse.move(aBox.x + aBox.width * 0.75, aBox.y + aBox.height / 2, { steps: 6 })
    await expect(win.locator('.drag-slot:not(.cand)')).toHaveText('置 入', { timeout: 5_000 })
    await win.mouse.up()
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 10_000 })
    await win.getByTestId('lineage-save-btn').click()
    const statusBar = win.getByTestId('lineage-save-error')
    await expect(statusBar).toBeVisible({ timeout: 10_000 })
    await expect(statusBar).toHaveText(/保存失败：/)
    await expect(win.getByTestId('lineage-save-retry')).toBeVisible()

    // 退出拦截（真聚合链：store error→useLineageDirty→App effect→main 缓存；
    // effect+IPC 往返毫秒级，1s 缓冲后 close——reader-text.spec 同型两态）
    await win.waitForTimeout(1_000)
    const aliveWindows = (): Promise<number> =>
      app
        .evaluate((electronMod) =>
          (electronMod as unknown as { BrowserWindow: { getAllWindows(): Array<{ isDestroyed(): boolean }> } })
            .BrowserWindow.getAllWindows()
            .filter((w) => !w.isDestroyed()).length
        )
        .catch(() => -1) // -1=主进程已退出（比窗口归零更强的终局信号）
    // T3 两态安排：受控 Linux main 的 quit 确认在 native-dialog-policy 受控分支
    // 消费（evaluate 桩拦不到委托前的策略面）——经 attempt FIFO 严格排队；
    // win legacy 走同款 evaluate 窄桩（迁移前同款）
    const arrangeQuitResponse = async (response: number): Promise<void> => {
      if (process.platform === 'win32') await stubDialogsViaEvaluate(app, { messageResponse: response })
      else scheduleQuitScript((lastAttemptRecord() as { attemptDir: string }).attemptDir, [response === 0 ? 0 : 1])
    }
    const closeMain = (): Promise<unknown> =>
      app.evaluate((electronMod) => {
        ;(
          electronMod as unknown as {
            BrowserWindow: { getAllWindows(): Array<{ close(): void }> }
          }
        ).BrowserWindow.getAllWindows()[0]?.close()
      })
    // 取消（response 1）：preventDefault 生效——窗口保持
    await arrangeQuitResponse(1)
    // [64-e2e-hang 收尾] closeMain 的 evaluate 往返可与「握手→确认→销毁→全链
    // 退出」竞态（进程在往返途中退出→transport 断拒「Target closed」——主控
    // 2026-10-18 全量 e2e 实录）；两态调用一律吞拒，窗口生死断言由下方
    // aliveWindows 轮询承载（app.close() 同型防御 383 行先例）。
    await closeMain().catch(() => undefined)
    await expect.poll(aliveWindows).toBe(1)
    // 确认（response 0）：destroy 强制关闭——窗口归零
    await arrangeQuitResponse(0)
    await closeMain().catch(() => undefined)
    await expect.poll(aliveWindows).toBeLessThan(1)
    await app.close().catch(() => undefined)
  })

  /**
   * T4=验收面⑤⑥（[F-UIRES-03 B2] 改写；[RR1-B] 页级维 fixture 化）：种子直写
   * （seedAiNote/seedAnnotation launch 前落库——08 传感器链退役后 AI 评估显示面
   * 唯一=脉络侧板）→节点单击→侧板三节新序+「AI 评估与建议」分节分色→AI 条目
   * 双击退役负锚（不跳）→片段条目双击→阅读器打开+目标页文本层可见（甲=多页
   * fixture〔createMultiPagePdf(3)——每页单行 P<n> 文本〕+annotation page=1。
   * 判别面=总线跳转链（视图切换）+文档加载+多页文本层渲染（P2 行在场=文档
   * 装载证明）+页级停驻判别（sr-only 页码指示「当前第 2 页」——[F-LOCATE-01]
   * 修复后回补：setPage 早到页码不再被 totalPages=0 窗口吞 0，页码/滚动两侧
   * 分工见 INV-118）；seedLineagePapers 固定单页形态束缚故 T4 自种甲文献）。
   */
  test('T4 侧板三节新序+AI 评估分色→AI 双击退役负锚→片段双击跳阅读器目标页', async () => {
    // F-02 批 2：跳页兼容（exact 层经目标页盒文本层验证）——逐测守卫（describe
    // 级 DEPS 之外单列，T1~T3 不被 F-02 绑架）
    const pendingF02 = ['SR2-F-02'].filter((d) => !isTicketDone(d))
    test.skip(pendingF02.length > 0, `延期：依赖工单未完成 [${pendingF02.join(', ')}]`)
    test.slow() // PDF 加载+双段跳转链
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-t4-'))
    await firstHop(userData)
    // [RR1-B] T4 自种三篇（seedLineagePapers 甲分支固定 createTinyPdf 单页——
    // 页级导航维不可判；甲换 createMultiPagePdf(3) 每页单行「P<n> <text>」页序
    // 可断言；根/乙=幽灵行同 seedLineagePapers 形态）
    for (const p of [PAPERS[0], PAPERS[2]]) {
      const ghostSha = createHash('sha256').update(`lg-ghost-${p.id}`).digest('hex')
      await seedPaperRow(
        userData,
        `${ghostSha.slice(0, 2)}/${ghostSha.slice(2, 4)}/${ghostSha}.pdf`,
        ghostSha,
        p.title,
        p.id,
        { year: p.year }
      )
    }
    const bytesA = createMultiPagePdf(3, PDF_KNOWN_TEXT)
    const shaA = createHash('sha256').update(bytesA).digest('hex')
    const fileRefA = `${shaA.slice(0, 2)}/${shaA.slice(2, 4)}/${shaA}.pdf`
    const absA = join(userData, 'files', ...fileRefA.split('/'))
    mkdirSync(dirname(absA), { recursive: true })
    writeFileSync(absA, bytesA)
    await seedPaperRow(userData, fileRefA, shaA, '脉络甲文献', 'e2e-lg-a', { year: 2022 })
    await seedLineageGraph(userData, chainSeed())
    // [F-UIRES-03 B2] 种子直写（launch 前）：AI 评估两行（Q1 一审=真实 PDF 引文
    // 锚；divergence 裁决=篇级）+片段一行（page=1 即 0 基第 2 页——[RR1-B] 页级
    // 导航断言面：侧板条目显示「p.2 · 高亮」，双击后目标=第 2 页非开篇页）
    await seedAiNote(userData, {
      id: 'e2e-lg-ai-q1',
      paperId: 'e2e-lg-a',
      role: 'first-read',
      question: 'Q1',
      model: 'e2e-lg-model',
      quoteText: PDF_KNOWN_TEXT,
      prefixText: '',
      suffixText: '',
      anchorPage: 1,
      contentMd: '脉络侧板 AI 一读笔记（e2e 真实文本锚）'
    })
    await seedAiNote(userData, {
      id: 'e2e-lg-ai-div',
      paperId: 'e2e-lg-a',
      role: 'adjudicate',
      question: 'divergence',
      model: 'e2e-lg-model',
      quoteText: '',
      prefixText: '',
      suffixText: '',
      anchorPage: null,
      contentMd: '脉络侧板裁决分节条目（e2e）'
    })
    await seedAnnotation(userData, {
      id: 'e2e-lg-ann-1',
      paperId: 'e2e-lg-a',
      page: 1,
      kind: 'highlight',
      color: 'yellow',
      quoteText: PDF_KNOWN_TEXT,
      prefixText: '',
      suffixText: '',
      startOffset: 0,
      endOffset: 8,
      comment: ''
    })

    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 1280, height: 860 })

    // 脉络→单击甲节点（[F-BAKRET-01] 图已种子）
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await nodeG(win, '脉络甲文献').click()

    // ⑤侧板三节新序（DOM 序）+分节分色+真实文本（question 组分节×组内 role
    //    标签×QUESTION_COLOR 分色单源）
    await expect(win.getByTestId('lineage-side-meta')).toHaveAttribute('data-binding', 'paper')
    await expect(win.getByTestId('panel-star')).toHaveAttribute('title', '星标') // [F-DBCAMP-01 DB-4 / F-STAR-01 A4] 星标点亮（未标记文案——原「即将开放」禁用态随 DB-4 退役）
    // [A3 F-CONTRACTA-01 2026-10-04] core_idea 侧板渲染面随全退役删除——
    // 面板无 idea 区（负锚；原「脉络甲的核心 idea」文本锚消亡）
    await expect(win.getByTestId('lineage-side-idea')).toHaveCount(0)
    // [B2] 三节新序=DOM 序（h4 标题数组）；[B3] 前置引用分节（信息区后笔记
    // 节前）——四节序=引用→全文笔记→片段笔记→AI 评估与建议
    await expect
      .poll(
        async () =>
          await win
            .locator('[data-testid="lineage-side-panel"] h4')
            .evaluateAll((els) => els.map((e) => e.textContent))
      )
      .toEqual(['引用', '全文笔记', '片段笔记', 'AI 评估与建议'])
    const aiSection = win.getByTestId('lineage-side-ai-notes')
    await expect(aiSection.getByRole('heading', { name: '第一问：核心 idea 是什么' })).toBeVisible({ timeout: 10_000 })
    await expect(aiSection.getByRole('heading', { name: '分歧报告' })).toBeVisible()
    const q1Entry = aiSection.locator('div[data-question="Q1"] div[data-ai-note-id]').first()
    await expect(q1Entry).toHaveAttribute('data-ai-note-id', 'e2e-lg-ai-q1')
    // 分色：Q1 色块=annotation-yellow；divergence 色块=danger（两色相异即分色证据）
    await expect(q1Entry.locator('span[aria-hidden]')).toHaveAttribute(
      'style',
      /--annotation-yellow/
    )
    const divEntry = aiSection.locator('div[data-question="divergence"] div[data-ai-note-id]').first()
    await expect(divEntry.locator('span[aria-hidden]')).toHaveAttribute('style', /--danger/)
    // 条目真实文本（渲染出真实文本红线）
    await expect(win.getByText('脉络侧板 AI 一读笔记（e2e 真实文本锚）')).toBeVisible()
    await expect(win.getByText('脉络侧板裁决分节条目（e2e）')).toBeVisible()
    // [B2] AI 条目纯展示（dblClick 不跳——全应用唯一保留双击链=片段条目）。
    // 阅读器未开的判定面=reader-aside 专属 testid（PDF 引文文本不可作负锚——
    // 侧板条目 quote=同一引文，脉络视图内恒在场）
    await q1Entry.dblclick()
    await win.waitForTimeout(500) // 负向观察窗（错实现下跳转链 ~100ms 内切视图）
    await expect(win.getByTestId('reader-aside')).toHaveCount(0)
    await expect(nodeG(win, '脉络甲文献')).toBeVisible() // 仍在脉络视图

    // ⑥片段条目（片段笔记节——真实引文+1 基页码显示：page=1 0 基→「p.2」）
    //   双击→总线→App 切阅读器→PDF 加载→目标页文本层渲染（P2 行在场）。
    //   [F-LOCATE-01 已修复·页级停驻判别回补] 判别面=总线跳转链（视图切换）+
    //   文档加载+多页文本层渲染（P2 行在场=文档装载证明）+sr-only 页码指示
    //   （TabState.page 单源镜像——缺陷在案时的探针指纹即「当前第 1 页」终态，
    //   现断言「当前第 2 页」：setPage 早到页码不被 totalPages=0 吞 0+段⑤就绪
    //   补滚停驻目标页——页码/滚动两侧分工见 INV-118）。
    const fragments = win.getByTestId('lineage-side-fragments')
    const fragEntry = fragments.locator('[data-fragment-id="e2e-lg-ann-1"]').first()
    await expect(fragEntry).toBeVisible({ timeout: 10_000 })
    await expect(fragEntry).toContainText('p.2 · 高亮')
    await expect(fragEntry).toContainText(PDF_KNOWN_TEXT)
    await fragEntry.locator('button').dblclick()
    await expect(win.getByText(`P2 ${PDF_KNOWN_TEXT}`).first()).toBeVisible({ timeout: 20_000 })
    // [F-LOCATE-01] 页级停驻判别（annotation page=1 0 基→1 基显示 2）：p.sr-only
    // 页码指示全仓唯一（ReaderPageView），文本「共 N 页，当前第 X 页，标注 Y 条」
    // ——旧实现（setPage 撞 totalPages=0 被吞）终态=「当前第 1 页」必红。
    // **双通道耦合（RR1-3）**：T4 绿存在双通道（件① setPage 直供页码/件②
    // flashAnnotation 滚动补偿经滚动位置回写）——M1 实证①缺位时 T4 仍绿（②
    // 补偿链在）、M2 实证②缺位时 T4 仍绿（①段⑤就绪补滚独立承载）；触及
    // flashAnnotation→滚动→回写链的改动须重估本判别矩阵
    await expect(win.locator('p.sr-only')).toContainText('当前第 2 页', { timeout: 10_000 })

    await app.close()
  })

  /**
   * T6=[F-SLOTGRID-01 U1] 砖砌卡槽网格真机锚（瀑布错位退役——inline
   * margin-left 断言随机制删除）：默认视口一行容多卡不换行（T1-T5 单卡
   * 每框=零判别力）——窄窗 720px（〔F-VISFB-67 后〕地板 577→W_content≈551
   * →N=3/M=2，5 卡=[3,2] 两行确证换行——旧「每行 1 卡」形态随窄视口分行
   * 退役 extinct）+5 卡同月 fixture；**期望值=capacity.ts 同源计算**
   * （W=contentWidthOf 归一化实测〔生产同式——轮 4 W-3〕→partitionRows
   * 派生行数/每行卡数——公式驱动断言替代硬编码坐标，设计 §6 策略）；奇行
   * 错位=o=100 实测（行 1 首卡 x−行 0 首卡 x=100）；跨行 y 递增；卡零
   * inline margin-left+零 rowshift 残留（瀑布退役双负锚）。
   */
  test('T6 [F-SLOTGRID-01] 砖砌网格：窄窗 5 卡同月→行容器分行=capacity 同源公式+奇行错位 100+零 margin-left 残留', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-t6-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    // 追加 2 篇幽灵行（月组种子载荷直写）
    for (const p of BRICK_PAPERS) {
      const sha = createHash('sha256').update(`lg-ghost-${p.id}`).digest('hex')
      const ref = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
      await seedPaperRow(userData, ref, sha, p.title, p.id)
    }
    // 5 卡同月（2020-05）：PAPERS 三篇改同年同月+砖砌两篇（slot=种子序）
    await seedLineageGraph(userData, {
      nodes: [
        ...PAPERS.map((p) => ({ paperId: p.id, title: p.title, year: 2020, month: 5 })),
        ...BRICK_PAPERS.map((p) => ({ paperId: p.id, title: p.title, year: 2020, month: 5 }))
      ],
      edges: []
    })

    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 1280, height: 860 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })

    // [回炉 r1 d1-N8] 硬编码锚：默认宽档（1280）首行卡数===3（裸数字——
    // 非公式派生；W≈570→N=3 实测锚。全链公式断言的同源自引用恒真防线）
    await expect
      .poll(async () => await win.locator('.month-frame').first().locator('.tl-row').first().locator('.tl-card').count(), { timeout: 5000 })
      .toBe(3)

    // 窄档换行面：720（〔F-VISFB-67 后〕地板 [3,2] 两行确证换行——旧每行
    // 1 卡形态 extinct）
    await win.setViewportSize({ width: 720, height: 800 })

    // 单月框 5 卡+月标签计数
    const frame = win.locator('.month-frame').first()
    expect(await frame.locator('.tl-card').count()).toBe(5)
    await expect(win.getByText('5 月 · 5 篇')).toBeVisible()

    // [F-SLOTGRID-01 U1→轮 4 W-3] W 实测=归一化内容盒宽（contentWidthOf——
    // 生产同式，transform 正交）→capacity.ts 同源期望（公式驱动）
    const w = await contentWidthOf(frame)
    // [轮 4 W-3] 直断言：W=raw computed−pad−border（扣减量实测≈26~27.2——
    // used/declared 两口径；raw 直读=两域分叉即红）
    const rawW = await frame.evaluate((el) => parseFloat(getComputedStyle(el).width))
    expect(w, `W=归一化读数（raw ${rawW.toFixed(1)} 扣 ${ (rawW - w).toFixed(1) }）`).toBeLessThan(rawW - 20)
    const rowsExpected = partitionRows(5, w)
    expect(
      rowsExpected.length,
      `T6 换行确证（W=${w.toFixed(1)}→行数 ${rowsExpected.length}>1——一行放得下则此锚红）`
    ).toBeGreaterThan(1)
    // poll 至 W 量测落地（RO→rAF→重渲染分行——unmeasured 单行降级态先渲染一帧）
    await expect
      .poll(async () => await frame.locator('.tl-row').count(), { timeout: 5000 })
      .toBe(rowsExpected.length)
    const rowCards = []
    for (let r = 0; r < rowsExpected.length; r++) {
      rowCards.push(await frame.locator('.tl-row').nth(r).locator('.tl-card').count())
    }
    expect(rowCards, `T6 每行卡数=partitionRows 同源（W=${w.toFixed(1)}）`).toEqual(
      rowsExpected.map((row) => row.length)
    )
    // 奇行 .odd 挂类（错位相位 o=100 承载——行号奇偶与类一致）
    const oddFlags = await frame.locator('.tl-row').evaluateAll((els) =>
      els.map((e) => e.classList.contains('odd'))
    )
    expect(oddFlags).toEqual(rowsExpected.map((_, r) => r % 2 === 1))
    // 奇行错位实值：行 1 首卡 x−行 0 首卡 x=o=100（呈裁点 1 定值——zoom=1 档）
    const x0 = (await frame.locator('.tl-row').nth(0).locator('.tl-card').first().boundingBox())!.x
    const x1 = (await frame.locator('.tl-row').nth(1).locator('.tl-card').first().boundingBox())!.x
    expect(Math.abs(x1 - x0 - 100), `T6 奇行错位=o=100 实测（x1−x0=${(x1 - x0).toFixed(1)}±0.5px）`).toBeLessThanOrEqual(0.5)
    // 瀑布退役双负锚：卡零 inline margin-left+零 rowshift 残留（在场即红）
    expect(
      await frame.locator('.tl-card').evaluateAll((els) =>
        els.every((e) => (e as HTMLElement).style.marginLeft === '')
      )
    ).toBe(true)
    expect(await frame.locator('.tl-card.rowshift').count()).toBe(0)
    // 跨行实证：末行首卡 y 严格大于首行首卡（换行真发生——非同行右移）
    const yFirst = (await frame.locator('.tl-row').nth(0).locator('.tl-card').first().boundingBox())!.y
    const yLast = (
      await frame.locator('.tl-row').nth(rowsExpected.length - 1).locator('.tl-card').first().boundingBox()
    )!.y
    expect(yLast).toBeGreaterThan(yFirst)

    await app.close()
  })

  /**
   * T6n [F-ROUTE-02 U5 非空卫族普查——R1/R2 同族（裁决部 W 级承接）]：
   * dataset.nodeId 读点非空卫。[F-SLOTGRID-01 U1 勘正] 历史「T6 期望 Map
   * 按 ids 保序构造——'' 键恰好映射自身期望值」的 margin-left 判别盲区
   * 论证随瀑布断言退役改述：T6 现为行容器结构断言（dataset.nodeId 仍为
   * e2e/路由结构锚——空读卫独立承载）；既有 T6 断言面受 test-surface
   * 精确签名冻结（用例内增长=MISSING_CASE），本卫以独立用例承载（夹具
   * 沿 T6 同型），钉「卡集全携带非空 data-node-id」属性契约
   * （LineageTimelineCard 写入面）。
   */
  test('T6n [U5 普查] nodeId 非空卫：卡集 data-node-id 全非空（R1/R2 同族）', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-t6n-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    for (const p of BRICK_PAPERS) {
      const sha = createHash('sha256').update(`lg-ghost-${p.id}`).digest('hex')
      const ref = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
      await seedPaperRow(userData, ref, sha, p.title, p.id)
    }
    await seedLineageGraph(userData, {
      nodes: [
        ...PAPERS.map((p) => ({ paperId: p.id, title: p.title, year: 2020, month: 5 })),
        ...BRICK_PAPERS.map((p) => ({ paperId: p.id, title: p.title, year: 2020, month: 5 }))
      ],
      edges: []
    })

    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 720, height: 800 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    const ids = await win.locator('.month-frame .tl-card').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.nodeId ?? ''))
    expect(ids.length, 'T6n 卡集在场（5 卡——同 T6 夹具）').toBe(5)
    expect(ids.filter((x) => x === '').length, 'T6n nodeId 非空卫（data-node-id 缺席即红）').toBe(0)
    await app.close()
  })

  /**
   * T-P1b=[批 3 迁移；T3-P7A 裁决部首日兑现] resize 不错位真机直证：
   * setViewportSize 两档（〔F-VISFB-67 轮 3 W1 连锁〕**1520→1280 跨地板**——
   * 亚默认 resize 覆盖随地板化结构性退役：.tl-content min-width 使亚默认档
   * contentW 恒 717，原 1280→1000 收窄直证面 extinct）→ResizeObserver 重算
   * →（a）首条树边（根→甲）route=grid（首条树边=车道网格绕行态
   * 〔F-LANEGRID-01 B2 RouteTag 单态化〕；观测窗=path[data-route]
   * 可见层属性，99eacd5e 落）；（b）grid 由卡位派生非 contentW 锚定（走廊
   * 时代 laneX=contentW−48+9×lane 参数族谓词随绕右形态退役）——收窄只削
   * 内容右缘、卡零迁移，故断言面=路径对内容盒左缘偏移两档全等（卡锚定
   * 几何内容坐标不变性——若路径 stale 而卡迁移即错位红）+线-卡 y 相对关系
   * 恒定；（c）跨年边不穿月标（路径段化采样 128 点折线段 vs .month-tag
   * rect 线段-矩形判交——zigzag 路径 bbox 角区与月标恒相交而路径几何
   * 净空，bbox 级判交假阳性，批 3 探针实证 tagHit=true 且路径距月标
   * ≥14px）。
   * [回炉 W3 守卫边界] grid 由卡位派生，两档 d 全等为批 3 探针实证——
   * stale 路径区分=contentW poll+route 复核弱守卫；强守卫（收窄触发卡
   * 换行重排）由 T6 网格分行用例承载（[F-SLOTGRID-01 U1] 网格布局下
   * 本例夹具单卡每框=卡零迁移，换行重排面归 T6；主控挂账知悉）。
   */
  test('T-P1b resize 直证：两档视口→route=grid+路径卡锚定几何两档全等+线-卡 y 相对关系恒定', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-p1b-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, chainSeed())

    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    // [F-VISFB-67 轮 3 W1 连锁] 档一改 1520：.tl-content min-width（边层铺满
    // 承载）使亚默认档 contentW 恒 717 不再随视口收窄——原 1280→1000 收窄
    // 直证前提退役；两档改 1520→1280 跨地板沿真实 W/contentW 变化（240px>
    // poll 门槛 200——单卡每框夹具卡零迁移前提保持）
    await win.setViewportSize({ width: 1520, height: 860 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })

    // 量测单 evaluate 原子取（viewport 坐标同拍——path bbox/content 左缘/
    // 宽度/卡 y 混算坐标系即错位，P7B 首跑实证沿承）
    const measure = async (): Promise<{ route: string; bboxX: number; contentLeft: number; contentW: number; relY: number }> =>
      win.evaluate(() => {
        const path = document.querySelector('svg.tl-edges path.tl-edge') as SVGPathElement | null
        const ct = document.querySelector('.tl-content') as HTMLElement | null
        const card = document.querySelector('.tl-card') as HTMLElement | null
        if (path === null || ct === null || card === null) {
          return { route: '', bboxX: -1, contentLeft: -1, contentW: -1, relY: 0 }
        }
        const pr = path.getBoundingClientRect()
        const cr = ct.getBoundingClientRect()
        const kr = card.getBoundingClientRect()
        return {
          route: path.dataset.route ?? '',
          bboxX: pr.x,
          contentLeft: cr.left,
          contentW: cr.width,
          relY: pr.y - kr.y
        }
      })
    // (c) 跨年边不穿月标：[回炉 W4] 段化精确判交——路径沿弧长采样 128 点、
    // 相邻采样点连成折线段，每段对每 .month-tag rect 做线段-矩形判交
    // （Liang-Barsky，与 avoid.ts segHitsRect 同式含边界相触=命中；点采样
    // 漏小目标窗面消除——段距亚像素级、圆角曲率近似误差可忽略）；坐标映射
    // 自校准（getBBox 用户坐标 vs getBoundingClientRect 缩放/平移——不依赖
    // svg 定位假设）
    const pathClearOfTags = async (): Promise<boolean> =>
      win.evaluate(() => {
        const path = document.querySelector('svg.tl-edges path.tl-edge') as SVGPathElement | null
        if (path === null) return false
        const bb = path.getBBox()
        const br = path.getBoundingClientRect()
        const z = bb.width === 0 ? 1 : br.width / bb.width
        const ox = br.left - bb.x * z
        const oy = br.top - bb.y * z
        const tags = Array.from(document.querySelectorAll('.month-tag')).map((t) => t.getBoundingClientRect())
        const segHitsRect = (
          ax: number,
          ay: number,
          bx: number,
          by: number,
          l: number,
          tp: number,
          r: number,
          bm: number
        ): boolean => {
          let t0 = 0
          let t1 = 1
          const dx = bx - ax
          const dy = by - ay
          const edges: Array<[number, number]> = [
            [-dx, ax - l],
            [dx, r - ax],
            [-dy, ay - tp],
            [dy, bm - ay]
          ]
          for (const [den, num] of edges) {
            if (den === 0) {
              if (num < 0) return false
              continue
            }
            const q = num / den
            if (den < 0) {
              if (q > t1) return false
              if (q > t0) t0 = q
            } else {
              if (q < t0) return false
              if (q < t1) t1 = q
            }
          }
          return true
        }
        const total = path.getTotalLength()
        const N = 128
        let prev: { x: number; y: number } | null = null
        for (let k = 0; k <= N; k++) {
          const p = path.getPointAtLength((total * k) / N)
          const px = ox + p.x * z
          const py = oy + p.y * z
          if (prev !== null) {
            for (const tr of tags) {
              if (segHitsRect(prev.x, prev.y, px, py, tr.left, tr.top, tr.right, tr.bottom)) return false
            }
          }
          prev = { x: px, y: py }
        }
        return true
      })
    // (a) 首条树边（根→甲）route=grid（首条树边=车道网格绕行态
    // 〔F-LANEGRID-01 B2 RouteTag 单态化〕）
    await expect.poll(async () => (await measure()).route).toBe('grid')
    const m1 = await measure()
    // (c) 首档不穿月标
    expect(await pathClearOfTags()).toBe(true)
    // 第二档：收窄 240px（1520→1280 跨地板——[F-VISFB-67 轮 3] 档对更新，
    // 亚默认收窄被 .tl-content min-width 钉死）——ResizeObserver+rAF 重算后
    // poll（CSS 宽同步先变、rAF 重算晚帧——只 poll contentW 会取到陈旧路径
    // 坐标，[回炉 R4] 沿承；route 面随 poll 复核=窄档重算不退降级态）
    await win.setViewportSize({ width: 1280, height: 860 })
    await expect
      .poll(async () => {
        const m = await measure()
        return m.contentW < m1.contentW - 200 && m.route === 'grid'
      })
      .toBe(true)
    const m2 = await measure()
    // (b) 路径对内容盒左缘偏移两档全等（卡锚定几何不变性——grid 由卡位
    // 派生，收窄只削右缘；两档 d 全等为批 3 探针实证）
    expect(m2.bboxX - m2.contentLeft).toBeCloseTo(m1.bboxX - m1.contentLeft, 1)
    // (b) 纵向相对关系恒定（线-卡 y 差不变——错位即红）
    expect(m2.relY).toBeCloseTo(m1.relY, 1)
    // (c) 窄档不穿月标
    expect(await pathClearOfTags()).toBe(true)

    await app.close()
  })

  /**
   * T9=[T3-P8] 拖拽调序全流：edit 态驱动（[F-LGRAPH-01①] 三模式闸——拖卡=
   * edit 专属，browse 默认态被闸拒）pointerdown 5px 阈值激活→占位槽「置 入」
   * 在场→月内移位→松手 settle→DOM 序=新序（store 回填重排）→reload 持久
   * （INV-75 slot 全序）→跨月拒绝 toast+落当前槽。几何断言经 win.mouse
   * 原生指针链。
   */
  test('T9 拖拽调序全流：拖→置入槽→松手→DOM 序=新序+reload 持久+[②U6] 跨月物理域回弹无 toast+edit 态驱动', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-t9-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    // 同月双卡（2020-05：根+甲）+他月单卡（2020-06：乙）——月内重排与跨月面
    // （slot 显式=INV-75 组内全序——null 末序会颠倒 reload 后组内呈现）
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 },
        { paperId: 'e2e-lg-b', title: '脉络乙文献', year: 2020, month: 6, slot: 1 }
      ],
      edges: []
    })

    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 1280, height: 860 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    // [F-LGRAPH-01①] 拖卡=edit 专属（三模式闸）——进编辑模式再拖
    await win.getByTestId('lineage-mode-edit').click()

    // data-node-id=节点行 UUID（非 paperId）——断言载体=卡内标题映射序
    const frameTitles = async (i: number): Promise<string[]> =>
      await win.locator('.month-frame').nth(i).locator('.tl-card').evaluateAll(
        (els, titles) =>
          els.map((e) => titles.find((t) => (e.textContent ?? '').includes(t)) ?? ''),
        ['脉络根文献', '脉络甲文献', '脉络乙文献']
      )
    const cardBox = async (title: string) => {
      const b = await nodeG(win, title).boundingBox()
      if (b === null) throw new Error(`卡不可见：${title}`)
      return b
    }
    // edit 态驱动：甲→根左半（指针 x=根中心−30px）→插位=根前
    const rootBox = await cardBox('脉络根文献')
    const aBox = await cardBox('脉络甲文献')
    await win.mouse.move(aBox.x + aBox.width / 2, aBox.y + aBox.height / 2)
    await win.mouse.down()
    // 过 5px 阈值激活+占位槽在场（B1 候选文献位）
    await win.mouse.move(rootBox.x + rootBox.width * 0.25, rootBox.y + rootBox.height / 2, { steps: 6 })
    await expect(win.locator('.drag-slot:not(.cand)')).toHaveText('置 入', { timeout: 5_000 })
    await win.mouse.up()
    // settle .32s+写落定→DOM 序=新序（甲前根后——store lineageOrder 回填重排）
    await expect
      .poll(async () => await frameTitles(0), { timeout: 10_000 })
      .toEqual(['脉络甲文献', '脉络根文献'])
    // settle 清场信号：拖卡 inline 样式清空=transitionend finish（写已排队）
    // ——后续拖拽的 pointerdown 不落 settle 期（忽略面竞态防御）
    await expect
      .poll(
        async () =>
          await nodeG(win, '脉络甲文献').evaluate(
            (el) => el.getAttribute('style') === null || el.getAttribute('style') === ''
          ),
        { timeout: 10_000 }
      )
      .toBe(true)
    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0)

    // [②U6/退役行 7] 跨月=物理域回弹：拖乙（2020-06 框）落 2020-05 框→回弹
    // 原位（乙仍在原框、源月序不受染——no-op 零写）。[F-UIRES-03 C3] 负锚
    // 改写：历史「不能跨月拖动」toast 文案引用改月路径已随改月链退役
    // （INV-107）——回弹护栏行为保持锁定+改月弹层零在场负锚（结构面）
    const bBox = await cardBox('脉络乙文献')
    const aBox2 = await cardBox('脉络甲文献')
    await win.mouse.move(bBox.x + bBox.width / 2, bBox.y + bBox.height / 2)
    await win.mouse.down()
    await win.mouse.move(aBox2.x + aBox2.width / 2, aBox2.y + aBox2.height / 2, { steps: 6 })
    await win.mouse.up()
    await expect(win.getByTestId('month-pop')).toHaveCount(0, { timeout: 3_000 })
    await expect(win.locator('.c-ym')).toHaveCount(0)
    await expect
      .poll(async () => await frameTitles(1), { timeout: 10_000 })
      .toEqual(['脉络乙文献'])

    // [B4 L2 §9.3 测试适配] 回弹 flight（态二）阻塞保存命令起步——先等拖卡
    // inline 样式清空（=settle 收口，≤600ms 兜底域）再点保存钮
    await expect
      .poll(async () => await nodeG(win, '脉络乙文献').evaluate((el) => el.getAttribute('style') === null || el.getAttribute('style') === ''), { timeout: 10_000 })
      .toBe(true)
    // [②U1] 会话语义：调序入暂存→点工具组保存钮批量落库（edit 态在场）
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0, { timeout: 10_000 })

    // reload 持久：slot 全序=新序（甲 slot0/根 slot1）
    await reloadToLineage(win)
    await expect
      .poll(async () => await frameTitles(0), { timeout: 10_000 })
      .toEqual(['脉络甲文献', '脉络根文献'])

    // [lnfix2] 月框下拉扩展贯通段：拖甲至 2020-05 框底缘下方（冻结基准下拉带
    // bottom0+40——激活帧 rAF 快照源框稳态底缘）→ .month-frame.stretch 在场
    // +微动（+50）不回框 class 稳定（冻结基准消振荡——实时 rect 已被 stretch
    // padding/腾行推高不反噬判定）→松手组末落位（extend 路径写=框内末位同值，
    // 纯视觉链）。reload 后回 browse——再进 edit（拖卡=edit 专属闸）
    await win.getByTestId('lineage-mode-edit').click()
    const frameBox = await win.locator('.month-frame').first().boundingBox()
    if (frameBox === null) throw new Error('月框不可见：2020-05')
    const aBox3 = await cardBox('脉络甲文献')
    await win.mouse.move(aBox3.x + aBox3.width / 2, aBox3.y + aBox3.height / 2)
    await win.mouse.down()
    await win.mouse.move(frameBox.x + frameBox.width * 0.5, frameBox.y + frameBox.height + 40, { steps: 8 })
    await expect(win.locator('.month-frame.stretch')).toHaveCount(1, { timeout: 5_000 })
    await win.mouse.move(frameBox.x + frameBox.width * 0.5, frameBox.y + frameBox.height + 50, { steps: 2 })
    await expect(win.locator('.month-frame.stretch')).toHaveCount(1, { timeout: 2_000 })
    await win.mouse.up()
    await expect(win.locator('.month-frame.stretch')).toHaveCount(0, { timeout: 5_000 })
    await expect
      .poll(async () => await frameTitles(0), { timeout: 10_000 })
      .toEqual(['脉络根文献', '脉络甲文献'])

    await app.close()
  })

  /**
   * [F-LGRAPH-01②U4] T11=卡三层真实文本+详情面板联动+保存流。
   */
  test('T11 卡三层+详情面板+保存流（②U4：L3 真实文本/面板联动/dirty→clean/核 chip 零残留）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-t11-'))
    await firstHop(userData)
    const bytesA = createTinyPdf(`脉络甲文献 ${PDF_KNOWN_TEXT}`)
    const shaA = createHash('sha256').update(bytesA).digest('hex')
    const fileRefA = `${shaA.slice(0, 2)}/${shaA.slice(2, 4)}/${shaA}.pdf`
    const absA = join(userData, 'files', ...fileRefA.split('/'))
    mkdirSync(dirname(absA), { recursive: true })
    writeFileSync(absA, bytesA)
    await seedPaperRow(userData, fileRefA, shaA, '脉络甲文献', 'e2e-lg-a', {
      year: 2022, venue: 'Water Res.', cited: 17, impact: 11.2
    })
    for (const pp of [PAPERS[0], PAPERS[2]]) {
      const ghostSha = createHash('sha256').update(`lg-ghost-${pp.id}`).digest('hex')
      await seedPaperRow(
        userData,
        `${ghostSha.slice(0, 2)}/${ghostSha.slice(2, 4)}/${ghostSha}.pdf`,
        ghostSha,
        pp.title,
        pp.id,
        { year: pp.year }
      )
    }
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1, libraryTags: ['方法', '流域', '调度'] },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 },
        { paperId: 'e2e-lg-b', title: '脉络乙文献', year: 2020, month: 6, slot: 1 }
      ],
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    const root = nodeG(win, '脉络根文献')
    const cardA = nodeG(win, '脉络甲文献')
    await expect(root.getByTestId('card-star')).toHaveAttribute('title', '星标') // [F-DBCAMP-01 DB-4 / F-STAR-01 A3] 星标点亮（未标记文案）
    await expect(root.locator('.c-tag')).toHaveCount(2)
    await expect(root.locator('.c-tag-more')).toHaveText('+1')
    await expect(cardA.locator('.c-venue')).toHaveText('Water Res.')
    await expect(cardA.locator('.c-if')).toHaveText('IF 11.2')
    await expect(cardA.locator('.c-cited')).toHaveText('被引 17')
    await expect(root.locator('.c-venue')).toHaveCount(0)
    await expect(root.locator('.mb')).toHaveCount(0)
    await cardA.click()
    await expect(win.getByTestId('lineage-side-panel')).toContainText('Water Res.')
    await expect(win.getByTestId('lineage-side-panel')).toContainText('IF 11.2')
    await expect(win.getByTestId('lineage-side-panel')).toContainText('被引 17')
    // [B5 设计稿 §3.5 文案删除 3——wave C 2026-11-25 断言翻转] 侧栏底部「编辑模式：调序 / 画线 / 调线」纯操作教学
    // 脚注随方案切换删除（负锚）；底部=真实笔记/元数据区（全文笔记节真文本在场）
    await expect(win.getByTestId('lineage-side-panel')).not.toContainText('编辑模式：调序 / 画线 / 调线')
    await expect(win.getByTestId('lineage-side-panel')).toContainText('全文笔记')
    // [F-UIRES-03 C3·v1.7] 双击子句退役删（改月子句第一段已删——
    // INV-107）；卡双击跳转链退役→负锚（dblclick 不跳）+两钮新入口承载
    await expect(win.getByTestId('panel-star')).toHaveAttribute('title', '星标') // [F-DBCAMP-01 DB-4 / F-STAR-01 A4] 点亮（未标记文案）
    await cardA.dblclick()
    await win.waitForTimeout(500) // 负向观察窗（错实现下跳转链 ~100ms 内切视图）
    await expect(win.getByTestId('reader-aside')).toHaveCount(0)
    await expect(cardA).toBeVisible() // 仍在脉络视图（双击退役负锚）
    // [F-UIRES-03 B5①] 两钮自卡面迁详情面板头部操作行——选中卡后经面板钮跳转
    await cardA.click()
    await win.getByTestId('lineage-side-panel').getByTestId('card-goto-reader').click()
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 15_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(cardA).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    const aBox = await cardA.boundingBox()
    const rootBox = await root.boundingBox()
    if (aBox === null || rootBox === null) throw new Error('卡不可见')
    await win.mouse.move(aBox.x + aBox.width / 2, aBox.y + aBox.height / 2)
    await win.mouse.down()
    await win.mouse.move(rootBox.x + rootBox.width * 0.25, rootBox.y + rootBox.height / 2, { steps: 6 })
    await win.mouse.up()
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 10_000 })
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-save-btn')).toBeDisabled({ timeout: 10_000 })
    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0)
    await app.close()
  })

  /**
   * [F-LGRAPH-01②U3/U5] T12=画线全链+手动调线+右键菜单（软断言=INV-79 e2e 口径）。
   */
  test('T12 画线全链+手动调线+右键菜单（②U5：手柄/加点/拖顶点/穿卡警示软断言）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-t12-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 }
      ],
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-solid').click()
    // [F-UIRES-03 C1] 点图标=进画线态不开板（原 A12「点图标=armed+列表展开」
    // 语义退役——色板改挂独立展开钮；RR3 几何去敏感化前置步随之零需求）
    const root = nodeG(win, '脉络根文献')
    const cardA = nodeG(win, '脉络甲文献')
    const rb = await root.boundingBox()
    const ab = await cardA.boundingBox()
    if (rb === null || ab === null) throw new Error('卡不可见')
    await win.mouse.move(rb.x + rb.width - 2, rb.y + rb.height / 2)
    await win.mouse.down()
    await win.mouse.move(ab.x + 2, ab.y + ab.height / 2, { steps: 8 })
    await win.mouse.up()
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 10_000 })
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-save-btn')).toBeDisabled({ timeout: 10_000 })
    // [F-VISFB-21 C2] 建边后画线工具保持（连画域）——手动调线域=select 工具
    // 闸（editEnabled），回小手再进调线（退出径=小手钮，产品路径）
    await win.getByTestId('lineage-tool-select').click()
    const hit = win.locator('.tl-edge-hit').first()
    await hit.click({ force: true })
    await expect(win.getByTestId('edge-handles')).toBeVisible({ timeout: 5_000 })
    await expect(win.locator('[data-testid="edge-handle-end"]')).toHaveCount(2)
    // 线身右键菜单（先于加点——短线加中点柄后中心被顶点柄占据）：标题「● 命中」
    // +四菜单项；Esc 关闭（右键取线中心——无中点柄时段身可达）
    const hbMenu = await hit.boundingBox()
    if (hbMenu === null) throw new Error('命中层不可见')
    await hit.click({ button: 'right', force: true, position: { x: hbMenu.width * 0.5, y: hbMenu.height / 2 } })
    const menu = win.getByTestId('edge-menu')
    await expect(menu).toBeVisible({ timeout: 5_000 })
    await expect(menu.getByTestId('edge-menu-title')).toContainText('● 命中')
    for (const item of ['重置走线', '删除连线']) {
      await expect(menu.getByRole('menuitem', { name: item })).toBeVisible()
    }
    // 线形与颜色=分区标签+色板点（非 menuitem 角色——呈现面断言）
    await expect(menu.getByText('线形与颜色')).toBeVisible()
    await expect(menu.locator('.edge-color-dot').first()).toBeVisible()
    await win.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    // 段中点加点：短线（相邻卡 20px 隙）两端圆柄 r≈5 盖住端区——取线中心
    // （端柄 25% 位命中=端点重连拖拽面）
    await hit.click({ force: true, position: { x: hbMenu.width * 0.5, y: hbMenu.height / 2 } })
    await expect(win.getByTestId('edge-handles')).toBeVisible({ timeout: 5_000 })
    await hit.dblclick({ force: true, position: { x: hbMenu.width * 0.5, y: hbMenu.height / 2 } })
    await expect(win.locator('[data-testid="edge-handle-vertex"]')).toHaveCount(1, { timeout: 5_000 })
    const handle = win.locator('[data-testid="edge-handle-vertex"]').first()
    const hb = await handle.boundingBox()
    if (hb === null) throw new Error('手柄不可见')
    await win.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2)
    await win.mouse.down()
    await win.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 + 30, { steps: 5 })
    await win.mouse.up()
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 10_000 })
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0, { timeout: 10_000 })
    // 顶点右键=「顶点 #N（方柄）● 命中」+删除顶点（via-1）
    await hit.click({ force: true })
    await expect(win.getByTestId('edge-handles')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="edge-handle-vertex"]').first().click({ button: 'right', force: true })
    const vmenu = win.getByTestId('edge-menu')
    await expect(vmenu).toBeVisible({ timeout: 5_000 })
    await expect(vmenu.getByTestId('edge-menu-title')).toContainText('（方柄）● 命中')
    await vmenu.getByRole('menuitem', { name: '删除顶点' }).click()
    await expect(win.locator('[data-testid="edge-handle-vertex"]')).toHaveCount(0, { timeout: 5_000 })
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0, { timeout: 10_000 })
    await reloadToLineage(win)
    await expect(win.locator('.tl-edge')).toHaveCount(1, { timeout: 10_000 })
    await app.close()
  })

  /**
   * [lnfix1] T12b=画线链三缺口（用户视检定性①）：a) armed 待机锚点指示圆点
   * b) 落点容差 12 边界建边 c) 落空分层反馈（他卡膨胀圈=toast/空白=静默负锚）。
   */
  test('T12b 画线锚点指示+容差边界+落空分层反馈（lnfix1：hint 在场/±10 建边/toast 分层）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-t12b-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 }
      ],
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-solid').click()
    // [F-UIRES-03 C1] 点图标=进画线态不开板（A12 列表随图标展开语义退役）
    const root = nodeG(win, '脉络根文献')
    const cardA = nodeG(win, '脉络甲文献')
    const rb = await root.boundingBox()
    const ab = await cardA.boundingBox()
    if (rb === null || ab === null) throw new Error('卡不可见')
    const hint = win.getByTestId('draw-anchor-hint')
    // a) armed hover 近卡缘（右中锚旁 2px）→指示圆点在场+坐标=最近锚内容坐标
    await win.mouse.move(rb.x + rb.width - 2, rb.y + rb.height / 2)
    await expect(hint).toHaveCount(1)
    const pos = await win.evaluate(() => {
      const content = document.querySelector('.tl-content')
      const rootCard = Array.from(document.querySelectorAll('.tl-card[data-node-id]')).find((c) =>
        (c.textContent ?? '').includes('脉络根文献')
      )
      const circle = document.querySelector('[data-testid="draw-anchor-hint"] circle')
      if (!(content instanceof HTMLElement) || rootCard === undefined || circle === null) return null
      const cb = content.getBoundingClientRect()
      const cr = rootCard.getBoundingClientRect()
      return {
        ax: cr.right - cb.left,
        ay: cr.top + cr.height / 2 - cb.top,
        hx: Number(circle.getAttribute('cx')),
        hy: Number(circle.getAttribute('cy'))
      }
    })
    if (pos === null) throw new Error('hint 坐标采集失败')
    expect(Math.abs(pos.hx - pos.ax)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(pos.hy - pos.ay)).toBeLessThanOrEqual(0.5)
    // a 负锚) hover 卡身中心（距最近锚>12）→不在场（60ms=hint 节流窗让位，非断言 sleep）
    await win.waitForTimeout(60)
    await win.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2)
    await expect(hint).toHaveCount(0)
    // b) 容差 12 边界：源/落点均锚旁 10px（旧容差 6 不可达）→建边
    await win.mouse.move(rb.x + rb.width - 10, rb.y + rb.height / 2)
    await win.mouse.down()
    await win.mouse.move(ab.x + 10, ab.y + ab.height / 2, { steps: 8 })
    await win.mouse.up()
    await expect(win.locator('svg.tl-edges path.tl-edge')).toHaveCount(1, { timeout: 5_000 })
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled()
    // d) 空白松手=静默取消（无 toast 负锚+armed 保留）——先于 c 排（c 的 toast 残影防污）
    await win.getByTestId('lineage-tool-solid').click()
    const tlBox = await win.getByTestId('lineage-timeline').boundingBox()
    if (tlBox === null) throw new Error('画布不可见')
    const blankX = tlBox.x + tlBox.width - 40
    const blankY = tlBox.y + tlBox.height - 40
    await win.mouse.move(rb.x + rb.width - 2, rb.y + rb.height / 2)
    await win.mouse.down()
    await win.mouse.move(blankX, blankY, { steps: 6 })
    await win.mouse.up()
    await expect(win.getByText('落点未在连接点上，未创建连线')).toHaveCount(0)
    await expect(win.locator('svg.tl-edges path.tl-edge')).toHaveCount(1)
    // c) 落他卡卡身中心（膨胀圈内非锚）→toast+无边+armed 保留（hint 复在场）
    await win.mouse.move(rb.x + rb.width - 2, rb.y + rb.height / 2)
    await win.mouse.down()
    await win.mouse.move(ab.x + ab.width / 2, ab.y + ab.height / 2, { steps: 8 })
    await win.mouse.up()
    await expect(win.getByText('落点未在连接点上，未创建连线')).toBeVisible({ timeout: 5_000 })
    await expect(win.locator('svg.tl-edges path.tl-edge')).toHaveCount(1)
    await win.waitForTimeout(60)
    await win.mouse.move(rb.x + rb.width - 2, rb.y + rb.height / 2)
    await expect(hint).toHaveCount(1)
    // 收尾保存（quit-dirty 拦截防 close 挂死：b 建边入暂存=dirty，未保存时
    // app.close 被 main preventDefault+确认对话框拦——T12 保存后 close 同型）
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-save-btn')).toBeDisabled({ timeout: 10_000 })
    await app.close()
  })

  /**
   * [F-LGRAPH-01②U6/U7→B5 设计稿 §4] T13=聚焦全亮+accent 描边+缩放+拖拽候选槽+退役零残留
   * （[B5 §4.2 第 6 条/§11.3——wave C 2026-11-25 断言翻转] 原「聚焦 dim」段翻案为无 dim 全亮+accent；
   * 「N% ▾」→纯「N%」；拖拽候选槽尾段零改）。
   * [F-UIRES-03 T0] 缩放段经 zoomProbe 冒烟迁移（§8.1.2 绿路径——helper
   * 单源；断言文本逐字保真）；拖拽尾段保留原文（弱断言 :1266 驻留——
   * test-surface 按例签名比对使跨例迁移必红，强断言升级面由样板①独立
   * 新例承载，见该例头注）。
   */
  test('T13 聚焦全亮+accent 描边+缩放+拖拽候选槽+退役零残留（②U6/U7→B5 §4 无 dim）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-t13-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    // [F-VISFB-21 C4] 第三卡乙（2020-06 非邻接——dim 判别面）：聚焦根后
    // bright={根,甲}（甲=一度邻接常亮），乙=两端均非 bright 的 dim 锚
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 },
        { paperId: 'e2e-lg-b', title: '脉络乙文献', year: 2020, month: 6, slot: 1 }
      ],
      edges: [{ from: 'e2e-lg-root', to: 'e2e-lg-a', label: '继承甲' }]
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    const root = nodeG(win, '脉络根文献')
    const cardA = nodeG(win, '脉络甲文献')
    const cardB = nodeG(win, '脉络乙文献')
    await expect(root.locator('.mb')).toHaveCount(0)
    await expect(win.getByText('新建连线')).toHaveCount(0)
    await expect(win.getByText('保存中…')).toHaveCount(0)
    await expect(win.getByText('综述')).toHaveCount(0)
    await win.getByTestId('lineage-mode-focus').click()
    await root.click()
    await expect(root).toHaveClass(/focused/)
    // [B5 设计稿 §4.1/§11.3「T13 改全亮+accent」——wave C 2026-11-25 断言翻转] 无 dim：非空聚焦集下
    // 所有卡与边一律全亮（原「甲邻接常亮／乙非邻接卡 dim／.tl-edges.dimmed-focus」退役——
    // bright∪一度邻接判定集随无 dim 删除）；仅 focusSet 本集卡 accent 描边（2px solid accent）。
    for (const card of [root, cardA, cardB]) {
      await expect(card).not.toHaveClass(/dim/)
      await expect(card).toHaveCSS('opacity', '1') // 基态 computed opacity（无拖拽/无错峰 fade/无 hover 回升）
    }
    await expect(win.locator('.tl-card.dim')).toHaveCount(0)
    await expect(win.locator('.tl-edge.dim')).toHaveCount(0)
    await expect(win.locator('svg.tl-edges')).not.toHaveClass(/dimmed-focus/)
    await expect(win.locator('.tl-card.focused')).toHaveCount(1) // 本集=根（甲邻接、乙非邻接均不入集）
    await expect(root).toHaveCSS('outline-style', 'solid')
    await expect(root).toHaveCSS('outline-width', '2px')
    await expect(cardA).toHaveCSS('outline-style', 'none')
    await expect(cardB).toHaveCSS('outline-style', 'none')
    await expect(win.getByTestId('lineage-focus-count')).toHaveText('聚焦 1')
    await root.click()
    await expect(root).not.toHaveClass(/focused/)
    await expect(cardB).not.toHaveClass(/dim/) // 空聚焦集=无 dim（沿承）
    await expect(win.getByTestId('lineage-focus-count')).toHaveCount(0)
    for (const card of [root, cardA, cardB]) await expect(card).toHaveCSS('opacity', '1') // 空/非空聚焦集同为全亮
    await win.getByTestId('lineage-mode-browse').click()
    // [F-UIRES-03 T0] zoom 段=zoomProbe 冒烟（绿路径——设计稿 §8.1.2）：原
    // Ctrl+wheel/-120 逐句（设置 1.1 档+badge+transform 断言+badge 复位）语义
    // 等价迁移入 helper（设置/等稳/断言/复位四段单源——断言文本逐字保真，
    // test-surface 契约面零变化）；probe 毕复位并等 transform none（原例仅断
    // badge 100%，helper 稳定口径含 computed transform——补强非削弱）。
    // 原 :1258-1267 拖拽尾段（含 :1266 faded 候选弱断言 first 可见）拆分迁入
    // 样板①（T-S1——弱断言语义升级为计数+几何强断言，弱断言原文随迁保留为
    // 强断言套件子项——严格超集，C 面多重集保全）
    await zoomProbe(win, 1.1, async () => {
      // [B5 §3.1/§4.2] zoom-badge=工具栏百分比复位钮（纯 N%——原右下角角标「N% ▾」退役）
      await expect(win.getByTestId('zoom-badge')).toHaveText('110%', { timeout: 5_000 })
      await expect(win.locator('.tl-content')).toHaveCSS('transform', /matrix/)
    })
    await expect(win.getByTestId('zoom-badge')).toHaveText('100%', { timeout: 5_000 })
    // [F-UIRES-03 T0 面上申报] 原计划把本拖拽尾段（:1258-1267）并入样板①——
    // 但 test-surface 契约=按例签名比对（跨例迁移不抵扣，实测 3 处
    // MISSING_ASSERT 红），豁免权在主控。合规解=本段原文保留（弱断言
    // :1266 随段驻留为历史子集），样板①以独立新用例承载计数+几何强断言
    // 升级面（纯 NEW delta）——语义升级经新例补强而非原例改写。
    await win.getByTestId('lineage-mode-edit').click()
    // [F-VISFB-67 轮 3 N4] 横向共视锚（T13）：地板态窄视口三卡 [3] 单行——
    // drag 前锚两端（inline nearest=已可见零操作）
    await root.evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
    await cardA.evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
    const rb = await root.boundingBox()
    const ab = await cardA.boundingBox()
    if (rb === null || ab === null) throw new Error('卡不可见')
    await win.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2)
    await win.mouse.down()
    await win.mouse.move(ab.x + ab.width * 0.25, ab.y + ab.height / 2, { steps: 6 })
    await expect(win.locator('.drag-slot:not(.cand)')).toHaveText('置 入', { timeout: 5_000 })
    await expect(win.locator('.drag-slot.cand').first()).toBeVisible()
    await win.mouse.up()
    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0, { timeout: 10_000 })
    await app.close()
  })

  /**
   * [F-UIRES-03 T0] 样板①=拖拽候选槽计数几何（设计稿 §8.1.1 中间态三强制
   * 首条；图四症一实锚——C3 修复后去标转绿）。[B3 §9 样板①迁移（终裁②）]
   * 拖中（up 前）断言 faded 候选槽族**计数**=candidateCells(total,w)（末行
   * 未占 cell——occupancy mask）+**几何=candidateSlotAt 公式 oracle**（期望
   * 值只由容量数学与框基准计算，禁硬编码坐标字面值——D10）。[夹具迁移]
   * 视口 1000→1280+第四卡丁（γ1/γ2 幽灵行同型种子）——1000 档三卡 [3] 行满
   * 零候选（mask 正候选形态不可达）；1280 四卡 [3,1] 末行 row1 cap2 实有
   * 1→候选=[cell4] 共 1。冻结优先（§8.1.3）：拖中指针停住后冻结再断（cand
   * 槽 opacity .2s 过渡在场——几何虽不受 opacity 影响，冻结消时序依赖）。
   * 旧「其余卡位∪last.right+20/frame.x+12 派生位」rect 时代惰性超集与
   * lastBottom/others DOM 采样随 mask 方案删除（候选不再与卡同 cell——
   * P2 整段迁移）。
   */
  test('样板① 拖拽候选槽计数几何（B3 §6 mask：candidateCells 计数+candidateSlotAt 公式 oracle）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-s1-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    // 第 4 篇幽灵行（B3 §9 夹具迁移——四卡 [3,1] 正候选形态；paperId FK
    // 必填=seedPaperRow 先于节点载荷，γ1/γ2 同型）
    const sha4 = createHash('sha256').update('lg-ghost-e2e-lg-d').digest('hex')
    const ref4 = `${sha4.slice(0, 2)}/${sha4.slice(2, 4)}/${sha4}.pdf`
    await seedPaperRow(userData, ref4, sha4, '脉络丁文献', 'e2e-lg-d')
    // 4 卡同月（2020-05）：根/甲/乙/丁——partitionRows(4,w)=[3,1] 末行空 1 格
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 },
        { paperId: 'e2e-lg-b', title: '脉络乙文献', year: 2020, month: 5, slot: 3 },
        { paperId: 'e2e-lg-d', title: '脉络丁文献', year: 2020, month: 5, slot: 4 }
      ],
      edges: []
    })

    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 1280, height: 860 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    // edit 态驱动+拖起（指针停于甲左半——插位=根原位前=序不变零写）+
    // 实态槽「置 入」在场（T13 同型段——本例独立复刻驱动链至强断言态）
    await win.getByTestId('lineage-mode-edit').click()
    const root = nodeG(win, '脉络根文献')
    const cardA = nodeG(win, '脉络甲文献')
    // [F-VISFB-67 轮 3 N4] 横向共视锚（样板①）：1280 档四卡 [3,1]——drag
    // 两端 root(col0)↔甲(col1) 同行共视，锚后零漂移（inline nearest 已可见
    // =零操作；乙/丁非拖拽端，公式 oracle 断言不受裁切影响）
    await root.evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
    await cardA.evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
    const rb = await root.boundingBox()
    const ab = await cardA.boundingBox()
    if (rb === null || ab === null) throw new Error('卡不可见')
    await win.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2)
    await win.mouse.down()
    await win.mouse.move(ab.x + ab.width * 0.25, ab.y + ab.height / 2, { steps: 6 })
    await expect(win.locator('.drag-slot:not(.cand)')).toHaveText('置 入', { timeout: 5_000 })
    // 首槽可见（:1266 弱断言同型——强断言套件子项，严格超集）
    await expect(win.locator('.drag-slot.cand').first()).toBeVisible()
    const cands = win.locator('.drag-slot.cand')
    // [B3 §9 样板①迁移] 行分布守卫（夹具确定性——γ1/γ2/γ4 同族）：实测 W
    // 驱动 rows=partitionRows(4,w)，期望 [3,1]（布防卫面——坐标期望值本体
    // 仍由容量公式计算）
    const frame = win.locator('.month-frame[data-frame-key="2020|5"]')
    const w = await contentWidthOf(frame)
    expect(partitionRows(4, w).map((r) => r.length), `样板① 布防卫：W=${w.toFixed(1)}→[3,1]（四卡）`).toEqual([3, 1])
    await expect.poll(async () => await frame.locator('.tl-row').count(), { timeout: 5_000 }).toBe(2)
    // 计数断言（B3 §6 occupancy mask——容量公式单源）：candidateIndexes=
    // 末行未占 cell（index≥total）；旧「源月框内其余卡数=2」rect 时代口径退役
    const total = 4
    const rows = partitionRows(total, w)
    const lastRow = rows.length - 1
    const candidateIndexes = Array.from(
      { length: capacityOfRow(lastRow, w) - rows[lastRow]!.length },
      (_, i) => total + i
    )
    await expect(cands).toHaveCount(candidateIndexes.length, { timeout: 5_000 })
    // 几何断言（冻结优先——§8.1.3）：每槽宽高>0+全落源月框 boundingBox 内
    // （mask 候选=末行未占 cell 恒落框内——旧「∪ 末位换行延伸域」惰性超集
    // 随 mask 方案删除）
    const restore = await freezeAnimations(win)
    const frameBox = await win.locator('.month-frame[data-frame-key="2020|5"]').boundingBox()
    const bl = await frame.evaluate((el) => parseFloat(getComputedStyle(el).borderLeftWidth) || 0)
    const bt = await frame.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth) || 0)
    if (frameBox === null) throw new Error('源月框不可见：2020|5')
    const boxes = await cands.evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect()
        return { x: r.x, y: r.y, w: r.width, h: r.height }
      })
    )
    expect(boxes.length, '几何采样数=候选槽实计数（行为锚=前置 toHaveCount）').toBe(await cands.count())
    // ±0.5=浮点边界容差（框内判定的 box 边界比较残差——包含类断言，非
    // expectRectNear 语义；出处=RR1-2 口径单源边界声明）
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]!
      expect(b.w, `候选槽 ${i} 宽度（零盒=不在场）`).toBeGreaterThan(0)
      expect(b.h, `候选槽 ${i} 高度（零盒=不在场）`).toBeGreaterThan(0)
      expect(b.x, `候选槽 ${i} 左界落源框内`).toBeGreaterThanOrEqual(frameBox.x - 0.5)
      expect(b.y, `候选槽 ${i} 上界落源框内`).toBeGreaterThanOrEqual(frameBox.y - 0.5)
      expect(b.x + b.w, `候选槽 ${i} 右界落源框内`).toBeLessThanOrEqual(frameBox.x + frameBox.width + 0.5)
      expect(b.y + b.h, `候选槽 ${i} 下界落源框内`).toBeLessThanOrEqual(frameBox.y + frameBox.height + 2)
    }
    // 槽位公式 oracle（[B3 §9 P2 整段迁移]——容量数学单源）：唯一期望=
    // candidateSlotAt(candidateIndexes[0],w)（本夹具=[cell4] 奇行 append 位
    // x=12+φ+PITCH_X）；屏幕期望点=frameBox 原点+border+公式点（±1px——
    // 亚像素+DPR 残差同 γ 族口径）。超出=陈旧几何/错位实锤
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]!
      const want = candidateSlotAt(candidateIndexes[i]!, w)
      const ex = frameBox.x + bl + want.x
      const ey = frameBox.y + bt + want.y
      expect(
        Math.abs(ex - b.x),
        `候选槽 ${i} x=candidateSlotAt(${candidateIndexes[i]},w) 同源（实测 ${b.x.toFixed(1)} vs 算术 ${ex.toFixed(1)}，±1px）`
      ).toBeLessThanOrEqual(1)
      expect(
        Math.abs(ey - b.y),
        `候选槽 ${i} y=candidateSlotAt(${candidateIndexes[i]},w) 同源（实测 ${b.y.toFixed(1)} vs 算术 ${ey.toFixed(1)}，±1px）`
      ).toBeLessThanOrEqual(1)
    }
    await restore()
    await win.mouse.up()
    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0, { timeout: 10_000 })
    await app.close()
  })

  /**
   * [F-UIRES-03 C3] 插入位多样性（设计稿 §8.1.1 第三强制——症二「只能放到
   * 已有的第一个插入位上」的联动验证例；样板①联动=同一驱动链不同断言面）。
   * 3 卡同月组拖根卡，指针依次落**两个不同插入区**（乙右半=插位 2 / 甲左半
   * =插位 0），各断言实态槽（.drag-slot:not(.cand)）的 DOM 位置随插位真实
   * 变化（previousElementSibling/nextElementSibling 序）——恒首位（症二形态）
   * 即红。insertIdx 更新链核验=pointermove 逐帧重算（[F-SLOTGRID-01 U3]
   * card-drag-session onMove→insertIndexFromGrid——含源网格算术直读，rect
   * 逐帧实测法已退役）+占位槽腾位后的
   * 推挤反馈循环；本例以行为断言封「几何失效恒 0」面。
   * [F-SLOTGRID-01 U1] 视口 1000→1280：网格布局下 1000 窗 W≈293→行容量
   * 1/1（三卡纵排）——实态槽独占行使 previousElementSibling 恒 null；1280
   * 窗 W≈570→单行三槽，DOM 邻位语义（prev/next 卡）恢复成立（断言零动）。
   */
  test('插入位多样性：拖中≥2 个不同插入区各断言实态槽位置/序变化（图四症二联动验证）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-c3-idx-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 },
        { paperId: 'e2e-lg-b', title: '脉络乙文献', year: 2020, month: 5, slot: 3 }
      ],
      edges: []
    })

    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 1280, height: 860 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    const root = nodeG(win, '脉络根文献')
    const cardA = nodeG(win, '脉络甲文献')
    const cardB = nodeG(win, '脉络乙文献')
    const slot = win.locator('.drag-slot:not(.cand)')
    /** 实态槽前后邻卡题名（序断言载体——DOM 序即插入位） */
    const slotNeighbors = async (): Promise<{ prev: string; next: string }> =>
      await slot.evaluate((el) => {
        const title = (e: Element | null): string =>
          e === null ? '' : (e.textContent ?? '').replace(/\s+/g, '')
        return { prev: title(el.previousElementSibling), next: title(el.nextElementSibling) }
      })
    const rb = await root.boundingBox()
    const ab = await cardA.boundingBox()
    const bb = await cardB.boundingBox()
    if (rb === null || ab === null || bb === null) throw new Error('卡不可见')
    await win.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2)
    await win.mouse.down()
    // 插入区一：乙右半（指针 x>乙中心）→插位=乙后=组末（实态槽 prev=乙）
    await win.mouse.move(bb.x + bb.width * 0.75, bb.y + bb.height / 2, { steps: 6 })
    await expect(slot).toHaveText('置 入', { timeout: 5_000 })
    const n1 = await slotNeighbors()
    expect(n1.prev, '插入区一（乙右半）实态槽应在乙之后（插位=组末）').toContain('脉络乙文献')
    // 插入区二：行首带（甲原位左一卡宽外——[F-SLOTGRID-01 U1] 网格横排下
    // 插入位指示存在推挤滞回：指针带随 ph 插入后卡位右移漂移，甲左半
    // 〔x<甲捕获位中心〕落入 (甲终位中心, 乙中心) 双稳态带=恒稳插位 1；
    // 瞄准行首带（<甲任意布局态中心）恒稳插位 0——序变化断言恢复判别力）
    await win.mouse.move(ab.x - ab.width - 22, ab.y + ab.height / 2, { steps: 6 })
    const n2 = await slotNeighbors()
    expect(n2.next, '插入区二（行首带）实态槽应在甲之前（插位=首位——与插入区一序不同）').toContain('脉络甲文献')
    await win.mouse.up()
    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0, { timeout: 10_000 })
    await app.close()
  })

  /**
   * [F-UIRES-03 C3·v1.7→B5① v1.15 第五轮②] 详情面板两钮（卡双击退役的显式
   * 入口；B5① 两钮自卡面迁 LineageSidePanel 头部操作行——常驻非 hover）：
   * ①卡面退役负锚=卡内零钮；②操作行=选中卡后常显（无 hover 前置）+两钮同行
   * 排列（y 差≤1+左库右读序）+落面板 bbox 内+edit 态仍常显（面板级操作不随
   * 画布模式避让——卡面期「编辑态收钮」机制随迁移消亡）；③「去文献库」=
   * library 视图+所在文件夹过滤+该文选中态（aria-current）；④「去阅读器」=
   * reader 视图（reader-aside 特征）+PDF 文本层装载（KNOWN_TEXT 可见）。
   */
  test('C3 详情面板两钮：操作行常显+同行布局+去文献库（夹过滤+选中）+去阅读器（文本层装载）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-c3-btn-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    // 根归夹（去文献库=文件夹过滤面）/甲主图（真实 PDF——去阅读器文本层锚）
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1, folderId: 'e2e-lg-folder' },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 }
      ],
      edges: [],
      folders: [{ id: 'e2e-lg-folder', name: '水处理' }]
    })

    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 1280, height: 860 })
    // 归夹根节点不在主图（每图只显示自身）——先文献库选夹（folderScope 置夹，
    // FolderNav 行点击=既有产品路径）再进脉络（挂载缺省图=folderScope 同步）
    await win.locator('.lib-fn-row').filter({ hasText: '水处理' }).click()
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    const root = nodeG(win, '脉络根文献')
    // ①卡面退役负锚：卡内零钮（两钮已迁详情面板——B5①；无 hover 前置亦零）
    await expect(root.getByTestId('card-goto-library')).toHaveCount(0)
    await expect(root.getByTestId('card-goto-reader')).toHaveCount(0)
    // ②操作行常显：选中卡（产品路径 P-13）→面板操作行在场（无 hover 前置）
    await root.click()
    const panel = win.getByTestId('lineage-side-panel')
    const libBtn = panel.getByTestId('card-goto-library')
    const readBtn = panel.getByTestId('card-goto-reader')
    await expect(libBtn).toBeVisible()
    await expect(readBtn).toBeVisible()
    await expect(libBtn).toHaveText('去文献库')
    await expect(readBtn).toHaveText('去阅读器')
    // 同行并排（y 差≤1）+左库右读序+落面板 bbox 内
    const pbx = await panel.boundingBox()
    const lb = await libBtn.boundingBox()
    const pb = await readBtn.boundingBox()
    if (pbx === null || lb === null || pb === null) throw new Error('面板/钮不可见')
    expect(Math.abs(lb.y - pb.y), '两钮同行排列（y 差≤1）').toBeLessThanOrEqual(1)
    expect(lb.x, '左库右读序（去文献库在左）').toBeLessThan(pb.x)
    expect(lb.x, '操作行落面板 bbox 内（左界）').toBeGreaterThanOrEqual(pbx.x)
    expect(pb.x + pb.width, '操作行落面板 bbox 内（右界）').toBeLessThanOrEqual(pbx.x + pbx.width)
    // edit 态仍常显（面板级操作不随画布模式避让——卡面期收钮机制随迁移消亡）
    await win.getByTestId('lineage-mode-edit').click()
    await expect(libBtn).toBeVisible()
    await expect(readBtn).toBeVisible()
    await win.getByTestId('lineage-mode-browse').click()
    // ③去文献库：library 视图+夹过滤（根行在场/甲行不在——甲未归夹）+选中态
    await libBtn.click()
    await expect(win.locator('.lib-row', { hasText: '脉络根文献' })).toBeVisible({ timeout: 10_000 })
    await expect(win.locator('.lib-row', { hasText: '脉络甲文献' })).toHaveCount(0)
    await expect(win.locator('.lib-row', { hasText: '脉络根文献' })).toHaveAttribute('aria-current', 'true')
    // ④去阅读器（甲卡——甲归主图）：清夹（「全部文献」导航行=folderScope 清，
    // 既有产品路径）→返脉络（缺省图回主图——甲在场）→选中甲卡→面板钮→reader
    await win.locator('.lib-fn-row').filter({ hasText: '全部文献' }).click()
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const cardA = nodeG(win, '脉络甲文献')
    await expect(cardA).toBeVisible({ timeout: 10_000 })
    await cardA.click()
    await win.getByTestId('lineage-side-panel').getByTestId('card-goto-reader').click()
    await expect(win.getByTestId('reader-aside')).toBeVisible({ timeout: 20_000 })
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
    await app.close()
  })

  /**
   * [F-UIRES-03 T0] 样板②=拖影偏移恒定（设计稿 §8.1.1 第二条+C3 DoD 三档
   * zoom——INV-96 逆变换族 e2e 面）。dragstart 偏移=pointerdown 坐标锚、
   * 激活帧计算（card-drag-session s.ox 同源）+**绝对锚对账**（[RR1-1]——offX 自指反解
   * 防线）；move 到≥2 个不同位置各采样 |ghost 角−(指针−偏移)|≤1px（采样
   * 模式=连续性/跟随性缺陷域，§8.1.3——不冻结）。ghost DOM 载体=**拖卡自身**
   * （card-drag-session onMove 激活段：卡 inline position:absolute+left/top——
   * 无独立 fixed 影元素）。zoom 矩阵 {0.8,1.0,1.5} 经 zoomProbe（超票面扩面
   * 自裁申报）。settle 清场信号（§8.1.5：inline 清空=T9 先例）隔档。
   * **[C3 修复落地·直陈]**（原 T0 预期失败包装已翻转——甲案=containing-block
   * 对齐+hostOffset 补偿后绝对锚必绿）；测量口径=transform 中和法（border box
   * 域——ghost bbox 含 rotate(2deg) scale(1.05) 偏差 ~4px/轴，中和消除，无
   * CSS 硬编码）。两轴残差对账（DoD D）：修复后两轴并测非单轴。
   */
  test('样板② 拖影偏移恒定+dragstart 偏移绝对锚（图四漂移实锚：C3 修复后去包装翻转直陈）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-s2-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 }
      ],
      edges: []
    })

    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 1280, height: 860 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    const root = nodeG(win, '脉络根文献')
    const cardA = nodeG(win, '脉络甲文献')
    for (const z of [0.8, 1.0, 1.5]) {
      await zoomProbe(win, z, async () => {
        const rb = await root.boundingBox()
        const ab = await cardA.boundingBox()
        if (rb === null || ab === null) throw new Error(`卡不可见（zoom=${z}）`)
        const sx = rb.x + rb.width / 2
        const sy = rb.y + rb.height / 2
        await win.mouse.move(sx, sy)
        await win.mouse.down()
        await win.mouse.move(sx + 9, sy + 7, { steps: 3 }) // 过 5px 阈值激活
        // dragstart 偏移基准：指针−卡角（激活后首采样——ghost=拖卡自身）。
        // [C3 甲案落地·测量口径] ghost bbox 含 .tl-card.dragging 的 transform
        // （rotate(2deg) scale(1.05)——bbox 左上≠border box 左上，偏差 ~4px/轴）
        // ——锚定口径=transform 中和法：evaluate 内暂清 transform 读 border box
        // 角（同帧恢复；拖拽期 transition='none' 在场，无过渡副作用），偏移与
        // 期望两侧同 border box 域对账（无 CSS 硬编码常量——形态变不须改此断言）
        const g0 = await root.boundingBox()
        if (g0 === null) throw new Error(`拖影不可见（zoom=${z}）`)
        const unshifted = await root.evaluate((el) => {
          const prev = el.style.transform
          el.style.transform = 'none'
          const ub = el.getBoundingClientRect()
          el.style.transform = prev
          return { x: ub.x, y: ub.y }
        })
        const offX = sx + 9 - unshifted.x
        const offY = sy + 7 - unshifted.y
        // [RR1-1] 偏移绝对锚对账（自指防线：offX/offY 从激活后 ghost 反解，实现
        // 若激活即丢抓取偏移[ox=0 形]则反解恒吸收系统偏差→后续采样全绿假绿）。
        // 绝对锚=pointerdown−down 前卡角（card-drag-session 激活帧
        // s.ox=(s.sx−r.left)/z 同源；zoom 不变三档同式成立——k1 席推演）。
        // 容差 1px=亚像素+DPR 残差（设计稿 §2 C3 DoD「|ghost 角−（指针−偏移）|
        // ≤1px」同款口径）。
        // [C3 修复落地·直陈]（原预期失败包装已翻转）历史红实录（T0 批）：dOffX=
        // −50.49/−63.12/−94.68、dOffY=−54.38/−67.98/−101.96（z=0.8/1.0/1.5）——
        // 与源月框原点屏偏移同量级=激活期恒定错位实锤：拖卡 inline left/top 按
        // 内容坐标（.tl-content 基准）数学正确，但包含块=position:relative 的
        // .month-frame——frame 原点双计，拖起瞬间卡向右下跳（图四「向右下漂移」
        // 正身）。C3 甲案（containing-block 对齐+hostOffset 补偿）后必绿；再红=
        // 包含块错位回归。
        expect(
          Math.abs(offX - (sx - rb.x)),
          `zoom=${z} offX 绝对锚对账：实测 ${offX.toFixed(1)} vs 期望 ${sx - rb.x}（pointerdown−down 前卡角；border box 域=transform 中和口径）`
        ).toBeLessThanOrEqual(1)
        expect(
          Math.abs(offY - (sy - rb.y)),
          `zoom=${z} offY 绝对锚对账：实测 ${offY.toFixed(1)} vs 期望 ${sy - rb.y}（pointerdown−down 前卡角；border box 域=transform 中和口径）`
        ).toBeLessThanOrEqual(1)
        // ≥2 个不同位置采样：|ghost 角−(指针−偏移)|≤1px（两轴各断；容差 1px=
        // 设计稿 §2 C3 DoD 字面「|ghost 角−（指针−偏移）|≤1px」；同 border box
        // 域——bbox 偏移常数在差分中消除，此处直接 bbox 采样等价）
        for (const [dx, dy] of [
          [70, 24],
          [-46, 68]
        ] as const) {
          const px = sx + 9 + dx
          const py = sy + 7 + dy
          await win.mouse.move(px, py, { steps: 4 })
          const g = await root.boundingBox()
          if (g === null) throw new Error(`拖影不可见（zoom=${z} 位移 ${dx},${dy}）`)
          const tOff = await root.evaluate((el) => {
            const prev = el.style.transform
            el.style.transform = 'none'
            const ub = el.getBoundingClientRect()
            el.style.transform = prev
            const bb = el.getBoundingClientRect()
            return { x: ub.x - bb.x, y: ub.y - bb.y }
          })
          expect(
            Math.abs(g.x + tOff.x - (px - offX)),
            `zoom=${z} 位移(${dx},${dy}) 拖影 x：实测 ${(g.x + tOff.x).toFixed(1)} vs 期望 ${px - offX}（border box 域；漂移容差 1px=设计稿 §2 C3 DoD 字面）`
          ).toBeLessThanOrEqual(1)
          expect(
            Math.abs(g.y + tOff.y - (py - offY)),
            `zoom=${z} 位移(${dx},${dy}) 拖影 y：实测 ${(g.y + tOff.y).toFixed(1)} vs 期望 ${py - offY}（border box 域；漂移容差 1px=设计稿 §2 C3 DoD 字面）`
          ).toBeLessThanOrEqual(1)
        }
        await win.mouse.up()
        // settle 清场信号：inline 清空（transitionend 后）——下一档新会话前提
        await expect
          .poll(async () => await root.evaluate((el) => (el.getAttribute('style') ?? '') === ''))
          .toBe(true)
      })
    }
    // [RR1-4] 收尾保存步=条件式：末档落点不保证变序——无 dirty 则无 quit-dirty
    // 拦截面（save-btn 禁用态），保存步条件跳过（无条件 click 会禁用态超时假红）
    const saveBtn = win.getByTestId('lineage-save-btn')
    if (await saveBtn.isEnabled()) {
      await saveBtn.click()
      await expect(saveBtn).toBeDisabled({ timeout: 10_000 })
    }
    await app.close()
  })

  /**
   * [F-SLOTGRID-01 U3 γ1] 算术落点+FLIP/settle 回评（设计 v1.4 §5.2-4/§5.5+
   * 预裁决 D3/D9）：四卡同月 W→rows [3,1]，拖奇行第 4 卡跨行插入 row0 cell1 前
   * ——拖中实态槽邻位=含源网格语义；松手 settle 落位格=positionOf 同源算术
   * 直读（比较系=内容坐标÷z——**zoom 全程未触=1 档〔读数前提，D10〕**），
   * 起算窗=settle 动画结束事件（inline 清空）后首帧 rAF 起连续 3 帧 ≤1px
   * （超阈=回评 FLIP 参数）；行分布=partitionRows 同源（D3 终布局重算面）。
   * 期望值全 capacity 同源（禁硬编码坐标字面值——D10）。
   */
  test('γ1 [F-SLOTGRID-01 U3] 算术落点+FLIP 3 帧回评：拖奇行卡跨行插入→settle 落位格=positionOf 同源（连续 3 帧 ≤1px）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-g1-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    // 第 4 篇幽灵行（月组种子载荷直写——T6 BRICK 同型）
    const sha4 = createHash('sha256').update('lg-ghost-e2e-lg-brick-a').digest('hex')
    const ref4 = `${sha4.slice(0, 2)}/${sha4.slice(2, 4)}/${sha4}.pdf`
    await seedPaperRow(userData, ref4, sha4, '砖砌文献甲（e2e）', 'e2e-lg-brick-a')
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 },
        { paperId: 'e2e-lg-b', title: '脉络乙文献', year: 2020, month: 5, slot: 3 },
        { paperId: 'e2e-lg-brick-a', title: '砖砌文献甲（e2e）', year: 2020, month: 5, slot: 4 }
      ],
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 1280, height: 860 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()

    const frame = win.locator('.month-frame[data-frame-key="2020|5"]')
    const titles = ['脉络根文献', '脉络甲文献', '脉络乙文献', '砖砌文献甲（e2e）']
    const frameTitles = async (): Promise<string[]> =>
      await frame.locator('.tl-card').evaluateAll(
        (els, ts) => els.map((e) => ts.find((t) => (e.textContent ?? '').includes(t)) ?? ''),
        titles
      )
    // W 实测（computed width——transform 正交）+分行布防卫（四卡 [3,1]）
    const w = await contentWidthOf(frame)
    const rowsExpected = partitionRows(4, w)
    expect(rowsExpected.map((r) => r.length), `γ1 布防卫：W=${w.toFixed(1)}→[3,1]（奇行第 4 卡）`).toEqual([3, 1])
    await expect.poll(async () => await frame.locator('.tl-row').count(), { timeout: 5_000 }).toBe(rowsExpected.length)

    // 拖第 4 卡（奇行）→指针=甲左 1/4（算术 cell1 中心左——D6 直入无绕行带）
    const brick = nodeG(win, '砖砌文献甲（e2e）')
    const cardA = nodeG(win, '脉络甲文献')
    const bb = await brick.boundingBox()
    const ab = await cardA.boundingBox()
    if (bb === null || ab === null) throw new Error('卡不可见')
    await win.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2)
    await win.mouse.down()
    await win.mouse.move(ab.x + ab.width * 0.25, ab.y + ab.height / 2, { steps: 6 })
    const ph = win.locator('.drag-slot:not(.cand)')
    await expect(ph).toHaveText('置 入', { timeout: 5_000 })
    const nb = await ph.evaluate((el) => ({
      prev: (el.previousElementSibling?.textContent ?? '').replace(/\s+/g, ''),
      next: (el.nextElementSibling?.textContent ?? '').replace(/\s+/g, '')
    }))
    expect(nb.prev, 'γ1 拖中实态槽=含源 cell1（插位 1）——prev=根').toContain('脉络根文献')
    expect(nb.next, 'γ1 拖中实态槽 next=甲').toContain('脉络甲文献')
    // [B3 §6/§9 γ1 迁移] 候选 mask 计数=末行未占 cell（旧「含源网格全体
    // cell−插位格」语义退役）：四卡 [3,1] 预览 kids=[根,占位@1,乙,砖]——
    // row0 cap3 全占、末行 row1 cap2 实有 1（砖）→候选=[cell4] 共 1
    // （几何断言归 γ2/γ4）
    await expect(win.locator('.drag-slot.cand')).toHaveCount(1)
    await win.mouse.up()

    // settle：DOM 序=新序（插位 1）+行分布=partitionRows(4,W) 同源（D3 终布局）
    await expect.poll(async () => await frameTitles(), { timeout: 10_000 }).toEqual([
      '脉络根文献',
      '砖砌文献甲（e2e）',
      '脉络甲文献',
      '脉络乙文献'
    ])
    const rowCounts = []
    for (let r = 0; r < rowsExpected.length; r++) {
      rowCounts.push(await frame.locator('.tl-row').nth(r).locator('.tl-card').count())
    }
    expect(rowCounts, `γ1 settle 行分布=partitionRows 同源（W=${w.toFixed(1)}）`).toEqual(
      partitionRows(4, w).map((r) => r.length)
    )

    // settle 清场（transitionend 后 inline 清空）=FLIP 回评起算前提
    await expect
      .poll(async () => await brick.evaluate((el) => (el.getAttribute('style') ?? '') === ''), { timeout: 10_000 })
      .toBe(true)
    // 目标=算术直读（D9）：终位 index → positionOf cell → 框 border 内缘+padding 系换算
    const fb = await frame.boundingBox()
    const bl = await frame.evaluate((el) => parseFloat(getComputedStyle(el).borderLeftWidth) || 0)
    const bt = await frame.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth) || 0)
    if (fb === null) throw new Error('月框不可见：2020|5')
    const finalIdx = await frame.evaluate(
      (el, marker) =>
        Array.from(el.querySelectorAll('.tl-card[data-node-id]')).findIndex((c) =>
          (c.textContent ?? '').includes(marker)
        ),
      '砖砌文献甲'
    )
    expect(finalIdx).toBe(1)
    const cell = positionOf(finalIdx, w)
    const ex = fb.x + bl + FRAME_PAD_LEFT + (cell.row % 2 === 1 ? OFFSET_O : 0) + PITCH_X * cell.col
    const ey = fb.y + bt + FRAME_PAD_TOP + PITCH_Y * cell.row
    // 连续 3 帧 rAF 采样（settle 结束事件后首帧起——D9 起算窗）≤1px/轴
    const frames = await brick.evaluate(
      (el, n) =>
        new Promise<Array<{ x: number; y: number }>>((resolve) => {
          const out: Array<{ x: number; y: number }> = []
          const tick = (): void => {
            const r = el.getBoundingClientRect()
            out.push({ x: r.x, y: r.y })
            if (out.length < n) requestAnimationFrame(tick)
            else resolve(out)
          }
          requestAnimationFrame(tick)
        }),
      3
    )
    expect(frames.length).toBe(3)
    frames.forEach((f, i) => {
      expect(Math.abs(f.x - ex), `γ1 帧 ${i} x：实测 ${f.x.toFixed(1)} vs 算术 ${ex.toFixed(1)}（positionOf 同源，≤1px）`).toBeLessThanOrEqual(1)
      expect(Math.abs(f.y - ey), `γ1 帧 ${i} y：实测 ${f.y.toFixed(1)} vs 算术 ${ey.toFixed(1)}（≤1px）`).toBeLessThanOrEqual(1)
    })
    const saveBtn = win.getByTestId('lineage-save-btn')
    if (await saveBtn.isEnabled()) {
      await saveBtn.click()
      await expect(saveBtn).toBeDisabled({ timeout: 10_000 })
    }
    await app.close()
  })

  /**
   * [F-SLOTGRID-01 U3 γ2→B3 §6] 候选 mask（occupancy——末行未占 cell 全画）+
   * 滞回直入（1280 视口水平插入用例）：拖乙→指针甲左半（算术含源网格恒稳
   * 直入插位 1）；候选槽计数=candidateCells(total,w)（末行未占 cell——被占格
   * 零 faded，旧「含源 cell 全集−插位格」语义退役）+逐槽几何=candidateSlotAt
   * 同源（框 border 内缘换算，zoom=1 前提）±1px；松手落点=insertIdx（显示=
   * 落点同源——候选是空位提示面非逐格插入预告）。[B3 §9 γ2 夹具迁移] 三卡
   * 单行 [3] 行满零候选（正候选形态不可达）→加第四卡丁成 [3,1]：末行 row1
   * 实有 1/cap2→候选=[cell4] 奇行 append 位（γ1 幽灵行同型种子）。
   */
  test('γ2 [F-SLOTGRID-01 U3/B3 §6] 候选 mask（末行未占 cell）+滞回直入（1280 四卡 [3,1]）：槽几何/计数与松手落点同源', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-g2-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    // 第 4 篇幽灵行（B3 §9 γ2 夹具迁移——四卡 [3,1] 正候选形态；月组种子载荷
    // 直写，paperId FK 必填=γ1 同型先 seedPaperRow 再入 nodes）
    const sha4 = createHash('sha256').update('lg-ghost-e2e-lg-d').digest('hex')
    const ref4 = `${sha4.slice(0, 2)}/${sha4.slice(2, 4)}/${sha4}.pdf`
    await seedPaperRow(userData, ref4, sha4, '脉络丁文献', 'e2e-lg-d')
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 },
        { paperId: 'e2e-lg-b', title: '脉络乙文献', year: 2020, month: 5, slot: 3 },
        { paperId: 'e2e-lg-d', title: '脉络丁文献', year: 2020, month: 5, slot: 4 }
      ],
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 1280, height: 860 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()

    const frame = win.locator('.month-frame[data-frame-key="2020|5"]')
    const w = await contentWidthOf(frame)
    expect(partitionRows(4, w).map((r) => r.length), `γ2 布防卫：W=${w.toFixed(1)}→[3,1]（B3 §9 夹具迁移——第四卡丁）`).toEqual([3, 1])
    await expect.poll(async () => await frame.locator('.tl-row').count(), { timeout: 5_000 }).toBe(2)

    const root = nodeG(win, '脉络根文献')
    const cardA = nodeG(win, '脉络甲文献')
    const cardB = nodeG(win, '脉络乙文献')
    // [F-VISFB-67 轮 3 N4 同型] 横向共视锚：drag 两端乙(row0 col2)↔甲(row0
    // col1) 先滚动锚定再取 bbox（CI 窄视口 boundingBox+拖拽须先滚动锚定）
    await cardB.evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
    await cardA.evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
    const rb = await root.boundingBox()
    const ab = await cardA.boundingBox()
    const bb = await cardB.boundingBox()
    if (rb === null || ab === null || bb === null) throw new Error('卡不可见')
    await win.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2)
    await win.mouse.down()
    // 甲左 1/4=算术 cell1 中心左——直入插位 1（含源 [根,甲,乙,丁] 源=乙
    // srcIdx=2；预览 kids=[根,占位@1,甲,丁]→[3,1] 末行丁占 cell3）
    const px = ab.x + ab.width * 0.25
    const py = ab.y + ab.height / 2
    await win.mouse.move(px, py, { steps: 6 })
    const ph = win.locator('.drag-slot:not(.cand)')
    await expect(ph).toHaveText('置 入', { timeout: 5_000 })
    const neighbors = async (): Promise<{ prev: string; next: string }> =>
      await ph.evaluate((el) => ({
        prev: (el.previousElementSibling?.textContent ?? '').replace(/\s+/g, ''),
        next: (el.nextElementSibling?.textContent ?? '').replace(/\s+/g, '')
      }))
    const n1 = await neighbors()
    expect(n1.prev, 'γ2 直入插位 1：实态槽 prev=根（无绕行带）').toContain('脉络根文献')
    expect(n1.next, 'γ2 直入插位 1：实态槽 next=甲').toContain('脉络甲文献')
    // 滞回治理（D6）：同坐标重复 move（占位槽已腾位）——邻位恒稳
    await win.mouse.move(px, py, { steps: 3 })
    const n2 = await neighbors()
    expect(n2).toEqual(n1)

    // 候选 mask 几何（B3 §6/[B3 §9 γ2 迁移]）：count=candidateCells(4,w)=[4]
    // 共 1（末行 row1 cap2 实有 1——丁占 cell3，cell4=奇行 append 位）+
    // 逐槽 bbox=candidateSlotAt 同源 ±1px
    const cands = win.locator('.drag-slot.cand')
    await expect(cands).toHaveCount(1)
    const fb = await frame.boundingBox()
    const bl = await frame.evaluate((el) => parseFloat(getComputedStyle(el).borderLeftWidth) || 0)
    const bt = await frame.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth) || 0)
    if (fb === null) throw new Error('月框不可见：2020|5')
    const boxes = await cands.evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect()
        return { x: r.x, y: r.y }
      })
    )
    const expectedCells = [candidateSlotAt(4, w)]
    for (const b of boxes) {
      const hit = expectedCells.find(
        (c) => Math.abs(fb.x + bl + c.x - b.x) <= 1 && Math.abs(fb.y + bt + c.y - b.y) <= 1
      )
      expect(
        hit,
        `γ2 候选槽 (${b.x.toFixed(1)},${b.y.toFixed(1)}) 未命中算术 cell 集 ${JSON.stringify(expectedCells)}（±1px）`
      ).toBeDefined()
      if (hit !== undefined) expectedCells.splice(expectedCells.indexOf(hit), 1) // 单射
    }
    await win.mouse.up()
    // 松手落点=insertIdx 格（显示=落点同源——D8/B3 §6）
    await expect
      .poll(
        async () =>
          await frame.locator('.tl-card').evaluateAll(
            (els, ts) => els.map((e) => ts.find((t) => (e.textContent ?? '').includes(t)) ?? ''),
            ['脉络根文献', '脉络甲文献', '脉络乙文献', '脉络丁文献']
          ),
        { timeout: 10_000 }
      )
      .toEqual(['脉络根文献', '脉络乙文献', '脉络甲文献', '脉络丁文献'])
    const saveBtn = win.getByTestId('lineage-save-btn')
    if (await saveBtn.isEnabled()) {
      await saveBtn.click()
      await expect(saveBtn).toBeDisabled({ timeout: 10_000 })
    }
    await app.close()
  })

  /**
   * [F-SLOTGRID-01 U3 γ3→F-VISFB-67 裁 R1] 原纵排语义用例（1000 视口 1/1
   * 跨行插入按 y 行带）随窄视口低容量分行退役翻面：地板三改后 W 恒 577
   * （归一化内容盒宽 549.8），1/1 容量带（W<328）真机 extinct——新契约=
   * 用户裁决「脉络图缩放独立，不应该出现〔窄视口分行〕」的行为锁定：
   * 3 卡同月在窄视口（640）=单行 [3] 不纵排+卡序=数组序+全卡右缘不超
   * 月框内容右缘（无裁切）+卡恒 128。跨行插入/落位几何面由 γ1/γ2/γ4
   * （1280 多行态）承载。zoom=1 前提（读数未触缩放）。
   */
  test('γ3 [F-VISFB-67 裁 R1] 窄视口地板契约：3 卡月单行 [3]（纵排分行退役——用户裁决「不应该出现」）', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-g3-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 },
        { paperId: 'e2e-lg-b', title: '脉络乙文献', year: 2020, month: 5, slot: 3 }
      ],
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 640, height: 800 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })

    const frame = win.locator('.month-frame[data-frame-key="2020|5"]')
    // 地板读数锚：raw computed width≥577（border-box——U0 钉死；[轮 3 W5]
    // 稳健化≥地板值——此处刻意 raw 读：地板=CSS min-width 作用于 border-box
    // 口径；归一化输入 549.8 由 use-capacity-layout 承载，n=3/m=2 同段）
    await expect
      .poll(async () => await frame.evaluate((el) => parseFloat(getComputedStyle(el).width)), { timeout: 5_000 })
      .toBeGreaterThanOrEqual(577)
    // 新契约主锚：3 卡单行 [3]（纵排分行不出现——一行放不下则此锚红）
    await expect
      .poll(async () => await frame.locator('.tl-row').count(), { timeout: 5_000 })
      .toBe(1)
    expect(await frame.locator('.tl-row').first().locator('.tl-card').count(), '单行三卡').toBe(3)
    // 卡序=数组序（INV-75 承载——纵排退役不迁就 DOM 序；文本锚=原 γ3 同法）
    expect(
      await frame.locator('.tl-card').evaluateAll(
        (els, ts) => els.map((e) => ts.find((t) => (e.textContent ?? '').includes(t)) ?? ''),
        ['脉络根文献', '脉络甲文献', '脉络乙文献']
      )
    ).toEqual(['脉络根文献', '脉络甲文献', '脉络乙文献'])
    // 卡恒 128（窄视口压缩族退役）
    const cardWs = await frame
      .locator('.tl-card')
      .evaluateAll((els) => els.map((e) => (e instanceof HTMLElement ? e.offsetWidth : -1)))
    expect(new Set(cardWs).size === 1 && cardWs[0] === 128, `卡宽恒 128（实测 ${JSON.stringify(cardWs)}）`).toBe(true)
    // 全卡右缘不超月框裁切边界（[k1-W1/N3 措辞] 裁切边界=框 padding-box 内缘
    // （gBCR 右−右边框）——.month-frame overflow:hidden 实际裁切线）
    const clip = await frame.evaluate((el) => {
      const clipRight = el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).borderRightWidth)
      return Array.from(el.querySelectorAll('.tl-card')).map((c) => c.getBoundingClientRect().right - clipRight)
    })
    expect(clip.length, '裁切采样数=月框卡实计数（行为锚=同例单行三卡计数）').toBe(await frame.locator('.tl-card').count())
    for (const over of clip) {
      expect(over, `卡右缘超裁切边界量（正=裁切）：${over.toFixed(1)}`).toBeLessThanOrEqual(0.5)
    }
    await app.close()
  })

  /**
   * [F-SLOTGRID-01 U4 γ4·U3 门一 d1-N4→B3 §6] 奇行候选/落点几何补例：γ1 落位
   * 断言只走偶行支（finalIdx=1）/γ2 候选=奇行 append 位 cell4——奇行卡占位格
   * （cell3）无候选断言面。四卡 [3,1]（1280→W=558.4，γ1 同构夹具）拖首卡
   * （偶行源）：①候选 mask=candidateCells(4,w)=[4]——奇行 append 位 cell4
   * （x=12+φ+PITCH_X·col1=312，直锚 FRAME_PAD_LEFT+OFFSET_O+PITCH_X 常量式，
   * phaseOfRow/PITCH 变异即红；cell3=预览中被第 4 卡占用格零候选——B3 §6.2）；
   * ②实态槽随插位入奇行（cell3 在流占位）；③settle 落位=positionOf 奇行支
   * （OFFSET_O 分支——γ1/γ3 未走支）。zoom=1 前提。
   */
  test('γ4 [F-SLOTGRID-01 U4/B3 §6] 奇行候选/落点几何：候选=奇行 append 位 cell4 φ=100+实态槽入奇行+settle 落位=positionOf 奇行支', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-g4-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    // 第 4 篇幽灵行（月组种子载荷直写——γ1 同型）
    const sha4 = createHash('sha256').update('lg-ghost-e2e-lg-brick-b').digest('hex')
    const ref4 = `${sha4.slice(0, 2)}/${sha4.slice(2, 4)}/${sha4}.pdf`
    await seedPaperRow(userData, ref4, sha4, '砖砌文献乙（e2e）', 'e2e-lg-brick-b')
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 },
        { paperId: 'e2e-lg-b', title: '脉络乙文献', year: 2020, month: 5, slot: 3 },
        { paperId: 'e2e-lg-brick-b', title: '砖砌文献乙（e2e）', year: 2020, month: 5, slot: 4 }
      ],
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 1280, height: 860 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()

    const frame = win.locator('.month-frame[data-frame-key="2020|5"]')
    const titles = ['脉络根文献', '脉络甲文献', '脉络乙文献', '砖砌文献乙（e2e）']
    const frameTitles = async (): Promise<string[]> =>
      await frame.locator('.tl-card').evaluateAll(
        (els, ts) => els.map((e) => ts.find((t) => (e.textContent ?? '').includes(t)) ?? ''),
        titles
      )
    const w = await contentWidthOf(frame)
    expect(partitionRows(4, w).map((r) => r.length), `γ4 布防卫：W=${w.toFixed(1)}→[3,1]（奇行第 4 卡）`).toEqual([3, 1])
    await expect.poll(async () => await frame.locator('.tl-row').count(), { timeout: 5_000 }).toBe(2)

    // 拖首卡根（偶行 cell0 源）→指针=甲左 1/4（cell1 中心左→直入插位 0——
    // 含源 [根,甲,乙,砖乙] 源=根 srcIdx=0）
    const root = nodeG(win, '脉络根文献')
    const cardA = nodeG(win, '脉络甲文献')
    const brickB = nodeG(win, '砖砌文献乙（e2e）')
    const rb = await root.boundingBox()
    const ab = await cardA.boundingBox()
    const kb = await brickB.boundingBox()
    if (rb === null || ab === null || kb === null) throw new Error('卡不可见')
    await win.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2)
    await win.mouse.down()
    await win.mouse.move(ab.x + ab.width * 0.25, ab.y + ab.height / 2, { steps: 6 })
    const ph = win.locator('.drag-slot:not(.cand)')
    await expect(ph).toHaveText('置 入', { timeout: 5_000 })

    // ①候选 mask=奇行 append 位（d1-N4/B3 §6 核心）：insertIdx=0→预览
    // kids=[占位@0,甲,乙,砖乙]——row0 cap3 全占、末行 row1 cap2 实有 1（砖乙
    // 占 cell3）→候选=candidateCells(4,w)=[4]，cell4=奇行（row1 col1）——
    // 逐槽 bbox=candidateSlotAt 同源 ±1px
    const cands = win.locator('.drag-slot.cand')
    await expect(cands).toHaveCount(1)
    const fb = await frame.boundingBox()
    const bl = await frame.evaluate((el) => parseFloat(getComputedStyle(el).borderLeftWidth) || 0)
    const bt = await frame.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth) || 0)
    if (fb === null) throw new Error('月框不可见：2020|5')
    const boxes = await cands.evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect()
        return { x: r.x, y: r.y }
      })
    )
    const expectedCells = [4].map((k) => ({ k, pos: candidateSlotAt(k, w) }))
    for (const b of boxes) {
      const hit = expectedCells.find(
        (c) => Math.abs(fb.x + bl + c.pos.x - b.x) <= 1 && Math.abs(fb.y + bt + c.pos.y - b.y) <= 1
      )
      expect(
        hit,
        `γ4 候选槽 (${b.x.toFixed(1)},${b.y.toFixed(1)}) 未命中算术 cell 集（奇行 append 位 cell4）${JSON.stringify(expectedCells.map((c) => [c.k, c.pos]))}（±1px）`
      ).toBeDefined()
      if (hit !== undefined) expectedCells.splice(expectedCells.indexOf(hit), 1) // 单射
    }
    // φ=100 相位直锚（常量式非同源自引用）：渲染奇行候选（max-y 槽）x=
    // 框 border 内缘+12+OFFSET_O+PITCH_X·col1（cell4=[3,1] row1/col1——
    // [B3 §9 γ4 迁移] 旧 cell3=112px 是预览中被第 4 卡占用格的位置）——
    // phaseOfRow/PITCH_X 变异即红
    const oddCand = boxes.reduce((a, b) => (b.y > a.y ? b : a))
    expect(
      Math.abs(oddCand.x - (fb.x + bl + FRAME_PAD_LEFT + OFFSET_O + PITCH_X)),
      `γ4 奇行候选 x 相位=φ+col1 节距（OFFSET_O=${OFFSET_O}+PITCH_X=${PITCH_X}）——实测 ${oddCand.x.toFixed(1)} vs ${(fb.x + bl + FRAME_PAD_LEFT + OFFSET_O + PITCH_X).toFixed(1)}（≤1px）`
    ).toBeLessThanOrEqual(1)
    expect(Math.abs(oddCand.y - (fb.y + bt + FRAME_PAD_TOP + PITCH_Y)), 'γ4 奇行候选 y=行 1 节距（≤1px）').toBeLessThanOrEqual(1)

    // ②实态槽随指针入奇行：指针=砖乙（cell3 奇行卡）右 1/4→p=4→插位 3（组末）
    await win.mouse.move(kb.x + kb.width * 0.75, kb.y + kb.height / 2, { steps: 6 })
    await expect(ph).toHaveText('置 入', { timeout: 5_000 })
    const liveRowOdd = await ph.evaluate((el) => el.closest('.tl-row')?.classList.contains('odd') ?? false)
    expect(liveRowOdd, 'γ4 实态槽随插位入奇行（cell3 在流占位）').toBe(true)
    await win.mouse.up()

    // ③settle：DOM 序=新序（插位 3=组末）+落位=positionOf 奇行支（φ=100 分支）
    await expect.poll(async () => await frameTitles(), { timeout: 10_000 }).toEqual([
      '脉络甲文献',
      '脉络乙文献',
      '砖砌文献乙（e2e）',
      '脉络根文献'
    ])
    await expect
      .poll(async () => await root.evaluate((el) => (el.getAttribute('style') ?? '') === ''), { timeout: 10_000 })
      .toBe(true)
    const cell = positionOf(3, w)
    expect(cell.row, 'γ4 落位行=奇行=非首行（精确行值由同例行分布锚+DOM 序末位蕴含承载；≤1px 锚=positionOf 同源一致性，非独立行值锁）').toBeGreaterThan(0)
    const gb = await root.boundingBox()
    if (gb === null) throw new Error('落位卡不可见')
    expect(
      Math.abs(gb.x - (fb.x + bl + FRAME_PAD_LEFT + OFFSET_O + PITCH_X * cell.col)),
      `γ4 落位 x=positionOf 奇行支（φ=100——实测 ${gb.x.toFixed(1)} vs 算术 ${(fb.x + bl + FRAME_PAD_LEFT + OFFSET_O + PITCH_X * cell.col).toFixed(1)}，≤1px）`
    ).toBeLessThanOrEqual(1)
    expect(Math.abs(gb.y - (fb.y + bt + FRAME_PAD_TOP + PITCH_Y * cell.row)), 'γ4 落位 y=positionOf 奇行支（≤1px）').toBeLessThanOrEqual(1)
    const rowCounts = []
    for (let r = 0; r < 2; r++) {
      rowCounts.push(await frame.locator('.tl-row').nth(r).locator('.tl-card').count())
    }
    expect(rowCounts, `γ4 settle 行分布=partitionRows 同源（W=${w.toFixed(1)}）`).toEqual(partitionRows(4, w).map((r) => r.length))
    const saveBtn = win.getByTestId('lineage-save-btn')
    if (await saveBtn.isEnabled()) {
      await saveBtn.click()
      await expect(saveBtn).toBeDisabled({ timeout: 10_000 })
    }
    await app.close()
  })

  /**
   * [F-UIRES-03 T0→C2 改写] 样板③=吸附高亮几何卫士（设计稿 §8.1.3/§2 C2
   * ——INV-96 锚渲染面）。[C2·P2] DrawAnchorHint 演化后形态=dot 直径 **12
   * 屏幕 px 恒定**（画布 r=6/z zoom 补偿）+ring+.snapped 类——r=3.2 旧断言
   * 随形态同步改写（T0 头注「形态变即红属预期提醒」语义沿承）。armed hover
   * 近右缘中点锚→断 circle.snapped bbox：中心=卡右缘几何中点 |diff|≤1px+
   * 尺寸 12×12（屏幕域三档恒定——zoom 补偿正确性即由此钉死）。冻结优先。
   * zoom 矩阵 {0.8,1.0,1.5}（§8.1.2）。armed 待机无写链——close 免保存。
   */
  test('样板③ 吸附高亮几何（三档 zoom 卫士——C2 形态：12 屏幕 px 恒定+中心=锚心）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-s3-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 }
      ],
      edges: []
    })

    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 1280, height: 860 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-solid').click()
    const root = nodeG(win, '脉络根文献')
    const hintSvg = win.getByTestId('draw-anchor-hint')
    for (const z of [0.8, 1.0, 1.5]) {
      await zoomProbe(win, z, async () => {
        const rb = await root.boundingBox()
        if (rb === null) throw new Error(`卡不可见（zoom=${z}）`)
        // armed hover 近右缘中点锚（右中锚=最近锚——T12b 先例位形同款）
        await win.mouse.move(rb.x + rb.width - 2, rb.y + rb.height / 2)
        await expect(hintSvg).toHaveCount(1, { timeout: 5_000 })
        const restore = await freezeAnimations(win)
        // dot=12 屏幕 px 恒定（zoom 补偿 r=6/z×z）——中心=卡右缘中点±1px
        await expectRectNear(
          hintSvg.locator('circle.snapped'),
          {
            x: rb.x + rb.width - 6,
            y: rb.y + rb.height / 2 - 6,
            width: 12,
            height: 12
          },
          1
        )
        await restore()
      })
    }
    await app.close()
  })

  /**
   * [F-UIRES-03 C2·P1 / F-ANCHFIX-01 批 1c] 断言①=静态锚点几何（12 锚全显）：
   * armed 态每卡 4 side×3 slot=12 锚（.card-anchor-dot——DOM 常驻+CSS 显隐）
   * 逐一核 |渲染锚心−卡边 ¼/½/¾ 位|≤1px（DoD 直引测量式：rect.left+
   * rect.width/2 vs 期望槽位——gBCR 取盒）；armed 通道 dot 直径 5px
   * （--r:2.5px 小型化——裁决 C/R4 视觉初值，computed 断言）；显隐两支=
   * armed 全卡 12 dot 可见+select 态 hover 卡仅 ½ 位（slot1）可见/离开隐藏
   * （CSS 通道承载面）；hover 通道 dot 直径 8px 沿承（computed 断言）。
   * zoom 矩阵 {0.8,1.0,1.5}。armed 待机无写链——close 免保存。
   */
  test('C2a 静态锚点层：armed 12 锚锚心=卡边 ¼/½/¾ 位（三档 zoom×每卡 12 锚）+hover ½ 位显隐', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-c2a-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 }
      ],
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 1280, height: 860 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const root = nodeG(win, '脉络根文献')
    await expect(root).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-solid').click()
    for (const z of [0.8, 1.0, 1.5]) {
      await zoomProbe(win, z, async () => {
        // [RR1-1] pointer-events 单源断言（一锚即可——12 锚同容器类 .card-anchors
        // 统一继承，computed 继承链证容器规则在场；dot 若拦交互即红）
        const pe = await root
          .locator('.card-anchor-dot[data-anchor-side="top"][data-anchor-slot="1"]')
          .evaluate((el) => getComputedStyle(el).pointerEvents)
        expect(pe).toBe('none')
        // [批 1c⑤f 改值] armed 通道 dot 尺寸 computed 断言（--r:2.5px→直径 5px）
        const sizes = await root
          .locator('.card-anchor-dot')
          .evaluateAll((els) => els.map((el) => `${getComputedStyle(el).width}×${getComputedStyle(el).height}`))
        expect(sizes).toHaveLength(12)
        for (const s of sizes) expect(s, `zoom=${z} armed dot 直径`).toBe('5px×5px')
        for (const card of [root, nodeG(win, '脉络甲文献')]) {
          const rb = await card.boundingBox()
          if (rb === null) throw new Error(`卡不可见（zoom=${z}）`)
          const fr = [0.25, 0.5, 0.75]
          for (const side of ['top', 'bottom', 'left', 'right'] as const) {
            for (let slot = 0; slot <= 2; slot++) {
              const f = fr[slot]!
              const exp =
                side === 'top'
                  ? { x: rb.x + rb.width * f, y: rb.y }
                  : side === 'bottom'
                    ? { x: rb.x + rb.width * f, y: rb.y + rb.height }
                    : side === 'left'
                      ? { x: rb.x, y: rb.y + rb.height * f }
                      : { x: rb.x + rb.width, y: rb.y + rb.height * f }
              const dot = card.locator(`.card-anchor-dot[data-anchor-side="${side}"][data-anchor-slot="${slot}"]`)
              await expect(dot).toBeVisible()
              const rect = await dot.evaluate((el) => el.getBoundingClientRect())
              expect(
                Math.abs(rect.left + rect.width / 2 - exp.x),
                `zoom=${z} ${side}${slot} 锚心 x：实测 ${rect.left + rect.width / 2} vs 期望 ${exp.x}`
              ).toBeLessThanOrEqual(1)
              expect(
                Math.abs(rect.top + rect.height / 2 - exp.y),
                `zoom=${z} ${side}${slot} 锚心 y：实测 ${rect.top + rect.height / 2} vs 期望 ${exp.y}`
              ).toBeLessThanOrEqual(1)
            }
          }
        }
      })
    }
    // 显隐②分支：select 态 hover 卡=仅 ½ 位（slot1）锚点可见（edit 态 hover
    // 通道——.editing 域；其余 slot dot display:none——批 1c 收窄语义沿承）
    await win.getByTestId('lineage-tool-select').click()
    const rbSel = await root.boundingBox()
    if (rbSel === null) throw new Error('select 态卡不可见')
    await win.mouse.move(rbSel.x + rbSel.width / 2, rbSel.y + rbSel.height / 2)
    const hoverTopMid = root.locator('.card-anchor-dot[data-anchor-side="top"][data-anchor-slot="1"]')
    await expect(hoverTopMid).toBeVisible()
    await expect(root.locator('.card-anchor-dot[data-anchor-side="top"][data-anchor-slot="0"]')).toBeHidden()
    await expect(root.locator('.card-anchor-dot[data-anchor-side="top"][data-anchor-slot="2"]')).toBeHidden()
    // [批 1c⑤f 改值] hover 通道 dot 尺寸 computed 断言（--r 基值 4px→直径 8px 沿承）
    const hoverSz = await hoverTopMid.evaluate((el) => {
      const cs = getComputedStyle(el)
      return `${cs.width}×${cs.height}`
    })
    expect(hoverSz, 'hover 通道 slot1 dot 直径 8px 沿承').toBe('8px×8px')
    // 移出卡（工具条空白）=隐藏（display:none 通道）
    await win.mouse.move(640, 20)
    await expect(hoverTopMid).toBeHidden()
    // [F-UIRES-03 B5①搭车 v1.15 第五轮①] browse 负锚：退编辑模式 hover 卡→
    // 锚点隐藏（hover 显锚支收窄仅 edit 态——browse 无画线工具，显锚=视觉噪声）。
    // computed 断言载体=容器 .card-anchors（display 规则承载面——display:none
    // 子树内子元素 computed display 返回自身值 block 非 none，子元素断言不可用）
    await win.getByTestId('lineage-mode-browse').click()
    const rbBrowse = await root.boundingBox()
    if (rbBrowse === null) throw new Error('browse 态卡不可见')
    await win.mouse.move(rbBrowse.x + rbBrowse.width / 2, rbBrowse.y + rbBrowse.height / 2)
    const dispBrowse = await root.locator('.card-anchors').evaluate((el) => getComputedStyle(el).display)
    expect(dispBrowse, 'browse 态 hover 卡锚层 display:none（收窄负锚）').toBe('none')
    await expect(hoverTopMid).toBeHidden()
    await app.close()
  })

  /**
   * [F-UIRES-03 C2·P2/P4] 断言②③=吸附高亮↔落点吸附一致（设计稿 §2 C2：
   * 封「看到高亮点不中」复归）。③入域（近锚）→circle.snapped 在场→出域
   * （卡中心）→卸载（类撤）；②高亮态拖拽：dragging+snap 高亮在最近锚位→
   * 冻结态读 drop 前末帧预览线端点（draw-preview line x2/y2 内容坐标）=
   * 目标锚心±0.5px→drop 后边建立（两卡图=卡对正确——边渲染端点由路由器
   * selectAnchor 自选=F-ROUTE-02 域，不断言 path 端点）。落边入暂存=dirty
   * →收尾保存后 close。
   */
  test('C2b 吸附高亮↔落点一致：入/出域类切换+末帧预览端点=锚心±0.5px+落边建立', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-c2b-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 }
      ],
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.setViewportSize({ width: 1280, height: 860 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const root = nodeG(win, '脉络根文献')
    const cardA = nodeG(win, '脉络甲文献')
    await expect(root).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-solid').click()
    const hintSvg = win.getByTestId('draw-anchor-hint')
    // ③ 入域：hover 近源卡右中锚→高亮在场（snapped 类）
    const rb = await root.boundingBox()
    if (rb === null) throw new Error('源卡不可见')
    const srcAnchor = { x: rb.x + rb.width, y: rb.y + rb.height / 2 }
    await win.mouse.move(srcAnchor.x - 2, srcAnchor.y)
    await expect(hintSvg.locator('circle.snapped')).toHaveCount(1, { timeout: 5_000 })
    // ③ 出域：移到卡中心（距最近锚 64>12）→高亮卸载（类撤）
    await win.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2)
    await expect(hintSvg).toHaveCount(0, { timeout: 5_000 })
    // ② 高亮态拖拽：回源锚近旁 down→move 目标卡左中锚近旁（snap 高亮）
    await win.mouse.move(srcAnchor.x - 2, srcAnchor.y)
    await expect(hintSvg.locator('circle.snapped')).toHaveCount(1, { timeout: 5_000 })
    const aBox = await cardA.boundingBox()
    if (aBox === null) throw new Error('目标卡不可见')
    const tgtAnchor = { x: aBox.x, y: aBox.y + aBox.height / 2 }
    await win.mouse.down()
    await win.mouse.move(tgtAnchor.x + 3, tgtAnchor.y - 2, { steps: 6 })
    await expect(hintSvg.locator('circle.snapped')).toHaveCount(1, { timeout: 5_000 })
    // 末帧预览线端点=目标锚心±0.5px（冻结态——内容坐标属性直读）
    const restore = await freezeAnimations(win)
    const contentRect = await win.evaluate(() => {
      const el = document.querySelector('.tl-content')
      if (el === null) throw new Error('.tl-content 不在场')
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top }
    })
    // zoom=1（zoomProbe 未用——本例基档）；期望内容坐标=目标锚屏幕位逆变换
    const expX = tgtAnchor.x - contentRect.left
    const expY = tgtAnchor.y - contentRect.top
    const end = await win
      .getByTestId('draw-preview')
      .locator('line')
      .evaluate((el) => ({ x: Number(el.getAttribute('x2')), y: Number(el.getAttribute('y2')) }))
    expect(Math.abs(end.x - expX), `末帧端点 x：实测 ${end.x} vs 锚心 ${expX}`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(end.y - expY), `末帧端点 y：实测 ${end.y} vs 锚心 ${expY}`).toBeLessThanOrEqual(0.5)
    await restore()
    // drop：落点吸附建边（两卡图 count 0→1=卡对正确）
    await expect(win.locator('svg.tl-edges path.tl-edge')).toHaveCount(0)
    await win.mouse.up()
    await expect(win.locator('svg.tl-edges path.tl-edge')).toHaveCount(1, { timeout: 5_000 })

    // 落边入暂存=dirty——收尾保存防 quit 拦截
    const saveBtn = win.getByTestId('lineage-save-btn')
    if (await saveBtn.isEnabled()) {
      await saveBtn.click()
      await expect(saveBtn).toBeDisabled({ timeout: 10_000 })
    }
    await app.close()
  })

  /**
   * [F-VISFB-66 裁定 3] 换端清 via+dirty 期撤销五元组（§C.3/§C.4——验收锚）：
   * manual via 边（UI 加点物化）→拖 from 端柄落第三卡锚=换端（via 清=自动
   * 路径+落端钉定锚）→**dirty 期**撤销→五元组（from/to/双锚/via）恢复。
   * flush 成功=两栈清空（F13 Word 式基线重置）——「已 flush 后撤销」格结构
   * 性不存在，撤销窗口锁 dirty 期。
   */
  test('F-VISFB-66 换端清 via 重算+dirty 期撤销五元组恢复（E-RC-01）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-rc01-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 },
        { paperId: 'e2e-lg-b', title: '脉络乙文献', year: 2020, month: 6, slot: 1 }
      ],
      edges: [{ from: 'e2e-lg-root', to: 'e2e-lg-a', label: '' }]
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    // ① 物化 manual via：选线→段中点双击加点（T12 同型）
    await win.getByTestId('lineage-tool-select').click()
    const hit = win.locator('.tl-edge-hit').first()
    await hit.click({ force: true })
    await expect(win.getByTestId('edge-handles')).toBeVisible({ timeout: 5_000 })
    const hb = await hit.boundingBox()
    if (hb === null) throw new Error('命中层不可见')
    await hit.dblclick({ force: true, position: { x: hb.width * 0.5, y: hb.height / 2 } })
    await expect(win.locator('[data-testid="edge-handle-vertex"]')).toHaveCount(1, { timeout: 5_000 })
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-save-btn')).toBeDisabled({ timeout: 10_000 })
    // manual-override 在场（via 物化——冷面 route 直证）
    await expect
      .poll(async () => await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.route ?? ''), { timeout: 10_000 })
      .toBe('manual-override')
    // [定点修 B2] 五元组基线快照（撤销恢复的对账原值）：锚记串（from/to 两端
    // 卡 id+双锚 slot 全在其内）+路径 d 属性（via 内容几何单源——逐字符对账）
    const marksOriginal = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.anchors ?? '')
    expect(marksOriginal, '基线 marks 非空守卫').not.toBe('')
    const dOriginal = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => el.getAttribute('d') ?? '')
    expect(dOriginal, '基线 manual 路径 d 非空守卫').not.toBe('')
    // ② 换端：选线→拖 from 端柄→落乙卡左中锚（第三卡锚=合法换端）
    await hit.click({ force: true })
    await expect(win.getByTestId('edge-handles')).toBeVisible({ timeout: 5_000 })
    const root0 = nodeG(win, '脉络根文献')
    const cardB0 = nodeG(win, '脉络乙文献')
    const rb0 = await root0.boundingBox()
    const bb0 = await cardB0.boundingBox()
    if (rb0 === null || bb0 === null) throw new Error('换端双卡不可见')
    const fromHandle = win.locator('[data-testid="edge-handle-end"][data-end="from"]')
    const fh = await fromHandle.boundingBox()
    if (fh === null) throw new Error('from 端柄不可见')
    await win.mouse.move(fh.x + fh.width / 2, fh.y + fh.height / 2)
    await win.mouse.down()
    await win.mouse.move(bb0.x + 2, bb0.y + bb0.height / 2, { steps: 8 })
    await win.mouse.up()
    // 换端落定：via 清=自动路径（route≠manual-override）+落端钉定锚透出（:l1）
    await expect
      .poll(async () => await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.route ?? ''), { timeout: 10_000 })
      .not.toBe('manual-override')
    const marks1 = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.anchors ?? '')
    expect(marks1, '换端后 marks 非空守卫').not.toBe('')
    expect(marks1.split(',')[0]!.endsWith(':l1'), `换端后 from 端钉定锚=乙 left/1：${marks1}`).toBe(true)
    const dRC = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => el.getAttribute('d') ?? '')
    expect(dRC, '换端后自动路径 d 非空守卫').not.toBe('')
    // ③ dirty 期撤销（undo 钮）→五元组恢复（[定点修 B2] 快照恒等式：marks/d
    // 与基线逐字符恒等——from/to 卡 id+双锚 slot+via 内容全在两串内；弱形态
    // 断言〔前缀比对/不同卡互斥/恒真 1〕全部退役——恒等式逐项全覆盖）
    await expect(win.getByTestId('lineage-undo')).toBeEnabled({ timeout: 5_000 })
    await win.getByTestId('lineage-undo').click()
    // ③a via 恢复：route 复 manual-override（加点物化 via 回在）
    await expect
      .poll(async () => await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.route ?? ''), { timeout: 10_000 })
      .toBe('manual-override')
    // ③b/③c [定点修 B2] 五元组快照恒等：锚记串（from/to 卡 id+双锚 slot）与
    // 路径 d（via 内容几何）均与①基线逐字符恒等——恢复=全元组恢复
    const marks2 = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.anchors ?? '')
    expect(marks2, '撤销后 marks 非空守卫').not.toBe('')
    expect(marks2, `撤销后五元组端点锚=基线恒等（基=${marksOriginal} 现=${marks2}）`).toBe(marksOriginal)
    const d2 = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => el.getAttribute('d') ?? '')
    expect(d2, `撤销后 via 内容=基线路径恒等（d 逐字符——基/现长度 ${dOriginal.length}/${d2.length}）`).toBe(dOriginal)
    await expect(win.locator('svg.tl-edges path.tl-edge')).toHaveCount(1, { timeout: 5_000 })
    // ④ redo=restore 共用快照语义（[定点修 B2] 同组恒等重放）：回换端态——
    // marks/d 与②换端态快照逐字符恒等（via 清+源端 :l1 钉定全在内）
    await win.getByTestId('lineage-redo').click()
    await expect
      .poll(async () => await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.route ?? ''), { timeout: 10_000 })
      .not.toBe('manual-override')
    const marks3 = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.anchors ?? '')
    expect(marks3, 'redo 后 marks 非空守卫').not.toBe('')
    expect(marks3, `redo 回换端态端点锚恒等（②=${marks1} 现=${marks3}）`).toBe(marks1)
    const d3 = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => el.getAttribute('d') ?? '')
    expect(d3, `redo 回换端态路径恒等（②/现长度 ${dRC.length}/${d3.length}）`).toBe(dRC)
    // 收尾保存（dirty 会话防 quit 拦截）
    const saveBtn = win.getByTestId('lineage-save-btn')
    if (await saveBtn.isEnabled()) {
      await saveBtn.click()
      await expect(saveBtn).toBeDisabled({ timeout: 10_000 })
    }
    await app.close()
  })

  /**
   * [F-VISFB-66 §B.2] E-ESC-01：armed idle 态 Esc=**单层直达**退出工具（点两
   * 卡锚层删除后层序=paletteFor→tool 两层）；一次 Esc 画线钮失去 on 态。
   */
  test('F-VISFB-66 E-ESC-01：armed idle Esc 单层直达退出画线工具', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-esc66-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 }
      ],
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    const solidBtn = win.getByTestId('lineage-tool-solid')
    await solidBtn.click()
    await expect(solidBtn).toHaveClass(/on/)
    // 单次 Esc=单层直达（旧锚层删除后无中间层）
    await win.keyboard.press('Escape')
    await expect(solidBtn).not.toHaveClass(/on/)
    // 退出后画线面关闭负锚：近锚 hover 无 hint（select 态）
    const rb = await nodeG(win, '脉络根文献').boundingBox()
    if (rb === null) throw new Error('源卡不可见')
    await win.mouse.move(rb.x + rb.width - 2, rb.y + rb.height / 2)
    await expect(win.getByTestId('draw-anchor-hint')).toHaveCount(0)
    await app.close()
  })

  /**
   * [F-VISFB-66 承诺增强+回炉 R14-①] 落边锚 id 恒等（独立用例——基线 C2b
   * 增强断言外迁）：拖拽建边落定后 data-anchors=源:r1,目标:l1（双端钉定
   * 持久化→装配→anchorMarks 透出——落边端点=所按两锚直证）。
   */
  test('F-VISFB-66 落边锚 id 恒等：建边 data-anchors=:r1/:l1（双端钉定直证）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-c2p-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020, month: 5, slot: 1 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020, month: 5, slot: 2 }
      ],
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-solid').click()
    const root = nodeG(win, '脉络根文献')
    const cardA = nodeG(win, '脉络甲文献')
    const rb = await root.boundingBox()
    const ab = await cardA.boundingBox()
    if (rb === null || ab === null) throw new Error('卡不可见')
    await win.mouse.move(rb.x + rb.width - 2, rb.y + rb.height / 2)
    await win.mouse.down()
    await win.mouse.move(ab.x + 2, ab.y + ab.height / 2, { steps: 8 })
    await win.mouse.up()
    await expect(win.locator('svg.tl-edges path.tl-edge')).toHaveCount(1, { timeout: 5_000 })
    const marks = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.anchors ?? '')
    expect(marks, 'data-anchors 非空卫（钉定锚透出）').not.toBe('')
    const toks = marks.split(',')
    expect(toks).toHaveLength(2)
    expect(toks[0]!.endsWith(':r1'), `源端锚=right/1（按下锚）：${toks[0]}`).toBe(true)
    expect(toks[1]!.endsWith(':l1'), `目标端锚=left/1（落点锚）：${toks[1]}`).toBe(true)
    const saveBtn = win.getByTestId('lineage-save-btn')
    if (await saveBtn.isEnabled()) {
      await saveBtn.click()
      await expect(saveBtn).toBeDisabled({ timeout: 10_000 })
    }
    await app.close()
  })

  /**
   * [回炉 R14-②] T1 断言迁移段（豁免#1 净减面回收——骑缝号 reload+滚动容器
   * 锚几何族迁入保留面）：注入可滚面→scrollTop 真推进+首年份头滚出容器顶
   * +节点文本仍可断言+连线与卡 y 差恒定（滚动零跟随）→保存→reload 冷读
   * 骑缝号/年份头/月标签。
   */
  test('F-VISFB-66 T1 断言迁移段：滚动容器锚几何+reload 骑缝号冷读（R14-②）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-t1m-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, {
      nodes: [
        { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020 },
        { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2022 },
        { paperId: 'e2e-lg-b', title: '脉络乙文献', year: 2023 }
      ],
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await win.getByTestId('lineage-mode-edit').click()
    // 建一条源右中→目标右中的合法 band 边供 yDiff 断言；目标左中进线会穿年份头。
    await win.getByTestId('lineage-tool-solid').click()
    const root = nodeG(win, '脉络根文献')
    const cardA = nodeG(win, '脉络甲文献')
    // [F-LANEGRID-01 B4·CI 时序防御] 布局稳定双读（卡 rect 连续两读全等
    // ——RO→rAF 测量收敛证据）后再取 bbox 画线：慢机上 edit/工具切换后立即
    // 取 bbox 可能落在测量过渡帧（B4 首轮 CI 44681930043 T1 稳定红——
    // mouseup 落点随陈旧 rect 偏移致落边失败假设；waitForPaths 双读先例同型）
    const rectOf = async (): Promise<string> =>
      JSON.stringify(
        await win.evaluate(() =>
          Array.from(document.querySelectorAll('.tl-card[data-node-id]')).map((c) => {
            const r = c.getBoundingClientRect()
            return [r.x, r.y, r.width, r.height].map((v) => Math.round(v))
          })
        )
      )
    for (let i = 0; i < 20; i++) {
      const a = await rectOf()
      await win.waitForTimeout(150)
      if (a === (await rectOf())) break
    }
    // [F-E2EFLK-01 T1M 根治 v4 2026-11-21] 拖拽前滚动定位。根因链（四轮 CI 定谳）：
    // 画线拖拽接 drag-autoscroll（zone=容器高 20%/Vmax 1200px/s），CI 1024×768 目标
    // 锚深落底部带→拖拽中持续滚屏，慢机帧长使读点陈旧超 ±12 锚容差（44846425284=
    // up 侧 57px 漂移）；v1（44855427019）=定位块置于稳定双读前读到过渡帧；v2
    // （44858389954）=两病：①1024 宽下 .lg-toolbar（sticky top:0 z12）换行变高，
    // 可用窗容不下根/甲 241px 锚距；②单趟 shift 把两向修正求和抵消致轮间振荡不收敛。
    // v4=①测试内注入 .timeline{overflow-anchor:none}（滚动写入确定性生效）；②定位
    // 数学改单趟可行区间取中 Δ（两侧同余量，不再求和抵消）；③硬前置断言=两锚出带+
    // down 点不被工具栏遮盖（未达即抛带数字诊断，不进必败拖拽）。
    // [B5 设计稿 §3.1/§3.2/§11.3「lineage.spec：删除旧 sticky 注入补偿」——wave C 2026-11-25]
    // 原 v4 ①另注入 .lg-toolbar{position:static}（工具条 sticky 挂 .timeline 内——测试内撤粘）
    // 与带边 +50px 工具条让位：工具栏已迁页面顶部稳定外壳（不在画布滚动容器内），
    // 注入补偿与让位随旧方案删除；autoscroll 带=纯容器高 20%，几何断言面不变。
    await win.evaluate(() => {
      const style = document.createElement('style')
      style.id = 'e2e-t1m-anchor-off'
      style.textContent =
        '.timeline { overflow-anchor: none !important }'
      document.head.append(style)
    })
    for (let round = 0; round < 5; round++) {
      const settled = await win.evaluate((): boolean => {
        const tl = document.querySelector('.timeline')
        const cards = Array.from(document.querySelectorAll('.tl-card[data-node-id]'))
        const byTitle = (t: string): HTMLElement | undefined =>
          cards.find((c) => c.textContent?.includes(t)) as HTMLElement | undefined
        const rootCard = byTitle('脉络根文献')
        const aCard = byTitle('脉络甲文献')
        if (tl === null || rootCard === undefined || aCard === undefined) return true
        const cr = tl.getBoundingClientRect()
        const zone = cr.height * 0.2 // [B5] autoscroll 带=容器高 20%（原 +50=画布内旧工具条让位，随工具栏迁出删除）
        const midOf = (el: HTMLElement): number => {
          const r = el.getBoundingClientRect()
          return r.y + r.height / 2
        }
        const midA = midOf(aCard)
        const midRoot = midOf(rootCard)
        // 单趟可行区间取中：需 topLim ≤ midRoot−Δ 且 midA−Δ ≤ botLim →
        // Δ ∈ [midA−botLim, midRoot−topLim]，取中点=两侧同余量（治求和抵消振荡）
        const lo = midA - (cr.bottom - zone)
        const hi = midRoot - (cr.top + zone)
        if (lo <= 0 && hi >= 0) return true
        if (lo > hi) return true // 窗容不下锚距——交给断言带数字报出
        tl.scrollTop += (lo + hi) / 2
        return false
      })
      if (settled) break
      await win.waitForTimeout(300)
      const a = await rectOf()
      await win.waitForTimeout(150)
      if (a !== (await rectOf())) await win.waitForTimeout(300)
    }
    // 硬前置断言：两锚出带+down 点不被工具栏壳层遮盖（[B5] 工具栏在画布外——壳层为页面级外壳）
    const band = await win.evaluate((): {
      ok: boolean
      midA: number
      midRoot: number
      bandTop: number
      bandBottom: number
      rootCovered: boolean
    } => {
      const tl = document.querySelector('.timeline')
      const cards = Array.from(document.querySelectorAll('.tl-card[data-node-id]'))
      const rootCard = cards.find((c) => c.textContent?.includes('脉络根文献'))
      const aCard = cards.find((c) => c.textContent?.includes('脉络甲文献'))
      const midOf = (el: Element | undefined): number => {
        const r = el?.getBoundingClientRect()
        return r === undefined ? Number.NaN : r.y + r.height / 2
      }
      const cr = tl?.getBoundingClientRect()
      const zone = (cr?.height ?? 0) * 0.2 // [B5] 同上——旧工具条让位 +50 删除
      const rootRect = rootCard?.getBoundingClientRect()
      const probePt =
        rootRect === undefined ? null : { x: rootRect.right - 2, y: rootRect.y + rootRect.height / 2 }
      const covered =
        probePt === null ||
        (document.elementFromPoint(probePt.x, probePt.y)?.closest('.lg-toolbar-shell') ?? null) !== null
      return {
        ok:
          cr !== undefined &&
          midOf(aCard) <= cr.bottom - zone &&
          midOf(rootCard) >= cr.top + zone &&
          !covered,
        midA: midOf(aCard),
        midRoot: midOf(rootCard),
        bandTop: (cr?.top ?? 0) + zone,
        bandBottom: (cr?.bottom ?? 0) - zone,
        rootCovered: covered
      }
    })
    if (!band.ok) {
      throw new Error(
        `T1M 定位未达：midA=${band.midA} 需 ≤ bandBottom=${band.bandBottom}；midRoot=${band.midRoot} 需 ≥ bandTop=${band.bandTop}；rootCovered=${band.rootCovered}（工具栏壳层遮盖——本视口下窗容不下锚距，需查注入）`
      )
    }
    const rb = await root.boundingBox()
    const ab = await cardA.boundingBox()
    if (rb === null || ab === null) throw new Error('T1M 双卡不可见')
    await win.mouse.move(rb.x + rb.width - 2, rb.y + rb.height / 2)
    await win.mouse.down()
    // [F-LANEGRID-01 B4·CI 输入竞态防御] CDP 合成事件 down→move 连发在慢机
    // 上 move 可先于 renderer armed 会话 mount 处理到达→预览端点丢失→mouseup
    // 退化为自环拒绝（无 toast 无边——CI 44685089959 诊断现场：toasts 空+
    // blocked 空+卡位正常）；down 后留一拍处理窗再 move
    await win.waitForTimeout(300)
    await win.mouse.move(ab.x + ab.width - 2, ab.y + ab.height / 2, { steps: 8 })
    // [F-LANEGRID-01 B4·CI 滚动锚定防御] 拖拽窗口期 .timeline 可被滚动锚定
    // 调整（CI 44687923917 诊断实证 scrollTop 0→55+视口 720 内容溢出——
    // drawing 会话保持+零预览+零 toast=mouseup 落点随滚动偏移未命中目标锚；
    // 本地 800 视口无溢出故恒绿）：mouseup 前重取目标 bbox 重新对准（自愈
    // 式——无论滚动位移多少，最后落点恒对目标锚）
    const ab2 = await cardA.boundingBox()
    if (ab2 === null) throw new Error('T1M 目标卡拖拽后不可见')
    await win.mouse.move(ab2.x + ab2.width - 2, ab2.y + ab2.height / 2, { steps: 2 })
    await win.mouse.up()
    // [F-LANEGRID-01 B4·诊断分流] 10s 轮询窗口（toast「已画线」乐观先行，
    // path 渲染滞后一拍——本地实证）后仍 ≠1 才带出 blocked/toast/卡位现场
    // （判定不变：仍须恰 1 path——诊断仅增强可观测性）
    let t1Ok = true
    try {
      await expect
        .poll(async () => await win.locator('svg.tl-edges path.tl-edge').count(), { timeout: 10_000 })
        .toBe(1)
    } catch {
      t1Ok = false
    }
    if (!t1Ok) {
      const diag = await win.evaluate(() => ({
        blocked: Array.from(document.querySelectorAll('svg.tl-edges g.tl-edge-blocked')).map((g) => (g as SVGElement).dataset.anchors ?? ''),
        toasts: Array.from(document.querySelectorAll('.toast, [role="status"]')).map((t) => t.textContent),
        drawingCls: document.querySelector('.tl-content')?.className ?? '',
        hintCount: document.querySelectorAll('[data-testid="draw-anchor-hint"]').length,
        previewCount: document.querySelectorAll('.draw-preview').length,
        vp: { ih: window.innerHeight, dpr: window.devicePixelRatio, st: document.querySelector('.timeline')?.scrollTop ?? -1 },
        cards: Array.from(document.querySelectorAll('.tl-card[data-node-id]')).map((c) => {
          const r = c.getBoundingClientRect()
          return [r.x, r.y].map((v) => Math.round(v))
        })
      }))
      throw new Error(`T1M 落边失败诊断：${JSON.stringify(diag)}`)
    }
    // ①滚动容器锚：注入临时高度制造可滚面（evaluate 探针——T1 先例）
    await win.evaluate(() => {
      const style = document.createElement('style')
      style.id = 'e2e-t1m-scroll-domain'
      style.textContent = '.tl-content { min-height: 2000px !important }'
      document.head.append(style)
    })
    const edgePath = win.locator('svg.tl-edges path.tl-edge').first()
    const yDiffOf = async (): Promise<number> => {
      const pb = await edgePath.boundingBox()
      const cb = await root.boundingBox()
      return pb!.y - cb!.y
    }
    const yDiffBefore = await yDiffOf()
    const timeline = win.locator('.timeline')
    const scrolledTop = await timeline.evaluate((el) => {
      el.scrollTop = el.scrollHeight
      return el.scrollTop
    })
    expect(scrolledTop).toBeGreaterThan(0)
    const firstYearBox = await win.locator('.tl-year').first().boundingBox()
    const timelineBox = await timeline.boundingBox()
    expect(firstYearBox!.y).toBeLessThan(timelineBox!.y) // 首年份头滚出容器顶
    await expect(win.getByText('脉络甲文献')).toBeVisible()
    await expect(edgePath).toBeVisible() // 滚动后连线仍可断言
    expect(await yDiffOf()).toBeCloseTo(yDiffBefore, 1) // y 差恒定（内嵌零跟随）
    // ②保存+reload 冷读三锚（骑缝号=本段回收面）
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0, { timeout: 10_000 })
    await reloadToLineage(win)
    expect(await win.locator('.tl-year-num').allTextContents()).toEqual(['2020', '2022', '2023'])
    expect(await win.locator('.c-no').allTextContents()).toEqual(['·001', '·002', '·003'])
    // [S9] T1 月标签三项精确数组恢复（未定月 · 1 篇×3）
    expect(await win.locator('.month-tag').allTextContents()).toEqual([
      '未定月 · 1 篇',
      '未定月 · 1 篇',
      '未定月 · 1 篇'
    ])
    await app.close()
  })

  /**
   * [回炉 R14-③] T12c 精简版（色板链恢复——保留+增强无豁免口径）：展开钮
   * toggle 开板（aria）→点色行（per-kind 写+收板）→图标描边=新色。
   */
  test('F-VISFB-66 T12c 精简版：展开钮开板→点色行 per-kind 写+收板+图标描边新色（R14-③）', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-t12cp-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, chainSeed())
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(nodeG(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    // 展开钮 toggle：开板（aria-expanded=true）
    const expand = win.getByTestId('lineage-tool-solid-expand')
    await expand.click()
    await expect(expand).toHaveAttribute('aria-expanded', 'true')
    // 点色行：写 currentLineColor.solid+收板（aria-expanded=false）——第 3 色
    // =绿 #0f8a6d（色板行 data-color 单源）
    await win
      .getByTestId('lineage-linetype-list')
      .locator('[data-testid="lineage-linetype-row"][data-color="#0f8a6d"] .linetype-sample')
      .click()
    await expect(expand).not.toHaveAttribute('aria-expanded', 'true')
    // 图标描边=新色（图标 line stroke 直证——per-kind 写生效）
    const stroke = await win
      .getByTestId('lineage-tool-solid')
      .locator('svg line')
      .first()
      .getAttribute('stroke')
    expect(stroke).toBe('#0f8a6d')
    await app.close()
  })

  /**
   * [B4 L1 / 设计稿 §12.3] 保存→undo→redo 代表链：删节点→显式保存（finalize：
   * 保存钮回禁用、undo 栈保留）→undo 断言原卡片标题+原节点 id+相关边真实恢复
   * （history-unit 原 id 恢复——相关边=锚记串两端卡 id 恒等；锚槽 b1/b2 是按边序
   * 派生分配的路由细节，恢复边排在同卡另一边之后时槽位互换，不入断言）
   * →redo→undo→显式保存→reload 真库回读（原卡与相关边在）。断言一律真实渲染
   * 文本+DOM 属性，不看几何。
   */
  test('B4-L1 删节点显式保存后 undo：原卡片标题+原 id+相关边真实恢复→redo→undo→reload 真库回读', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-b4l1-undo-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, chainSeed())
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const cardA = nodeG(win, '脉络甲文献')
    await expect(cardA).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-select').click()
    const saveBtn = win.getByTestId('lineage-save-btn')
    // 基线：原节点 id+相关边（根→甲）锚记串；undo 后须逐字符恒等（原 id 恢复）
    const nodeAId = await cardA.getAttribute('data-node-id')
    const rootId = await nodeG(win, '脉络根文献').getAttribute('data-node-id')
    expect(nodeAId && rootId, '基线节点 id 非空').toBeTruthy()
    const edgeA = win.locator(`svg.tl-edges path.tl-edge[data-anchors*="${nodeAId}"]`)
    await expect(edgeA).toHaveCount(1, { timeout: 10_000 })
    /** 锚记串两端卡 id 集（形如 `<cardId>:<side><slot>,…`——卡 id=数据面，槽位=路由派生） */
    const endpointIds = async (): Promise<string[]> => {
      const marks = await edgeA.getAttribute('data-anchors')
      return (marks ?? '').split(',').map((m) => m.split(':')[0] ?? '').sort()
    }
    expect(await endpointIds(), '基线相关边=根→甲').toEqual([rootId, nodeAId].sort())
    const allEdges = win.locator('svg.tl-edges path.tl-edge')
    await expect(allEdges).toHaveCount(2)
    // ① 删节点（节点菜单）——乐观级联：卡与相关边消失
    await cardA.click({ button: 'right' })
    await expect(win.getByTestId('lineage-node-menu')).toBeVisible()
    await win.getByTestId('lineage-node-menu').getByRole('menuitem', { name: '删除节点' }).click()
    await expect(nodeG(win, '脉络甲文献')).toHaveCount(0, { timeout: 5_000 })
    await expect(allEdges).toHaveCount(1, { timeout: 5_000 })
    await expect(saveBtn).toBeEnabled()
    // ② 显式保存（finalize）：落库+定稿——保存钮禁用；undo 栈保留（undo 可点）
    await saveBtn.click()
    await expect(saveBtn).toBeDisabled({ timeout: 10_000 })
    await expect(win.getByTestId('lineage-undo')).toBeEnabled({ timeout: 5_000 })
    await expect(win.getByTestId('lineage-redo')).toBeDisabled() // 定稿清 redo
    // ③ undo：原卡片标题+原节点 id+相关边（锚记串恒等）真实恢复；U 置真→保存可点
    await win.getByTestId('lineage-undo').click()
    await expect(nodeG(win, '脉络甲文献')).toBeVisible({ timeout: 10_000 })
    expect(await nodeG(win, '脉络甲文献').getAttribute('data-node-id'), '撤销恢复原节点 id').toBe(nodeAId)
    await expect(edgeA).toHaveCount(1, { timeout: 10_000 })
    expect(await endpointIds(), '相关边真实恢复：两端卡 id=根+原节点 id').toEqual([rootId, nodeAId].sort())
    await expect(allEdges).toHaveCount(2)
    await expect(saveBtn).toBeEnabled()
    await expect(win.getByTestId('lineage-redo')).toBeEnabled()
    // ④ redo：再删除（卡与相关边消失）
    await win.getByTestId('lineage-redo').click()
    await expect(nodeG(win, '脉络甲文献')).toHaveCount(0, { timeout: 10_000 })
    await expect(allEdges).toHaveCount(1, { timeout: 10_000 })
    // ⑤ undo 后显式保存→reload 真库回读（history-unit 原 id 恢复已落库）
    await win.getByTestId('lineage-undo').click()
    await expect(nodeG(win, '脉络甲文献')).toBeVisible({ timeout: 10_000 })
    await expect(allEdges).toHaveCount(2, { timeout: 10_000 })
    await expect(saveBtn).toBeEnabled()
    await saveBtn.click()
    await expect(saveBtn).toBeDisabled({ timeout: 10_000 })
    await reloadToLineage(win)
    await expect(nodeG(win, '脉络甲文献')).toBeVisible({ timeout: 10_000 })
    expect(await nodeG(win, '脉络甲文献').getAttribute('data-node-id'), 'reload 后仍为原节点 id').toBe(nodeAId)
    await expect(edgeA).toHaveCount(1, { timeout: 10_000 })
    expect(await endpointIds(), '真库回读：相关边两端=根+原节点 id').toEqual([rootId, nodeAId].sort())
    await expect(win.locator('svg.tl-edges path.tl-edge')).toHaveCount(2)
    await app.close()
  })

  /**
   * [B4 L1 / 设计稿 §10.3 主控终裁 5] 三模式快捷键：Ctrl+Z/Y 在 edit/browse/focus
   * 都生效（真实卡片文本翻转）；Ctrl+S=显式保存定稿（保存钮回禁用）。A/B 切图
   * 返回部分属 L2（本 spec 不做）。
   */
  test('B4-L1 三模式快捷键：browse/focus 下 Ctrl+Z/Ctrl+Y 生效（真实卡片文本）+Ctrl+S 定稿', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-b4l1-keys-'))
    await firstHop(userData)
    await seedLineagePapers(userData)
    await seedLineageGraph(userData, chainSeed())
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const cardA = nodeG(win, '脉络甲文献')
    await expect(cardA).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-select').click()
    const saveBtn = win.getByTestId('lineage-save-btn')
    await cardA.click({ button: 'right' })
    await expect(win.getByTestId('lineage-node-menu')).toBeVisible()
    await win.getByTestId('lineage-node-menu').getByRole('menuitem', { name: '删除节点' }).click()
    await expect(nodeG(win, '脉络甲文献')).toHaveCount(0, { timeout: 5_000 })
    // browse 模式 Ctrl+Z=undo（原「非 edit 模式不接」退役）
    await win.getByTestId('lineage-mode-browse').click()
    await win.keyboard.press('Control+z')
    await expect(nodeG(win, '脉络甲文献')).toBeVisible({ timeout: 5_000 })
    await win.getByTestId('lineage-mode-focus').click()
    // focus 模式 Ctrl+Y=redo（卡再消失）+Ctrl+Z=undo（卡回来）
    await win.keyboard.press('Control+y')
    await expect(nodeG(win, '脉络甲文献')).toHaveCount(0, { timeout: 5_000 })
    await win.keyboard.press('Control+Shift+Z') // redo 栈已空=no-op（真无效输入）
    await expect(nodeG(win, '脉络甲文献')).toHaveCount(0)
    await win.keyboard.press('Control+z')
    await expect(nodeG(win, '脉络甲文献')).toBeVisible({ timeout: 5_000 })
    await win.keyboard.press('Control+y') // 卡再消失：undo=[删节点]、redo 空
    await expect(nodeG(win, '脉络甲文献')).toHaveCount(0, { timeout: 5_000 })
    // Ctrl+S（focus 模式）=显式保存定稿：回 edit 看保存钮禁用（已保存）、
    // undo 栈跨显式保存存活（undo 可点）、redo 清（灰）
    await win.keyboard.press('Control+s')
    await win.getByTestId('lineage-mode-edit').click()
    await expect(saveBtn).toBeDisabled({ timeout: 10_000 })
    await expect(win.getByTestId('lineage-undo')).toBeEnabled()
    await expect(win.getByTestId('lineage-redo')).toBeDisabled()
    await app.close()
  })

  /**
   * [B4 L2 / 设计稿 §12.3、§2.5 #32/#33、§2.3 focusSet] A 编辑→切 B→编辑→返回 A，分别 undo：
   * 卡片文本与 focusSet 正确。每 folder 一个会话——A（主图）与 B（文件夹图）各有独立的撤销栈
   * 与 focusSet：切图不清不串；返回有内存的图直接投影（零 graph IPC——不重取、不覆盖未落定值）。
   * 断言一律真实卡片文本与聚焦类名，不看几何。
   */
  test('B4-L2 A/B 切图：A 编辑→切 B→编辑→返回 A 分别 undo——撤销栈与 focusSet 各归各图（真实卡片文本）', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-lg05-b4l2-ab-'))
    await firstHop(userData)
    const L2 = {
      root: { id: 'e2e-l2-root', title: 'L2主图根文献', year: 2020 },
      jia: { id: 'e2e-l2-jia', title: 'L2主图甲文献', year: 2020 },
      yi: { id: 'e2e-l2-yi', title: 'L2图乙乙文献', year: 2021 },
      bing: { id: 'e2e-l2-bing', title: 'L2图乙丙文献', year: 2021 }
    } as const
    for (const p of Object.values(L2)) {
      const ghostSha = createHash('sha256').update(`lg-ghost-${p.id}`).digest('hex')
      const ghostRef = `${ghostSha.slice(0, 2)}/${ghostSha.slice(2, 4)}/${ghostSha}.pdf`
      await seedPaperRow(userData, ghostRef, ghostSha, p.title, p.id, { year: p.year })
    }
    await seedLineageGraph(userData, {
      folders: [{ id: 'f-l2-b', name: '图乙' }],
      nodes: [
        { paperId: L2.root.id, title: L2.root.title, year: L2.root.year },
        { paperId: L2.jia.id, title: L2.jia.title, year: L2.jia.year },
        { paperId: L2.yi.id, title: L2.yi.title, year: L2.yi.year, folderId: 'f-l2-b' },
        { paperId: L2.bing.id, title: L2.bing.title, year: L2.bing.year, folderId: 'f-l2-b' }
      ],
      edges: []
    })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const root = nodeG(win, L2.root.title)
    const jia = nodeG(win, L2.jia.title)
    const yi = nodeG(win, L2.yi.title)
    const bing = nodeG(win, L2.bing.title)
    const focusCount = win.getByTestId('lineage-focus-count')
    const undoBtn = win.getByTestId('lineage-undo')
    const redoBtn = win.getByTestId('lineage-redo')
    /** 节点菜单删除（卡消失） */
    const deleteCard = async (card: Locator): Promise<void> => {
      await card.click({ button: 'right' })
      await expect(win.getByTestId('lineage-node-menu')).toBeVisible()
      await win.getByTestId('lineage-node-menu').getByRole('menuitem', { name: '删除节点' }).click()
      await expect(card).toHaveCount(0, { timeout: 5_000 })
    }
    /** 进编辑模式（工具组与撤销钮驻编辑模式——进页/切图后模式态可能已复位） */
    const toEdit = async (): Promise<void> => {
      if ((await win.getByTestId('lineage-undo').count()) === 0) await win.getByTestId('lineage-mode-edit').click()
      await expect(undoBtn).toBeVisible()
    }
    /** 聚焦模式内：点卡=聚焦标记（toggle） */
    const focusCard = async (card: Locator): Promise<void> => {
      await card.click()
      await expect(card).toHaveClass(/focused/)
    }
    await expect(root).toBeVisible({ timeout: 10_000 })
    await expect(jia).toBeVisible()
    // A（主图）编辑：删甲——A 的撤销栈一项
    await toEdit()
    await deleteCard(jia)
    await expect(undoBtn).toBeEnabled()
    // 切 B（编辑）：B 图里没有 A 的卡；B 编辑：删丙——B 的撤销栈一项
    await switchLineageGraph(win, 'f-l2-b', '图乙')
    await expect(yi).toBeVisible({ timeout: 10_000 })
    await expect(bing).toBeVisible()
    await expect(jia).toHaveCount(0)
    await toEdit()
    await deleteCard(bing)
    await expect(undoBtn).toBeEnabled()
    // B 设聚焦（乙）。focusSet 按图挂起（§2.3）：以下切图全程保持在聚焦模式内——切图显示目标图
    // 自身的聚焦集，不清其他图
    await win.getByTestId('lineage-mode-focus').click()
    await expect(focusCount).toHaveCount(0)
    await focusCard(yi)
    await expect(focusCount).toHaveText('聚焦 1')
    // 聚焦中切回 A：A 的编辑驻留（甲仍被删——直接投影，不重取）；A 的聚焦集为空（不带 B 的）
    await switchLineageGraph(win, '__main__', '主图')
    await expect(root).toBeVisible({ timeout: 10_000 })
    await expect(jia).toHaveCount(0)
    await expect(yi).toHaveCount(0)
    await expect(win.locator('.tl-card.focused')).toHaveCount(0)
    await expect(focusCount).toHaveCount(0)
    await focusCard(root)
    await expect(focusCount).toHaveText('聚焦 1')
    // 聚焦中切到 B：B 自身的聚焦集恢复（乙）；A 的卡不在 B
    await switchLineageGraph(win, 'f-l2-b', '图乙')
    await expect(yi).toHaveClass(/focused/)
    await expect(focusCount).toHaveText('聚焦 1')
    await expect(root).toHaveCount(0)
    // 聚焦中回 A：根聚焦恢复；甲仍被删
    await switchLineageGraph(win, '__main__', '主图')
    await expect(root).toHaveClass(/focused/)
    await expect(focusCount).toHaveText('聚焦 1')
    await expect(jia).toHaveCount(0)
    // A 撤销（退出聚焦清的是 A 自己的聚焦集——P-3）：甲恢复（真实卡片文本）——只动 A 的栈
    await toEdit()
    await expect(undoBtn).toBeEnabled()
    await undoBtn.click()
    await expect(jia).toBeVisible({ timeout: 10_000 })
    await expect(jia).toContainText(L2.jia.title)
    await expect(redoBtn).toBeEnabled()
    // B：丙仍被删（A 的撤销不动 B）；B 的聚焦集未被 A 退出聚焦清掉——乙仍聚焦
    await switchLineageGraph(win, 'f-l2-b', '图乙')
    await expect(yi).toBeVisible({ timeout: 10_000 })
    await expect(bing).toHaveCount(0)
    await win.getByTestId('lineage-mode-focus').click()
    await expect(yi).toHaveClass(/focused/)
    await expect(focusCount).toHaveText('聚焦 1')
    await expect(win.locator('.tl-card.focused')).toHaveCount(1)
    // B 撤销：丙恢复——只动 B 的栈
    await toEdit()
    await expect(undoBtn).toBeEnabled()
    await undoBtn.click()
    await expect(bing).toBeVisible({ timeout: 10_000 })
    await expect(bing).toContainText(L2.bing.title)
    // 回 A：甲在、A 的重做栈仍可点（未被 B 的撤销消费）→重做→甲再消失
    await switchLineageGraph(win, '__main__', '主图')
    await expect(jia).toBeVisible({ timeout: 10_000 })
    await expect(jia).toContainText(L2.jia.title)
    await toEdit()
    await expect(redoBtn).toBeEnabled()
    await redoBtn.click()
    await expect(jia).toHaveCount(0, { timeout: 10_000 })
    // B：丙仍在（A 的重做不动 B）
    await switchLineageGraph(win, 'f-l2-b', '图乙')
    await expect(bing).toBeVisible({ timeout: 10_000 })
    await expect(bing).toContainText(L2.bing.title)
    await app.close()
  })
})

// ══ [B5 设计稿 §12 B5-E01~E05/E07/E09/E10/E12/E14——wave C 2026-11-25 新增] ══
// 工具栏稳定外壳／模式与聚焦生命周期／写失败告警分流 e2e 验收（E06/E08 宿主=lineage-conflict.spec，
// E11=lineage-sidebar.spec，E13 归 D 波）。断言面=真实渲染文本+真实状态（类名/computed/DB 回读）；
// CI 窄视口规则：点击工具栏控件前 scrollIntoViewIfNeeded（1024×768 下工具栏自身横滚）。
// main 侧桩一律走既有 handler 表（ipcMain 单例的 handler Map）：取原 handler 后包裹——
// 「失败 N 次/挂起→再委托真实 handler」，不用 page 级 mock 冒充落库。always-active（K3）。

/** B5 新例视口（§12：1024×768=CI runner 档；1280×800=本地默认档） */
const B5_NARROW = { width: 1024, height: 768 }
const B5_WIDE = { width: 1280, height: 800 }

/** 既有 IPC 桩的 main 侧句柄（Electron 内部 handler 表＋桩状态；桩状态挂 ipcMain 单例） */
interface IpcMainStub {
  _invokeHandlers: Map<string, (...args: unknown[]) => Promise<unknown>>
  removeHandler(channel: string): void
  handle(channel: string, handler: (...args: unknown[]) => Promise<unknown>): void
  /** E01：lineage/graph 调用计数 */
  b5GraphCalls?: number
  /** E07：悬浮笔记写通道失败开关（true=拒绝；false=委托原 handler） */
  b5FailNote?: boolean
  /** E12：首载 graph 阶段机放行（'fail'=以「db locked」拒绝挂起请求；'real'=委托原 handler） */
  b5Stage?(stage: 'fail' | 'real'): void
}

/** B5 新例种子：主图三篇（根/甲/乙——chainSeed 形态；甲=真实 PDF） */
async function b5Seed(userData: string): Promise<void> {
  await firstHop(userData)
  await seedLineagePapers(userData)
  await seedLineageGraph(userData, chainSeed())
}

/** 进脉络页（先钉视口）并等主图 ready（readyTitle=该图一张真实卡标题在场——非 loading 占位）。
 *  轨钮名一律 exact（侧板「去文献库」钮使非精确名歧义） */
async function b5Open(win: Page, vp: { width: number; height: number }, readyTitle: string): Promise<void> {
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await win.setViewportSize(vp)
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(nodeG(win, readyTitle)).toBeVisible({ timeout: 10_000 })
}

/** 卡片基态读数：真实标题＋computed opacity＋dim/focused 类计数 */
const cardState = (win: Page): Promise<{ titles: string[]; ops: string[]; dimNodes: number; focused: number }> =>
  win.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.tl-card'))
    return {
      titles: cards.map((c) => c.querySelector('.c-title')?.textContent ?? ''),
      ops: cards.map((c) => getComputedStyle(c).opacity),
      dimNodes: document.querySelectorAll('.tl-card.dim, .tl-edge.dim, .dimmed-focus').length,
      focused: document.querySelectorAll('.tl-card.focused').length
    }
  })

/** 渲染落定屏障（两帧＋宏任务：负向断言前让挂载 effect 已发出的 IPC 出门——非固定 sleep） */
const settleFrames = (win: Page): Promise<void> =>
  win.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => resolve(), 0)))
      })
  )

/** 关掉在场的通知卡（toast 卡自身 role=alert 且遮画布——lineage-conflict.spec 同型） */
async function b5DismissToasts(win: Page): Promise<void> {
  const closeBtn = win.getByRole('button', { name: '关闭通知' })
  for (let i = 0; i < 4 && (await closeBtn.count()) > 0; i++) await closeBtn.first().click()
  await expect(closeBtn).toHaveCount(0)
}

/** 右键空白新建悬浮笔记并 blur 收口（入队 upsert；lineage-conflict.spec createNote 同型） */
async function b5CreateNote(win: Page, text: string): Promise<void> {
  const content = win.locator('.tl-content')
  const cb = await content.boundingBox()
  if (cb === null) throw new Error('内容层不可见')
  await content.click({ button: 'right', position: { x: cb.width - 60, y: cb.height - 60 } })
  await win.getByTestId('note-anchor-menu').getByRole('menuitem', { name: '新建悬浮笔记' }).click()
  await win.locator('.tl-note-input').fill(text)
  await content.click({ position: { x: 40, y: 40 } }) // blur 收口
  await expect(win.locator('.tl-note-text').filter({ hasText: text })).toBeVisible({ timeout: 5_000 })
}

test.describe('B5 设计稿 §12——工具栏稳定外壳/模式与聚焦生命周期/告警分流 e2e', () => {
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
    const jia = nodeG(win, E4[0].title)
    const yi = nodeG(win, E4[1].title)
    const bing = nodeG(win, E4[2].title)
    const focusCount = win.getByTestId('lineage-focus-count')
    await win.getByTestId('lineage-mode-focus').click()
    await jia.click()
    await expect(focusCount).toHaveText('聚焦 1')
    // A→B：B 的集合为空（新图不继承 A 的成员）；模式保持 focus
    await switchLineageGraph(win, 'f-e4-b', 'E4图乙')
    await expect(bing).toBeVisible({ timeout: 10_000 })
    await expect(jia).toHaveCount(0)
    await expect(focusCount).toHaveCount(0)
    await bing.click()
    await expect(focusCount).toHaveText('聚焦 1')
    // B→A：A 的集合恢复（甲聚焦）；B 的卡不在 A
    await switchLineageGraph(win, '__main__', '主图')
    await expect(jia).toBeVisible({ timeout: 10_000 })
    await expect(jia).toHaveClass(/focused/)
    await expect(jia).toContainText(E4[0].title)
    await expect(focusCount).toHaveText('聚焦 1')
    await expect(yi).toHaveCount(0)
    await expect(bing).toHaveCount(0)
    // A→B：B 的集合恢复（丙聚焦；乙未聚焦）
    await switchLineageGraph(win, 'f-e4-b', 'E4图乙')
    await expect(bing).toHaveClass(/focused/)
    await expect(bing).toContainText(E4[2].title)
    await expect(yi).not.toHaveClass(/focused/)
    await expect(focusCount).toHaveText('聚焦 1')
    await expect(win.getByTestId('lineage-mode-focus')).toHaveAttribute('aria-pressed', 'true')
    await app.close()
  })

  test('B5-E05 删除甲→undo 恢复→focus 甲→redo 删除：真实卡消失、集合收敛（无「聚焦 1」）、其余卡全亮，DB 与 UI 一致', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e05-'))
    await b5Seed(userData)
    const app = await launch(userData)
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, '脉络根文献')
    const jia = nodeG(win, '脉络甲文献')
    const focusCount = win.getByTestId('lineage-focus-count')
    await win.getByTestId('lineage-mode-edit').click()
    await jia.click({ button: 'right' })
    await win.getByTestId('lineage-node-menu').getByRole('menuitem', { name: '删除节点' }).click()
    await expect(jia).toHaveCount(0)
    const saveBtn = win.getByTestId('lineage-save-btn')
    await expect(saveBtn).toBeEnabled({ timeout: 10_000 })
    await saveBtn.click()
    await expect(saveBtn).toBeDisabled({ timeout: 10_000 })
    expect(await liveDbScript(userData, 'all', 'SELECT n.id FROM lineage_nodes n JOIN papers p ON p.id = n.paper_id WHERE p.id = ?', ['e2e-lg-a'])).toEqual([]) // 删除已落库
    // undo 恢复甲（真实标题）
    await win.getByTestId('lineage-undo').click()
    await expect(jia).toBeVisible({ timeout: 10_000 })
    await expect(jia).toContainText('脉络甲文献')
    // 聚焦甲（删除时成员已同帧出集——undo 恢复的卡不自动回到集合）
    await win.getByTestId('lineage-mode-focus').click()
    await expect(jia).not.toHaveClass(/focused/)
    await jia.click()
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
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-save-btn')).toBeDisabled({ timeout: 10_000 })
    expect(await liveDbScript(userData, 'all', 'SELECT n.id FROM lineage_nodes n JOIN papers p ON p.id = n.paper_id WHERE p.id = ?', ['e2e-lg-a'])).toEqual([]) // DB 与 UI 一致
    await app.close()
  })

  test('B5-E07 普通写失败：「保存失败」+保存重试在场（主保存钮名称恒为显式保存）；重试成功清告警且笔记真实落库', async ({}, testInfo) => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e07-'))
    await b5Seed(userData)
    const app = await launch(userData)
    // 既有 IPC 桩：悬浮笔记写通道失败（b5FailNote=true）→关桩后委托真实 handler
    await app.evaluate(({ ipcMain }) => {
      const im = ipcMain as unknown as IpcMainStub
      const real = im._invokeHandlers.get('lineage/upsert-floating-note')
      if (real === undefined) throw new Error('lineage/upsert-floating-note handler 缺席')
      im.b5FailNote = true
      im.removeHandler('lineage/upsert-floating-note')
      im.handle('lineage/upsert-floating-note', (...args) =>
        im.b5FailNote === true ? Promise.reject(new Error('模拟写库失败（e2e 桩）')) : Promise.resolve(real(...args))
      )
    })
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, '脉络根文献')
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-select').click()
    const NOTE = 'B5保存失败探针笔记'
    await b5CreateNote(win, NOTE)
    const errorRow = win.getByTestId('lineage-save-error')
    await expect(errorRow).toBeVisible({ timeout: 15_000 })
    await expect(errorRow).toContainText('保存失败：')
    await expect(errorRow).toContainText('模拟写库失败（e2e 桩）') // main 真实原因
    await expect(win.getByTestId('lineage-save-retry')).toBeVisible() // save 来源=保存重试在场
    await expect(win.getByTestId('lineage-stale-drop')).toHaveCount(0) // 无 history 失败=无丢弃出口
    // 主保存钮名称恒定（§6.2：failed 态不变通用重试）
    await expect(win.getByTestId('lineage-save-btn')).toHaveAttribute('title', '保存全部修改（Ctrl+S——落库并标记为已保存）')
    await b5DismissToasts(win)
    await win.screenshot({ path: testInfo.outputPath('b5-e07-save-error-1280x800.png') })
    // 关桩→点保存重试→告警消失、笔记真实落库
    await app.evaluate(({ ipcMain }) => {
      ;(ipcMain as unknown as IpcMainStub).b5FailNote = false
    })
    await win.getByTestId('lineage-save-retry').click()
    await expect(errorRow).toHaveCount(0, { timeout: 10_000 })
    await expect(win.getByTestId('lineage-save-btn')).toBeDisabled({ timeout: 10_000 }) // 定稿=已保存
    expect(await liveDbScript(userData, 'all', 'SELECT content FROM floating_notes WHERE content = ?', [NOTE])).toEqual([{ content: NOTE }])
    await expect(win.locator('.tl-note-text').filter({ hasText: NOTE })).toBeVisible()
    await app.close()
  })

  test('B5-E09 工具栏横滚（1024×768）：控件单行同心、轨道不增高；scrollWidth>clientWidth；滚到最右真实点击右详情开关；告警前后轨道高度不变', async ({}, testInfo) => {
    const userData = await mkdtemp(join(tmpdir(), 'synapse-b5-e09-'))
    await b5Seed(userData)
    const app = await launch(userData)
    const win = await app.firstWindow()
    await b5Open(win, B5_NARROW, '脉络根文献')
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
    // 写失败告警（悬浮笔记通道恒失败）：告警前后控件轨道 top/height 不变（告警=滚动容器的兄弟节点）
    await app.evaluate(({ ipcMain }) => {
      const im = ipcMain as unknown as IpcMainStub
      im.removeHandler('lineage/upsert-floating-note')
      im.handle('lineage/upsert-floating-note', () => Promise.reject(new Error('模拟写库失败（e2e 桩）')))
    })
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-select').click()
    await b5CreateNote(win, 'B5窄屏告警探针笔记')
    const errorRow = win.getByTestId('lineage-save-error')
    await expect(errorRow).toContainText('保存失败：', { timeout: 15_000 })
    await expect(errorRow).toContainText('模拟写库失败（e2e 桩）')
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
    // loading 共壳：画布占位 aria-busy=true＋sr-only 文案；同一工具栏在场；三模式钮可达；数据控件禁用
    const loadingHost = win.getByTestId('lineage-timeline') // loading 共壳的画布占位宿主
    await expect(loadingHost).toHaveAttribute('aria-busy', 'true', { timeout: 10_000 })
    await expect(loadingHost).toHaveText('正在加载脉络图')
    await expect(win.locator('.tl-content')).toHaveCount(0)
    await expect(win.getByTestId('lineage-toolbar')).toBeVisible()
    for (const id of ['lineage-mode-browse', 'lineage-mode-focus', 'lineage-mode-edit']) {
      await expect(win.getByTestId(id)).toBeEnabled()
      await expect(win.getByTestId(id)).toBeInViewport()
    }
    for (const id of [
      'lineage-save-btn',
      'lineage-undo',
      'lineage-redo',
      'lineage-tool-select',
      'lineage-tool-solid',
      'lineage-zoom-out',
      'zoom-badge',
      'lineage-zoom-in',
      'lineage-focus-clear'
    ]) {
      await expect(win.getByTestId(id), `${id}：loading 态禁用`).toBeDisabled()
    }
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
      await win.getByTestId('lineage-mode-focus').click()
      await nodeG(win, '脉络甲文献').click()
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
      // 空聚焦（清空后停留 focus——视觉与非空集下的未聚焦卡同为基态）
      const clearBtn = win.getByTestId('lineage-focus-clear')
      await clearBtn.scrollIntoViewIfNeeded()
      await clearBtn.click()
      await expect(win.getByTestId('lineage-focus-count')).toHaveCount(0)
      await win.mouse.move(1, 1)
      const empty = await cardState(win)
      expect(empty.titles).toEqual(TITLES)
      expect(empty.ops).toEqual(['1', '1', '1'])
      expect(empty.dimNodes).toBe(0)
      expect(empty.focused).toBe(0)
      await expect(win.getByTestId('lineage-mode-focus')).toHaveAttribute('aria-pressed', 'true')
      await win.screenshot({ path: testInfo.outputPath(`b5-focus-empty-${vp.tag}.png`) })
      await app.close()
    })
  }
})
