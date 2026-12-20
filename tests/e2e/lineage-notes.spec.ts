// b3: P7-H
/**
 * [F-VISFB-63] 悬浮笔记冒烟 e2e（62 号裁决部 ⑤-1 采纳——新 UI 零真浏览器面：
 * effectiveScale 真实换算/柄 hit-area/皮肤渲染由本 spec 承载）。断言一律
 * 真实文本（宪法 e2e 红线）。
 * [S6] 分工申报：uiScale=1 档（small 默认）使 sEff≡z——u 因子由 timeline-zoom
 * 单测承载（clientToOwnPt 两因子单源面，本 spec 不重复）；皮肤渲染锚=N1
 * computed-style（.tl-note 面板底非透明=token 生效证据）。
 *
 * 用例组：
 * - N1 创建→编辑→blur 收口→真文本→保存→reload 持久（右键空白 .tl-content
 *   空白处〔目标不在 .tl-card/.tl-edge-hit(s)/.tl-note 上〕→菜单「新建悬浮
 *   笔记」→textarea 输入→点空白 blur 收口→.tl-note-text 显真文本）；
 * - N2 书签柄拖动位移→保存→reload 位置持久（boundingBox+mouse 三段——
 *   先 scrollIntoView，F-CIFLK-01 CI 窄视口先例）；
 * - N3 draft 视图切换收口链（编辑不 blur→rail 切走再切回→.tl-note-text=
 *   草稿内容→保存→reload 持久）→笔记右键「删除笔记」→消失→保存→reload
 *   后无。
 * - [回炉 W-B4·R1] N4 输入法合成期不落库：CDP Input.imeSetComposition 驱动真实
 *   合成（与 IME 同一 Chromium 输入路径）——合成中停留 >1.5s 后库内正文未变，
 *   提交合成后再等 1.5s 落终值（活库回读=e2e-env.liveDbScript）。
 * - [B5-E13／F-KEEPOPN-01] N5/N6 真机探针组（设计稿 §8.3、§12 B5-E13；INV-190 机检）：页内
 *   MutationObserver 逐提交采样＋焦点事件表，探针先于创建安装。N5＝自身 idle 提交的 saving 窗内
 *   textarea 是同一 DOM 节点、未被移除、全程聚焦，续写不丢，真实正文落库；N6＝R3 负对照——
 *   其他写（创建写自身）触发的 saving 窗编辑器照旧让位卸载、落定后回挂。
 * 种子=e2e-env.seedLineageGraph（单节点锚）+seedPaperRow 幽灵行；
 * mode=lineage-mode-edit+tool=lineage-tool-select（lineage.spec.ts:207 先例）。
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, seedLineageGraph, seedPaperRow, liveDbScript } from './e2e-env'
// [W12-E3 02a 中性拆件+迁移] 探针组迁驻 helpers/note-keepopen-probe（逐字迁驻）；
// #22-26 按 §4.1 配方迁移：保存锚=显式定稿 S（finalizeTopicS——旧 disabled 锚退役），
// 写链观测=§3.1 J 门（add→edit/remove 序、旧通道零），N6 扣创建写（N 门闩 hold-each）。
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import { DEFAULT_LEGACY_CHANNELS, installTopicGate, topicGateTrace, type TopicGateEvent } from './helpers/topic-submit-gate'
import { installNoteWriteGate, readHeldNoteRequests, releaseNoteWrite } from './helpers/lineage-note-write-gate'
import { editorLive, expectEditorHeld, focusAndType, installNoteProbe, probeState } from './helpers/note-keepopen-probe'
import { installNoteDomTrace, readNoteDomTrace } from './helpers/lineage-note-dom-trace'
import {
  expectPf1Committed,
  expectPf1NoLegacy,
  expectPf1SubmitSequence,
  expectPf1WriteTop,
  finalizePf1S,
  installPf1Gate,
  pf1Mark
} from './helpers/lineage-pf1-reload'

const PAPER = { id: 'e2e-nt-root', title: '笔记锚文献', year: 2020 } as const

/** 种子：单节点锚（幽灵文献行+图节点直写——launch 前子进程落库） */
async function seedAll(userData: string): Promise<void> {
  const sha = createHash('sha256').update(`nt-ghost-${PAPER.id}`).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  await seedPaperRow(userData, fileRef, sha, PAPER.title, PAPER.id, { year: PAPER.year })
  await seedLineageGraph(userData, {
    nodes: [{ paperId: PAPER.id, title: PAPER.title, year: PAPER.year }],
    edges: []
  })
}

