/**
 * [W11-T] W5 定稿竞态旅程（真窗宿主；旅程体=本件不注册 test，沿
 * w11-x-two-domain-journeys 兄弟件先例，由登记 spec
 * tests/e2e/w5-topic-finalize-isolation.spec.ts 发起——guardHistoryCase 在任何
 * 启动前、@history-isolation 相）。真实 IO 测试世界：
 *
 * - 旅程一（R15）：甲已提交、扣回执时在乙实写。图页定稿等待甲时不再接受切篇或新编辑；
 *   核实甲乙真实行、忙态零封口、原请求交付后只定稿一次。修订前进不清史由
 *   topic-finalize-races.test.tsx 的受控交错另验，不给忙时编辑开旁路。
 * - 旅程二（回炉 B2/B3：I 拒一次·目标行键＋另一图真提交=partial 对照）：触发器
 *   **限定甲篇目标批注行键**中止真实写事务（真实失败终态回执；主控裁决口径：
 *   首笔失败终态断言「恰一笔首发匹配/一个原号终态/同号传输重试为零」后暂不
 *   解除，定稿 failed 断言后解除，窗内新号重试逐笔归属断言），
 *   **第二图**（乙图）的真实悬浮笔记写由真实手势产生、回执被扣为确定性在途，
 *   settle 消费后真实提交——两支各自核提交/失败互不遮蔽（乙图 SQL 确变、甲篇
 *   失败项留稿、结果行归属甲篇失败），结果行 partial、零封口零清史。
 *   [T6.1-B 等强对照] 两支并发改由同一真实夹（乙夹）的图与篇保持——篇放乙夹
 *   保留乙图归属锚；原「悬浮笔记扣回执后旧库可开甲篇」的多夹同时编辑前提退役
 *   且不改放回执、不先定稿再切，异夹反例=在途不能开甲篇（已核夹范围隔离＋选
 *   夹被原门拒绝）＋甲夹对象全程零 UI 写的行级幸存（注入/partial 不误伤）。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { seedGraph, seedPaperPdf } from './helpers/w8-history-fixture'
import { liveDbScript } from './e2e-env'
import { switchGraphViaDirectory } from './helpers/directory-graph'
import {
  armAnnotationWriteRejection,
  annotationIdOf,
  assertRejectionsAttributed,
  disarmAnnotationWriteRejection,
  finalizeGateTrace,
  finalizeSealEvents,
  installFinalizeIoGate,
  releaseAllFinalizeGate,
  releaseFinalizeGate,
  sessionGenerationOf,
  waitAnnotationRejectionObserved,
  waitForFinalizeEvent
} from './helpers/w11-t-finalize-io'

const RACES_PAPER_A = 'w11t-races-paper-a'
const RACES_PAPER_B = 'w11t-races-paper-b'
const RACES_TITLE_A = 'W11-T 定稿甲文献'
const RACES_TITLE_B = 'W11-T 定稿乙文献'
const RACES_FOLDER = 'w11t-races-folder'
const RACES_GRAPH = 'W11-T 定稿图'
const RACES_COMMENT_A = 'W11-T 甲篇失败窗批注正文'
const RACES_COMMENT_B = 'W11-T 乙篇在途新批注正文'
const PARTIAL_PAPER = 'w11t-partial-paper'
const PARTIAL_TITLE = 'W11-T partial 文献'
const PARTIAL_FOLDER = 'w11t-partial-folder'
const PARTIAL_GRAPH_NAME = 'W11-T partial 图'
const PARTIAL_FOLDER_B = 'w11t-partial-folder-b'
const PARTIAL_GRAPH_B_NAME = 'W11-T partial 乙图'
const PARTIAL_COMMENT = 'W11-T partial 失败批注正文'
const PARTIAL_NOTE = 'W11-T partial 乙图悬浮笔记正文'
/** [T6.1-B 等强对照] 异夹反例载体：甲夹篇全程零 UI 写——在途不可开（已核夹
 *  范围隔离）＋注入/partial 结算不误伤异夹（行级幸存断言） */
