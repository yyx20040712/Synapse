import { expect } from 'vitest'

export function annotationFailure(host: ParentNode): Element | null {
  return host.querySelector('[data-testid="annotation-saved-flag"]')
}

/** 成功必须是当前编辑器回执已结算，不能把面板卸载或从未开始写入当成成功。 */
export function expectCommentSettled(host: ParentNode): void {
  const editor = host.querySelector('[data-testid="annotation-editor"]')
  expect(editor?.getAttribute('data-save-state')).toBe('saved')
  expect(annotationFailure(host) === null).toBe(true)
}

export function expectNoteSettled(host: ParentNode): void {
  const status = host.querySelector('[data-testid="reader-notes-panel"] [aria-live="polite"]')
  expect(status?.getAttribute('data-save-state')).toBe('saved')
  expect(status?.textContent).toBe('')
}