/** reload 后回脉络视图并等锚节点在场（lineage.spec reloadToLineage 同型） */
async function reloadToLineage(win: Page): Promise<void> {
  await win.reload()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: PAPER.title })).toBeVisible({
    timeout: 10_000
  })
}

/** 独立数据目录+建库迁移+种子（每用例隔离） */
async function freshDir(): Promise<string> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-nt63-'))
  await bootstrapMigrations(userData)
  await seedAll(userData)
  return userData
}

/** 进脉络编辑态（edit 模式+select 工具——笔记交互门） */
async function enterEditSelect(win: Page): Promise<void> {
  await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: PAPER.title })).toBeVisible({
    timeout: 10_000
  })
  await win.getByTestId('lineage-mode-edit').click()
  await win.getByTestId('lineage-tool-select').click()
}

/** 右键空白创建笔记（创建即编辑态——textarea 聚焦；不输入） */
async function createNote(win: Page): Promise<void> {
  const content = win.locator('.tl-content')
  const cb = await content.boundingBox()
  if (cb === null) throw new Error('内容层不可见')
  await content.click({ button: 'right', position: { x: cb.width - 60, y: cb.height - 60 } })
  const menu = win.getByTestId('note-anchor-menu')
  await expect(menu).toBeVisible({ timeout: 5_000 })
  await menu.getByRole('menuitem', { name: '新建悬浮笔记' }).click()
}

/** 右键空白创建笔记并输入文本（不 blur——收口交调用面） */
async function createNoteTyping(win: Page, text: string): Promise<void> {
  await createNote(win)
  await win.locator('.tl-note-input').fill(text)
}

/** [§3.1 J] 笔记写链观测（#22-24/N6 共用）：op 结果事件恰 n 笔且真实终态
 *  committed；legacy=true 时另核旧通道零到达 */
async function expectNoteOpJ(app: ElectronApplication, op: string, n: number, legacy = true): Promise<TopicGateEvent[]> {
  await expect
    .poll(async () => (await topicGateTrace(app)).filter((e) => e.op === op && e.where === 'result').length, { timeout: 10_000 })
    .toBe(n) // op 结果到齐（轮询迹线——不按固定睡眠）
  const trace = await topicGateTrace(app)
  const results = trace.filter((e) => e.op === op && e.where === 'result')
  for (const e of results) expect(e.status, `${op} 真实终态 committed`).toBe('committed')
  if (legacy) {
    const legacyNames = DEFAULT_LEGACY_CHANNELS as readonly string[]
    expect(
      trace.filter((e) => e.where === 'receive' && legacyNames.includes(e.ch)),
      '旧 IPC 通道零到达'
    ).toHaveLength(0)
  }
  return results
}

/** 点空白（左键）触发 textarea blur 收口 */
async function clickBlank(win: Page): Promise<void> {
  const content = win.locator('.tl-content')
  const cb = await content.boundingBox()
  if (cb === null) throw new Error('内容层不可见')
  await content.click({ position: { x: 40, y: 40 } })
}