const PARTIAL_PAPER_MAIN = 'w11t-partial-paper-main'
const PARTIAL_TITLE_MAIN = 'W11-T partial 异夹文献'
const GATE_FOLDER_TEXT = '请先在文献库、阅读器或脉络图定稿当前文件夹，再切换'

/** 旅程一夹具：同图两节点两篇（PDF 文本不同——papers.sha256 唯一约束）。 */
export async function seedFinalizeRacesFixture(u: string): Promise<void> {
  await seedPaperPdf(u, RACES_PAPER_A, RACES_TITLE_A, `${PDF_KNOWN_TEXT} RA`)
  await seedPaperPdf(u, RACES_PAPER_B, RACES_TITLE_B, `${PDF_KNOWN_TEXT} RB`)
  await seedGraph(u, {
    folders: [{ id: RACES_FOLDER, name: RACES_GRAPH }],
    nodes: [
      { paperId: RACES_PAPER_A, title: RACES_TITLE_A, year: 2026, folderId: RACES_FOLDER },
      { paperId: RACES_PAPER_B, title: RACES_TITLE_B, year: 2026, folderId: RACES_FOLDER }
    ]
  })
}

/** 真实画高亮（打开标题篇→已知文本→高亮钮→计数可见）。 */
async function highlight(win: Page, title: string, pdfText: string): Promise<void> {
  await win.getByText(title).first().dblclick()
  const line = win.getByText(pdfText).first()
  await expect(line).toBeVisible({ timeout: 20_000 })
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
  await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
  await expect(win.getByText(/标注 \d+ 条/)).toBeVisible({ timeout: 10_000 })
}

/** 打开既有高亮的批注编辑器、写入正文并真实 blur（失败窗由调用方武装）。 */
async function editAnnotationComment(win: Page, comment: string): Promise<void> {
  await win.getByTestId('annotation-rect').first().click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  const editor = win.getByTestId('annotation-editor')
  await expect(editor).toBeVisible()
  const ta = editor.getByRole('textbox', { name: '批注内容' })
  await ta.fill(comment)
  await ta.blur()
}

/** 切换到已开 tab（TabBar role=tab 按 title 文本）。 */
async function switchTab(win: Page, title: string): Promise<void> {
  await win.getByRole('tab').filter({ hasText: title }).click()
}

/** 按篇实读批注 comment（活库独立查态）。 */
async function commentOf(userData: string, paperId: string): Promise<string | null> {
  const rows = (await liveDbScript(
    userData, 'all',
    'SELECT comment FROM annotations WHERE paper_id = ? ORDER BY created_at',
    [paperId]
  )) as Array<{ comment: string }>
  return rows[0]?.comment ?? null
}

/** 隔离桥权威快照（代际+版本+双侧命令序列）。 */
async function snapshot(win: Page): Promise<{ generation: string; version: number; past: string[]; future: string[] }> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const generation = started.data.snapshot.generation
    const snapshot = await api.snapshot({ generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    if (snapshot.data.status !== 'active') throw new Error('课题历史会话过期')
    return {
      generation: snapshot.data.generation,
      version: snapshot.data.version,
      past: snapshot.data.past.map((unit) => unit.command),
      future: snapshot.data.future.map((unit) => unit.command)
    }
  })
}

