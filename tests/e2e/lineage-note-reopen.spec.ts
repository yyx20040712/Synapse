/**
 * [F-NOTECLICK-01] 既有笔记单击编辑 e2e（P2 提交① NOTECLICK——计划 §4 真窗 C 入口）。
 * 缺陷形态（P2-0 基线探针逐字复现）：完整单击已落库笔记正文=pointerdown 开编辑
 * →紧随壳体 mousedown 默认移焦把初始焦点移走→blur 立即收口（TA count after
 * click=0）。本 spec 用一次真实 down/up/click（不 fill 代夺焦、不再点
 * textarea）锁修复：单击后同 id textarea 在场且聚焦，可直接键入续写。
 * 红判据：未修树同序列红（单击后编辑器消失）；修后同序列绿。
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

test.describe('既有笔记单击编辑（F-NOTECLICK-01）', () => {
  test('P2-C 单击已落库笔记后直接续写，失焦保存并重载', async () => {
    const j = await startNoteJourney()
    // 从 UI 创建非空→保存→重载（真实写链落库）
    await createNoteTyped(j.win, '落库正文甲')
    await saveAndWait(j.win)
    const id = await reloadAndReenter(j.win)
    // 先见展示态原文（重开前提：既有笔记以 .tl-note-text 呈现）
    await expect(j.win.locator(`.tl-note[data-note-id="${id}"] .tl-note-text`)).toHaveText('落库正文甲')
    // 只点一次正文：一次真实 down/up/click（完整 pointer/mouse 串）
    await clickNoteTextOnce(j.win, id)
    // 同 id textarea 在场且聚焦（未修树此处红：blur 收口后 TA=0）
    const ta = j.win.locator(`.tl-note[data-note-id="${id}"] textarea`)
    await expect(ta).toHaveCount(1)
    await expect(ta).toBeFocused()
    // 直接键入续写（不经 fill、不再点 textarea——焦点由首按保留）
    await j.win.keyboard.type('续写乙')
    await expect(ta).toHaveValue('落库正文甲续写乙')
    // 正常外点 blur 收口→展示态显续写后正文
    await clickBlank(j.win)
    await expect(j.win.locator(`.tl-note[data-note-id="${id}"] .tl-note-text`)).toHaveText('落库正文甲续写乙')
    // idle 提交入队→显式保存→按 id 回读真库
    await saveAndWait(j.win)
    expect(await readNoteRow(j.userData, id)).toMatchObject({ id, content: '落库正文甲续写乙' })
    // 重载后同 id 笔记显真文本
    const reloadedId = await reloadAndReenter(j.win)
    expect(reloadedId).toBe(id)
    await expect(j.win.locator(`.tl-note[data-note-id="${id}"] .tl-note-text`)).toHaveText('落库正文甲续写乙')
    await j.app.close()
  })
})