test.describe('悬浮笔记冒烟 e2e（F-VISFB-63——创建/拖动/删除全链真浏览器）', () => {
  test('N1 右键空白创建→输入真文本→blur 收口→保存→reload 仍在', async () => {
    const userData = await freshDir()
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await enterEditSelect(win)
    await installTopicGate(app) // [§3.1 J] 写观测门（add→edit 序核账）
    await createNoteTyping(win, '悬浮笔记正文甲')
    await clickBlank(win)
    await expect(win.locator('.tl-note-text')).toHaveText('悬浮笔记正文甲')
    // [#22] 创建写链=add→edit（创建写恰一笔、输入收口 edit 恰一笔——不是两次 add）
    await expectNoteOpJ(app, 'floating-note-add', 1)
    await expectNoteOpJ(app, 'floating-note-edit', 1)
    const trace = await topicGateTrace(app)
    const noteIdOf = (ev: TopicGateEvent): string => String(((ev.fwd ?? {}) as { noteId?: unknown }).noteId ?? '')
    const addUnit = noteIdOf(trace.find((e) => e.op === 'floating-note-add' && e.where === 'result')!)
    const editUnit = noteIdOf(trace.find((e) => e.op === 'floating-note-edit' && e.where === 'result')!)
    expect(editUnit, 'add→edit 同 ID（同一笔记行——forward.noteId）').toBe(addUnit)
    // [S6] 皮肤渲染锚：.tl-note 面板底 token 生效（computed 非透明）
    const noteBg = await win.locator('.tl-note').evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(noteBg).not.toBe('rgba(0, 0, 0, 0)')
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 10_000 })
    await finalizeTopicS(win) // 显式定稿 S（当前文件夹已定稿结果行——旧 disabled 锚退役）
    await reloadToLineage(win)
    await expect(win.locator('.tl-note-text')).toHaveText('悬浮笔记正文甲')
    await app.close()
  })

  test('N2 书签柄拖动位移（非 1 缩放真实换算）→保存→reload 位置持久', async () => {
    const userData = await freshDir()
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await enterEditSelect(win)
    await installTopicGate(app) // [§3.1 J] 写观测门（柄拖位置编辑）
    await createNoteTyping(win, '拖动笔记正文')
    await clickBlank(win)
    const note = win.locator('.tl-note')
    const noteId = (await note.getAttribute('data-note-id')) ?? ''
    expect(noteId, '笔记行 ID 非空卫').not.toBe('')
    const before = await note.evaluate((el) => ({ left: el.style.left, top: el.style.top }))
    // [R2] ctrl+滚轮缩放三档（步 10%：1.0→1.3——deltaY<0=zoom in，zoom-hook :42）
    const timeline = win.locator('.timeline')
    const tb = await timeline.boundingBox()
    if (tb === null) throw new Error('滚动容器不可见')
    await win.mouse.move(tb.x + 40, tb.y + 40)
    await win.keyboard.down('Control')
    await win.mouse.wheel(0, -100)
    await win.mouse.wheel(0, -100)
    await win.mouse.wheel(0, -100)
    await win.keyboard.up('Control')
    // 实测有效缩放（rect.width/offsetWidth=z×uiScale——runtime 无需拆分两因子）
    const sEff = await win.locator('.tl-content').evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return rect.width / (el as HTMLElement).offsetWidth
    })
    expect(sEff).toBeGreaterThan(1.05)
    const grip = win.locator('.tl-note-grip')
    // F-CIFLK-01 CI 窄视口先例：缩放后再锚定（几何随 z 变——scrollIntoView 于终态）
    await grip.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const gb = await grip.boundingBox()
    if (gb === null) throw new Error('书签柄不可见')
    // 向左上拖（创建点钳在右下角——右下方向会被内容域钳回同值=零位移）
    await win.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2)
    await win.mouse.down()
    await win.mouse.move(gb.x + gb.width / 2 - 60, gb.y + gb.height / 2 - 40, { steps: 6 })
    await win.mouse.up()
    const after = await note.evaluate((el) => ({ left: el.style.left, top: el.style.top }))
    // own 域位移=clientΔ/s_eff（clientToOwnPt 单源换算——漏除/错乘必红）
    const dLeft = Number.parseFloat(after.left) - Number.parseFloat(before.left)
    const dTop = Number.parseFloat(after.top) - Number.parseFloat(before.top)
    expect(Math.abs(dLeft - -60 / sEff)).toBeLessThan(3)
    expect(Math.abs(dTop - -40 / sEff)).toBeLessThan(3)
    // [#23] 柄拖=同 ID 位置编辑写（§3.1 J：编辑共两笔=收口正文+柄拖位置，均 committed 同行）
    await expectNoteOpJ(app, 'floating-note-edit', 2)
    const edits = (await topicGateTrace(app)).filter((e) => e.op === 'floating-note-edit' && e.where === 'result')
    for (const e of edits) {
      expect(String(((e.fwd ?? {}) as { noteId?: unknown }).noteId ?? ''), '柄拖写同 ID（forward.noteId）').toBe(noteId)
    }
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 10_000 })
    await finalizeTopicS(win) // 显式定稿 S（当前文件夹已定稿结果行——旧 disabled 锚退役）
    await reloadToLineage(win)
    const persisted = await win.locator('.tl-note').evaluate((el) => ({ left: el.style.left, top: el.style.top }))
    expect(persisted).toEqual(after)
    await expect(win.locator('.tl-note-text')).toHaveText('拖动笔记正文')
    await app.close()
  })

  test('N3 编辑不 blur 切换往返草稿保留→右键删除→保存→reload 后无', async () => {
    const userData = await freshDir()
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await enterEditSelect(win)
    await installPf1Gate(app) // [PF1 #24] 旧通道并集显式包含 lineage/remove-floating-note
    await createNoteTyping(win, '切换收口草稿')
    // 不主动 blur：真实 rail 切走再切回，保留既有离场/回页时序；S1 负责真实收口。
    await win.getByRole('button', { name: '文献库' }).click()
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(win.locator('.tl-note-text')).toHaveText('切换收口草稿')
    const originalId = (await win.locator('.tl-note').getAttribute('data-note-id')) ?? ''
    expect(originalId, '原笔记 ID 非空').not.toBe('')
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-select').click()
    const s1 = await finalizePf1S(app, win)
    await expectPf1SubmitSequence(app, ['floating-note-add', 'floating-note-edit', 'finalize-folder'])

    await reloadToLineage(win)
    const reloadedNote = win.locator(`.tl-note[data-note-id="${originalId}"]`)
    await expect(reloadedNote, 'S1 后重载保持原笔记 ID').toHaveCount(1)
    await expect(reloadedNote.locator('.tl-note-text')).toHaveText('切换收口草稿')
    await enterEditSelect(win)

    const removeMark = await pf1Mark(app)
    await reloadedNote.click({ button: 'right' })
    const menu = win.getByTestId('note-anchor-menu')
    await expect(menu).toBeVisible({ timeout: 5_000 })
    await menu.getByRole('menuitem', { name: '删除笔记' }).click()
    await expect(reloadedNote).toHaveCount(0)
    await expect(win.locator('.tl-note')).toHaveCount(0)
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: PAPER.title })).toBeVisible()

    // 重载后的第一笔 remove 直接 committed；DOM 消失不作为提交或落库证据。
    const remove = await expectPf1Committed(app, removeMark, 'floating-note-remove', {
      noteId: originalId,
      expectedContent: '切换收口草稿'
    })
    expect(remove.id, '重载首删从 S1 已确认末号的下一号起').toBe(s1.id! + 1)
    expect(remove.gen, '重载首删与 S1 同代').toBe(s1.gen)
    await expect
      .poll(async () => liveDbScript(userData, 'get', 'SELECT id, content FROM floating_notes WHERE id = ?', [originalId]), {
        timeout: 12_000
      })
      .toBeNull() // S2 前真实 DB 已按原 ID 缺席
    const beforeS2 = await expectPf1WriteTop(app, remove)

    const s2 = await finalizePf1S(app, win)
    expect(s2.id, 'S2 紧随首次 remove').toBe(remove.id! + 1)
    expect(s2.gen, '两次 S 与重载首删同代').toBe(s1.gen)
    expect(s2.cv, 'S2 只推进一次历史版本').toBe(beforeS2.v + 1)
    await expectPf1SubmitSequence(app, [
      'floating-note-add',
      'floating-note-edit',
      'finalize-folder',
      'floating-note-remove',
      'finalize-folder'
    ])
    await expectPf1NoLegacy(app)

    await reloadToLineage(win)
    await expect(win.locator(`.tl-note[data-note-id="${originalId}"]`)).toHaveCount(0)
    await expect(win.locator('.tl-note')).toHaveCount(0)
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: PAPER.title })).toBeVisible()
    await app.close()
  })

  test('N4 输入法合成期不落库：合成中停留 >1.5s 库内正文未变；提交合成后 1.5s 落终值', async () => {
    const userData = await freshDir()
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await enterEditSelect(win)
    await createNoteTyping(win, 'base') // 创建即编辑态（不 blur）
    const noteContent = (): Promise<unknown> => liveDbScript(userData, 'get', 'SELECT content FROM floating_notes')
    await expect.poll(noteContent, { timeout: 10_000 }).toEqual({ content: 'base' }) // 前提：普通输入经 idle 提交落库
    // 回焦编辑器、光标移到末尾（真实点击——textarea 的 pointerdown 止于自身，mousedown 默认聚焦）
    const ta = win.locator('.tl-note-input')
    await ta.click()
    await win.keyboard.press('End')
    // 合成由 CDP 驱动（事件序 compositionstart→compositionupdate→input[isComposing=true]→…→compositionend）
    const cdp = await app.context().newCDPSession(win)
    await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 })
    await expect(ta).toHaveValue('baseni') // 片段显示在编辑器
    await win.waitForTimeout(2_600) // 合成中停留——跨过 idle 到期点
    expect(await noteContent(), '合成中不落库：片段不写库').toEqual({ content: 'base' })
    await expect(ta).toHaveValue('baseni') // 合成未被提交动作打断
    await cdp.send('Input.insertText', { text: '你好' }) // 提交合成
    await expect(ta).toHaveValue('base你好')
    await expect.poll(noteContent, { timeout: 10_000 }).toEqual({ content: 'base你好' }) // 提交后重新计时 1.5s 落终值
    await app.close()
  })
})