/** 旅程一：扣甲交付→乙篇实写→定稿忙时拒切→交付后只定稿一次（§5 真窗宿主）。 */
export async function runFinalizeRacesJourney(
  app: ElectronApplication,
  win: Page,
  userData: string
): Promise<void> {
  // ── 基线：两篇各一段真实高亮（annotation-create 真实入链，不扣留） ──
  // [T6.1-B 等强对照] 普通列表无虚拟行（双篇同属 RACES_FOLDER）：入夹一次再连续
  // 开篇——唯一选夹入口进 RACES_FOLDER（空课题=零工作直入，不预定稿）
  await win.locator(`.lib-fn-row[data-folder-id="${RACES_FOLDER}"]`).click()
  await expect(win.getByText(RACES_TITLE_A)).toBeVisible({ timeout: 10_000 })
  await highlight(win, RACES_TITLE_A, `${PDF_KNOWN_TEXT} RA`)
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await highlight(win, RACES_TITLE_B, `${PDF_KNOWN_TEXT} RB`)
  try {
    // ── 扣篇 A 的真实写：武装 D 门→切 A tab→批注正文→blur→委托提交、回执被扣 ──
    await installFinalizeIoGate(app, { holdReplyOp: 'annotation-comment-save' })
    await switchTab(win, RACES_TITLE_A)
    await editAnnotationComment(win, RACES_COMMENT_A)
    const held = await waitForFinalizeEvent(app, 'hold-reply', 'annotation-comment-save')
    expect(held.paper, '扣住的写=甲篇（origin 实例在场）').toBe(RACES_PAPER_A)
    expect(held.origin, '来源实例=tab 实例').toBeTruthy()
    expect(held.status, '真实写已在 main 提交（委托后扣交付）').toBe('committed')
    // [W11-T 回炉 W2 项] 外层信封代际非空且属于目标会话
    expect(held.gen, '外层信封代际非空').toBeTruthy()
    expect(held.gen).toBe(await sessionGenerationOf(win))

    // 甲仍扣着。定稿前允许正常输入乙，并确认乙先收到真实提交结果。
    await switchTab(win, RACES_TITLE_B)
    await editAnnotationComment(win, RACES_COMMENT_B)
    const echoB = await waitForFinalizeEvent(app, 'return', 'annotation-comment-save')
    expect(echoB.paper, '乙篇写不扣留（真实落库）').toBe(RACES_PAPER_B)
    expect(echoB.status).toBe('committed')
    expect(echoB.gen, '乙篇写代际同会话').toBe(held.gen)

    // ── 图主钮忙态、封口尚未派发（主钮点击→收口在途→busy 投影） ──
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const mainButton = win.getByTestId('lineage-save-btn')
    await mainButton.click()
    await expect(mainButton, '收口在途=主钮禁用').toBeDisabled({ timeout: 10_000 })
    await expect(mainButton.locator('.spinner'), '忙态 spinner=定稿中').toBeVisible()
    expect(await finalizeSealEvents(app), '封口未派发').toHaveLength(0)

    // 图页忙时，阅读器原入口已拒绝进入，不让旧测试绕开此判定。
    const before = await snapshot(win)
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    await expect(win.getByText('定稿进行中，请稍候', { exact: true })).toBeVisible()
    await expect(mainButton).toBeDisabled()
    await expect(win.getByRole('tab').filter({ hasText: RACES_TITLE_B })).toHaveCount(0)
    await win.keyboard.press('Control+s')
    expect(await finalizeSealEvents(app)).toHaveLength(0)
    expect(await snapshot(win)).toEqual(before)
    expect(await commentOf(userData, RACES_PAPER_A)).toBe(RACES_COMMENT_A)
    expect(await commentOf(userData, RACES_PAPER_B)).toBe(RACES_COMMENT_B)
    await releaseFinalizeGate(app)
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 15_000 })
    const seals = await finalizeSealEvents(app)
    expect(seals, '恰一次封口').toHaveLength(1)
    const sealResult = (await finalizeGateTrace(app)).find((e) => e.op === 'finalize-folder' && e.where === 'result')
    expect(held.id).toBeDefined()
    expect(echoB.id).toBe(held.id! + 1)
    expect(seals[0]).toMatchObject({ id: echoB.id! + 1, op: 'finalize-folder', gen: held.gen, source: held.source })
    expect(seals[0]?.source).toMatchObject({ folderId: RACES_FOLDER, generation: held.gen })
    expect(sealResult).toMatchObject({ status: 'committed', id: seals[0]?.id, gen: held.gen, cv: before.version + 1 })
    const delivered = (await finalizeGateTrace(app)).filter(e => e.op === 'annotation-comment-save' && e.where === 'return')
    expect(delivered.map(e => [e.gen, e.id, e.paper])).toEqual([
      [held.gen, echoB.id, RACES_PAPER_B], [held.gen, held.id, RACES_PAPER_A]
    ])
    const cleared = await snapshot(win)
    expect(cleared.past, '清史=两侧清空').toHaveLength(0)
    expect(cleared.future).toHaveLength(0)
    expect(cleared.version, '清史版本=封口提交版本').toBe(sealResult?.cv)
    // U 清须在 reader 视图断言（TabBar 灰点=unfinalized 轴；图页无 TabBar=恒真面）
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    await expect(win.getByTestId('tab-dirty-dot'), 'U 清（两篇无未定稿灰点）').toHaveCount(0, { timeout: 10_000 })
    await switchTab(win, RACES_TITLE_B)
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0, { timeout: 10_000 })
    expect(await commentOf(userData, RACES_PAPER_A)).toBe(RACES_COMMENT_A)
    expect(await commentOf(userData, RACES_PAPER_B)).toBe(RACES_COMMENT_B)
  } finally {
    await releaseAllFinalizeGate(app)
  }
}

