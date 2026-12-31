/**
 * [F-NOTECLICK-01] 既有笔记单击编辑 e2e（P2 提交① NOTECLICK——计划 §4 真窗 C 入口）。
 * 缺陷形态（P2-0 基线探针逐字复现）：完整单击已落库笔记正文=pointerdown 开编辑
 * →紧随壳体 mousedown 默认移焦把初始焦点移走→blur 立即收口（TA count after
 * click=0）。本 spec 用一次真实 down/up/click（不 fill 代夺焦、不再点
 * textarea）锁修复：单击后同 id textarea 在场且聚焦，可直接键入续写。
 *
 * [W12-E3 §1.6 #21] S1 后同代 reload 的第一笔 edit 必须直接 committed：同一笔记
 * ID 与实字在 S2 前经 DB 回读，且该 edit 是权威顶；S2 只新增一条 committed，清
 * 双侧后无第三笔写。无 J 对照走同一旅程，排除测试门或重发 S 代写。
 */
import { expect, test } from '@playwright/test'
import {
  clickBlank,
  clickNoteTextOnce,
  createNoteTyped,
  readNoteRow,
  reloadAndReenter,
  saveAndWait,
  startNoteJourney
} from './helpers/lineage-note-journey'
import {
  expectPf1Committed,
  expectPf1NoLegacy,
  expectPf1SubmitSequence,
  expectPf1WriteTop,
  finalizePf1S,
  installPf1Gate,
  pf1Mark
} from './helpers/lineage-pf1-reload'

const BEFORE = '落库正文甲'
const AFTER = '落库正文甲续写乙'

async function runReloadEditJourney(withGate: boolean): Promise<void> {
  const j = await startNoteJourney()
  if (withGate) await installPf1Gate(j.app)
  const createMark = withGate ? await pf1Mark(j.app) : 0
  await createNoteTyped(j.win, BEFORE)
  const createdId = (await j.win.locator('.tl-note').getAttribute('data-note-id')) ?? ''
  expect(createdId, '创建笔记 ID 非空').not.toBe('')
  await expect(j.win.locator(`.tl-note[data-note-id="${createdId}"] .tl-note-text`)).toHaveText(BEFORE)
  if (withGate) {
    const add = await expectPf1Committed(j.app, createMark, 'floating-note-add', { noteId: createdId, content: '' })
    const firstEdit = await expectPf1Committed(j.app, createMark, 'floating-note-edit', { noteId: createdId, content: BEFORE })
    expect(firstEdit.id, '创建 add 后仅一笔正文 edit').toBe(add.id! + 1)
  }

  const s1 = withGate ? await finalizePf1S(j.app, j.win) : undefined
  if (!withGate) await saveAndWait(j.win)
  const id = await reloadAndReenter(j.win)
  expect(id, 'S1 后重载保持原笔记 ID').toBe(createdId)
  await expect(j.win.locator(`.tl-note[data-note-id="${id}"] .tl-note-text`)).toHaveText(BEFORE)

  const editMark = withGate ? await pf1Mark(j.app) : 0
  // 重载后只真实单击正文一次；焦点保持由产品负责，不用 fill 或再点 textarea 代夺焦。
  await clickNoteTextOnce(j.win, id)
  const textarea = j.win.locator(`.tl-note[data-note-id="${id}"] textarea`)
  await expect(textarea).toHaveCount(1)
  await expect(textarea).toBeFocused()
  await j.win.keyboard.type('续写乙')
  await expect(textarea).toHaveValue(AFTER)
  await clickBlank(j.win)
  await expect(j.win.locator(`.tl-note[data-note-id="${id}"] .tl-note-text`)).toHaveText(AFTER)

  let beforeS2Version = 0
  if (withGate) {
    const secondEdit = await expectPf1Committed(j.app, editMark, 'floating-note-edit', { noteId: id, content: AFTER })
    expect(secondEdit.id, '重载首写从 S1 已确认末号的下一号起').toBe(s1!.id! + 1)
    expect(secondEdit.gen, '重载首写与 S1 同代').toBe(s1!.gen)
    const beforeS2 = await expectPf1WriteTop(j.app, secondEdit)
    beforeS2Version = beforeS2.v
  }
  // S2 前按原 ID 回读真实 DB：首次 edit 本身已落库，不靠 S2 或第三笔重试补写。
  await expect.poll(async () => readNoteRow(j.userData, id), { timeout: 12_000 }).toEqual({ id, content: AFTER })

  const s2 = withGate ? await finalizePf1S(j.app, j.win) : undefined
  if (!withGate) await saveAndWait(j.win)
  if (withGate) {
    expect(s2!.id, 'S2 紧随重载首写').toBe(s1!.id! + 2)
    expect(s2!.gen, '两次 S 与重载写同代').toBe(s1!.gen)
    expect(s2!.cv, 'S2 只推进一次历史版本').toBe(beforeS2Version + 1)
    await expectPf1SubmitSequence(j.app, [
      'floating-note-add',
      'floating-note-edit',
      'finalize-folder',
      'floating-note-edit',
      'finalize-folder'
    ])
    await expectPf1NoLegacy(j.app)
  }

  const reloadedId = await reloadAndReenter(j.win)
  expect(reloadedId, 'S2 后重载仍保持原笔记 ID').toBe(id)
  await expect(j.win.locator(`.tl-note[data-note-id="${id}"] .tl-note-text`)).toHaveText(AFTER)
  await j.app.close()
}

test.describe('既有笔记单击编辑（F-NOTECLICK-01）', () => {
  test('P2-C 单击已落库笔记后直接续写，失焦保存并重载', async () => {
    await runReloadEditJourney(true)
  })

  test('P2-C 同代重载续写无 J 对照：首次失焦写直接落库', async () => {
    await runReloadEditJourney(false)
  })
})