test.describe('F-KEEPOPN-01 真机闭环（B5-E13——idle 提交 saving 窗的编辑器 DOM 与焦点）', () => {
  const HEAD = '停顿前的正文'
  const TAIL = '续写正文'

  test('N5 自身 idle 提交的 saving 窗：textarea 同一 DOM 节点未被移除、全程聚焦；续写不丢；真实正文落库', async () => {
    const userData = await freshDir()
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await enterEditSelect(win)
    await installNoteProbe(win)
    await createNote(win)
    const noteContent = (): Promise<unknown> => liveDbScript(userData, 'get', 'SELECT content FROM floating_notes')
    await focusAndType(win, HEAD) // 真实点击聚焦→输入（输入时编辑器在场且聚焦由页内守卫保证）
    await expect.poll(noteContent, { timeout: 10_000 }).toEqual({ content: HEAD }) // idle 到期提交→真实落库
    await expectEditorHeld(win, 1) // 第一段自身 saving 窗：编辑器不让位
    await win.keyboard.insertText(TAIL) // 续写走真实输入事件——焦点仍在编辑器才进得去
    await expect.poll(noteContent, { timeout: 10_000 }).toEqual({ content: HEAD + TAIL })
    await expectEditorHeld(win, 2) // 第二段：续写后的提交窗同样不让位
    await clickBlank(win) // blur 收口（正文已落库——零写单元）
    await expect(win.locator('.tl-note-text')).toHaveText(HEAD + TAIL)
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 10_000 })
    await finalizeTopicS(win) // [#25] 最后显式定稿 S（当前文件夹已定稿结果行——旧 disabled 锚退役）
    await reloadToLineage(win)
    await expect(win.locator('.tl-note-text')).toHaveText(HEAD + TAIL)
    await app.close()
  })

  test('N6 R3 负对照：其他写（创建写自身）触发的 saving 窗——编辑器照旧让位卸载、落定后回挂；回挂后真实正文落库', async () => {
    // 真机 UI 可达的「其他写」窗＝创建写自身的落库链（草稿空＝无自身 idle 提交）：草稿非空时 idle 到期恒先做
    // 自身提交（同一信号起链＝自身窗），Ctrl+S／撤销重做／鼠标交互都先收口编辑器。草稿非空的让位面（卸载后
    // 草稿保留）由 jsdom 合约测试承载（lineage-note-keepopen-commit-batch／lineage-note-idle-commit 的 R3 例）
    // [#26 §4.1] N 门闩扣创建写回执：窗＝扣住的在途创建写（非自身 idle 提交——草稿空）。
    // 探针窗语义按实况重映射（复焦许可状态机 INV-201——创建时点不夺焦，见
    // lineage-note-focus-boundaries 件头 D5 结论）：窗前「聚焦」断言改为「编辑器在场」，
    // 判别力由「开启提交卸载 textarea（rem=1）→窗闭合→新节点回挂（mount 前进）」承载。
    const userData = await freshDir()
    const app = await launch(userData)
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await enterEditSelect(win)
    await installNoteProbe(win)
    await installNoteDomTrace(win) // 挂载身份账本（MutationObserver 全量——e13 探针 rAF 采样粒度不锚挂载数）
    await installNoteWriteGate(app, { mode: 'hold-each' }) // [#26] 扣创建写回执（窗=在途创建写）
    await createNote(win) // 不输入：编辑会话已开，在途的只有创建写
    await expect
      .poll(async () => (await readHeldNoteRequests(app)).length, { timeout: 10_000 })
      .toBe(1) // 创建写已派发且回执被扣（窗在途——非 Q0 错误、非已落定）
    await expect(win.locator('textarea.tl-note-input')).toHaveCount(0) // 让位窗在场（非自身窗保护——卸载）
    const mountsAtHold = (await readNoteDomTrace(win)).mounts.length
    await releaseNoteWrite(app) // 放创建回执：链结算→窗闭合→回挂
    await expect(win.locator('textarea.tl-note-input')).toHaveCount(1)
    const s = await probeState(win)
    const table = JSON.stringify(s)
    expect(s.commits.some((c) => c.edge === 'on'), `R3：saving 窗开启沿在场——探针表 ${table}`).toBe(true)
    expect(s.commits.filter((c) => c.edge === 'off').length, `R3：窗闭合（回执结算后）——探针表 ${table}`).toBeGreaterThanOrEqual(1)
    const traceNow = await readNoteDomTrace(win)
    expect(traceNow.mounts.length, `回挂=新挂载（挂载账本前进）——探针表 ${table}`).toBeGreaterThanOrEqual(mountsAtHold + 1)
    const live = await editorLive(win)
    expect(live, `回挂的编辑器在场——探针表 ${table}`).not.toBeNull()
    await win.locator('textarea.tl-note-input').click() // 回挂后的编辑器可用（真实点击聚焦）
    await win.keyboard.insertText('回挂后续写正文')
    await clickBlank(win)
    await releaseNoteWrite(app) // 放回挂后收口改稿回执（hold-each 每次各扣）
    await expect(win.locator('.tl-note-text')).toHaveText('回挂后续写正文')
    const noteContent = (): Promise<unknown> => liveDbScript(userData, 'get', 'SELECT content FROM floating_notes')
    await expect.poll(noteContent, { timeout: 10_000 }).toEqual({ content: '回挂后续写正文' })
    await app.close()
  })
})