/** 旅程二夹具：[T6.1-B 等强对照] 同一真实夹（乙夹）的图与篇保持两支并发——
 *  失败 reader（乙夹篇）＋乙图实际提交（悬浮笔记）；原 `heldB.paper` 指定乙图
 *  归属的锚随篇放乙夹保留。甲夹=异夹反例载体（甲图一节点，全程零 UI 写）。 */
export async function seedFinalizePartialFixture(u: string): Promise<void> {
  await seedPaperPdf(u, PARTIAL_PAPER, PARTIAL_TITLE, `${PDF_KNOWN_TEXT} RP`)
  await seedPaperPdf(u, PARTIAL_PAPER_MAIN, PARTIAL_TITLE_MAIN, `${PDF_KNOWN_TEXT} RM`)
  await seedGraph(u, {
    folders: [
      { id: PARTIAL_FOLDER, name: PARTIAL_GRAPH_NAME },
      { id: PARTIAL_FOLDER_B, name: PARTIAL_GRAPH_B_NAME }
    ],
    nodes: [
      { paperId: PARTIAL_PAPER, title: PARTIAL_TITLE, year: 2026, folderId: PARTIAL_FOLDER_B },
      { paperId: PARTIAL_PAPER_MAIN, title: PARTIAL_TITLE_MAIN, year: 2026, folderId: PARTIAL_FOLDER }
    ]
  })
}

/**
 * 乙图真实待写（真实手势）：乙图画布右键空白→新建悬浮笔记→输入→点空白
 * 收口——floating-note-add 已提交、floating-note-edit 回执被 D 门扣住（确定性
 * 在途——不靠点击/收口竞速）。
 */
async function createSecondGraphNoteWrite(win: Page): Promise<void> {
  await expect(win.getByTestId('lineage-tool-solid')).toBeEnabled({ timeout: 10_000 })
  await win.getByTestId('lineage-tool-select').click()
  const content = win.locator('.tl-content')
  const cb = await content.boundingBox()
  if (cb === null) throw new Error('内容层不可见')
  await content.click({ button: 'right', position: { x: cb.width - 60, y: cb.height - 60 } })
  await win.getByTestId('note-anchor-menu').getByRole('menuitem', { name: '新建悬浮笔记' }).click()
  await win.locator('.tl-note-input').fill(PARTIAL_NOTE)
  // 显式 blur 收口（点空白——b5CreateNote 先例同型；聚焦输入直接点主钮会被
  // blur 重渲染吞掉 click）→乙图悬浮笔记写真实提交 main、回执交付被扣（在途）
  await content.click({ position: { x: 40, y: 40 } })
}

