/**
 * R21 写入反馈观察点（UX6-A；真窗共用助手——迁移旧「已保存」正等待与
 * annotation-saved-flag 成功等待）：
 * - 正常保存静默：笔记面板与批注编辑器不再输出成功文字或成功标记；待写、忙态、
 *   失败与结果待确认的文字与标记照旧（各例既有负例不动）。
 * - 落定正证取状态属性，不以「标记消失」为据：笔记面板 IO 位（aria-live=polite）
 *   data-save-state=saved 且文本为空；批注编辑器根（data-testid=annotation-editor
 *   本身）data-save-state=saved 且 annotation-saved-flag 不在场（该 testid 现只
 *   承载失败态）。
 * - 静默不是成功凭据：写后实际内容各例按篇/标注 ID 读回（reader.listAnnotations
 *   或既有夹具 DB）；同案已有读回的不重复。
 * 本件不注册 test、不改产品行为。
 */
import { expect, type Locator, type Page } from '@playwright/test'

/** 总评写入落定／首读完成：面板 IO 位 saved 且静默（文本为空）。 */
export async function expectNoteSaved(panel: Locator, timeout = 10_000): Promise<void> {
  const status = panel.locator('[aria-live="polite"]')
  await expect(status).toHaveAttribute('data-save-state', 'saved', { timeout })
  await expect(status).toHaveText('')
}

/** 总评首读完成：IO 位 saved 且静默，目标「笔记正文」可编辑；给 expectedBody 时核
 *  首读保留应有原文（缺省不断值——调用方自断）。 */
export async function expectNoteLoaded(panel: Locator, expectedBody?: string, timeout = 10_000): Promise<void> {
  await expectNoteSaved(panel, timeout)
  const body = panel.getByLabel('笔记正文')
  await expect(body).toBeEditable({ timeout })
  if (expectedBody !== undefined) await expect(body).toHaveValue(expectedBody)
}

/** 批注写入落定：编辑器自身 saved 且无成功标记。 */
export async function expectAnnotationSaved(editor: Locator, timeout = 10_000): Promise<void> {
  await expect(editor).toHaveAttribute('data-save-state', 'saved', { timeout })
  await expect(editor.getByTestId('annotation-saved-flag')).toHaveCount(0)
}

/** 首个批注色块的标注 ID（rect 的 data-annotation-id——按标注 ID 读回的寻址键）。 */
export async function firstAnnotationId(win: Page): Promise<string> {
  const id = await win.getByTestId('annotation-rect').first().getAttribute('data-annotation-id')
  if (id === null || id === '') throw new Error('批注色块缺 data-annotation-id')
  return id
}

/** 按标注 ID 读回实际批注正文（reader.listAnnotations——主进程读库；缺行 null）。 */
export function annotationCommentOf(win: Page, paperId: string, annotationId: string): Promise<string | null> {
  return win.evaluate(async ({ paperId: target, annotationId: id }) => {
    const res = await window.api.reader.listAnnotations({ paperId: target })
    if (!res.ok) throw new Error(`listAnnotations 失败: ${res.error.message}`)
    return res.data.find((a) => a.id === id)?.comment ?? null
  }, { paperId, annotationId })
}