/** 旅程二：甲篇批注真实写一次被拒（目标行键）＋乙图真实手势在途写实际提交→
 *  partial 对照（[T6.1-B] 两支并发同落乙夹；异夹反例=在途不能开甲篇＋甲夹幸存）。 */
export async function runFinalizePartialJourney(
  app: ElectronApplication,
  win: Page,
  userData: string
): Promise<void> {
  // ── 课题尚空时切到乙图（零级豁免放行——两图对照的图面就位） ──
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await switchGraphViaDirectory(win, PARTIAL_FOLDER_B, PARTIAL_GRAPH_B_NAME)
  // D 门武装（只扣 floating-note-edit——乙图在途写确定性）＋乙图真实手势
  await installFinalizeIoGate(app, { holdReplyOp: 'floating-note-edit' })
  await createSecondGraphNoteWrite(win)
  const heldB = await waitForFinalizeEvent(app, 'hold-reply', 'floating-note-edit')
  expect(heldB.paper, '乙图在途写=第二图（folder 键）').toBe(PARTIAL_FOLDER_B)
  expect(heldB.gen, '外层信封代际非空').toBeTruthy()
  expect(heldB.gen).toBe(await sessionGenerationOf(win))
  try {
    // ── 核库（范围随已核换装=乙夹）：在途不能开甲篇——异夹篇不在已核夹列表、
    // 异夹选夹被原门拒绝（旧「全库可开甲篇」前提随多夹同时编辑退役，不改放回
    // 执、不先定稿再切；两支并发改由同一真实夹的图与篇保持）──
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    await expect(win.getByText(PARTIAL_TITLE), '乙夹篇在已核列表').toBeVisible({ timeout: 10_000 })
    await expect(win.getByText(PARTIAL_TITLE_MAIN), '在途不能开甲篇：异夹篇不入已核夹列表').toHaveCount(0)
    const mainFolderRow = win.locator(`.lib-fn-row[data-folder-id="${PARTIAL_FOLDER}"]`)
    await mainFolderRow.scrollIntoViewIfNeeded()
    await mainFolderRow.click()
    await expect(win.getByText(GATE_FOLDER_TEXT), '异夹选夹被原门拒绝（在途有工作）').toBeVisible({ timeout: 5_000 })
    await expect(win.locator(`.lib-fn-row[data-folder-id="${PARTIAL_FOLDER_B}"]`), '乙夹选中不变').toHaveAttribute('aria-current', 'true')
    await expect(win.getByText(PARTIAL_TITLE)).toBeVisible()
    // ── 甲篇真实高亮＋批注写窗：触发器限定甲篇目标行键──写尝试失败──定稿 failed 断言后解除 ──
    await highlight(win, PARTIAL_TITLE, `${PDF_KNOWN_TEXT} RP`)
    const failureTargetId = await annotationIdOf(userData, PARTIAL_PAPER)
    await armAnnotationWriteRejection(userData, { paperId: PARTIAL_PAPER, annotationId: failureTargetId })
    await editAnnotationComment(win, PARTIAL_COMMENT)
    // 失败如何到原 tab：toast=标注保存失败、tab 灰点（dirty 残留）
    await expect(win.getByText('标注保存失败')).toBeVisible({ timeout: 10_000 })
    await expect(win.getByTestId('tab-dirty-dot').first()).toBeVisible({ timeout: 10_000 })
    // [W11-T 回炉 B2] 观察第一笔真实失败终态（一笔原号终态＋无同号传输重试）——
    // 解除在失败窗断言完成后（partial 断言后）显式执行：挂载编辑器失败写有产品
    // 自动重试（空闲重挂），首笔失败即解除会让重试在定稿前写回、失败窗塌掉
    const rejection = await waitAnnotationRejectionObserved(app, { paperId: PARTIAL_PAPER, annotationId: failureTargetId })
    expect(rejection.receive.id, '同号终态=原请求号').toBe(rejection.failedResult.id)
    expect(rejection.failedResult.gen, '外层信封代际非空且属于目标会话').toBe(heldB.gen)
    // 失败写零新增/零改：批注行 comment 保持库内旧值
    expect(await commentOf(userData, PARTIAL_PAPER)).toBe('')

    // ── 回脉络（挂载按已核 C=乙图，失败窗不切图）→主钮收口 ──
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(win.getByTestId('lineage-graph-title'), '仍在乙图（失败窗不切图）').toHaveText(PARTIAL_GRAPH_B_NAME, { timeout: 10_000 })
    await win.getByTestId('lineage-save-btn').click()
    // 乙图在途笔记真实提交，同夹篇批注失败，定稿只完成一部分。
    await releaseFinalizeGate(app)
    const result = win.getByTestId('lineage-finalize-result')
    await expect(result).toContainText('当前文件夹未定稿', { timeout: 15_000 })
    await expect(result).toContainText('已写入的修改已保留', { timeout: 5_000 })
    // 结果行明确指出失败的原篇，不能用乙图成功掩盖批注失败。
    await expect(result).toContainText(PARTIAL_PAPER)
    // 乙夹两支写入分别核验：图笔记真实提交，目标篇批注失败留稿。
    expect(
      (await liveDbScript(userData, 'all', 'SELECT content FROM floating_notes WHERE folder_id = ? AND content = ?', [PARTIAL_FOLDER_B, PARTIAL_NOTE])) as unknown[]
    ).toHaveLength(1)
    expect(await commentOf(userData, PARTIAL_PAPER)).toBe('')
    // 触发器只拒绝乙夹目标行。甲夹原篇与节点仍在，失败不会切换当前图。
    expect(
      (await liveDbScript(userData, 'get', 'SELECT COUNT(*) c FROM papers WHERE folder_id = ?', [PARTIAL_FOLDER])) as { c: number }
    ).toEqual({ c: 1 })
    expect(
      (await liveDbScript(userData, 'get', 'SELECT COUNT(*) c FROM lineage_nodes WHERE folder_id = ?', [PARTIAL_FOLDER])) as { c: number }
    ).toEqual({ c: 1 })
    await expect(win.getByTestId('lineage-graph-title')).toHaveText(PARTIAL_GRAPH_B_NAME)
    await expect(win.locator('.tl-card', { hasText: PARTIAL_TITLE })).toBeVisible()
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    const selected = win.locator('.lib-fn-row[aria-current="true"]')
    await expect(selected, '乙夹仍唯一选中').toHaveAttribute('data-folder-id', PARTIAL_FOLDER_B)
    await expect(selected.locator('.lib-fn-nm')).toHaveText(PARTIAL_GRAPH_B_NAME)
    await expect(mainFolderRow.locator('.lib-fn-nm')).toHaveText(PARTIAL_GRAPH_NAME)
    await expect(mainFolderRow).toBeVisible()
    expect(await finalizeSealEvents(app), 'partial 不发封口').toHaveLength(0)
    const stacks = await snapshot(win)
    expect(stacks.past, '乙图笔记两笔和同夹篇高亮仍在 past').toEqual([
      'floating-note-add', 'floating-note-edit', 'annotation-create'
    ])
    expect(stacks.future, '失败窗双侧保持').toHaveLength(0)
    // 失败窗断言完成——解除触发器；武装窗收口归属断言（首发＋产品级自动重试逐笔
    // 归属目标篇的失败行——「未落库值不丢写」合法重试逐笔计数，非放任）
    await disarmAnnotationWriteRejection(userData)
    await assertRejectionsAttributed(app, { paperId: PARTIAL_PAPER, annotationId: failureTargetId })
  } finally {
    await releaseAllFinalizeGate(app)
  }
}
