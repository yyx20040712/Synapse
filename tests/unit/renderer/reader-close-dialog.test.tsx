// @vitest-environment jsdom
/**
 * [Task 5 E / R08] CloseTabDialogHost 真按钮与关闭许可对照：
 * - 成功且 U=1：仅显示 R08 精确后果文字；次钮「取消」、主钮「关闭」（保留
 *   close-tab-confirm-yes）；标题叉独立 aria-label/title「关闭对话框」；
 * - 取消/标题叉/遮罩/Esc 均放下关闭（false）并保留标签与 U；IME 组词 Esc 不关；
 * - 已知失败：保留真实错误、closeTabErrorText、close-tab-retry、重试/留在当前
 *   tab，且不得显示 R08「已自动保存」文案（失败优先于 U）。
 * 断言取 requestCloseTab boolean/相位/tab 与 U 的标量投影，不以按钮存在替代结果。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { chooseCloseTabDecision, requestCloseTab } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { CloseTabDialogHost, closeTabErrorText } from '../../../src/renderer/features/reader/view/CloseTabDialogHost'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import type { TabState } from '../../../src/renderer/features/reader/state/reader.store'

makeApiStub({
  notes: { get: vi.fn(), save: vi.fn() },
  reader: { updateAnnotation: vi.fn() }
})
;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const CONFIRM_TEXT = '修改已自动保存。关闭后，将无法撤销或重做本次打开期间对该文献批注和笔记的修改。'
const ERROR_REASON = '标注写失败'
const ERROR_TEXT = '有修改未能落库：标注写失败。请重试保存后再关闭。'
const DIALOG_X = '关闭对话框'

let root: Root | null = null
let host: HTMLDivElement | null = null

function seedTab(paperId: string, patch: Partial<TabState> = {}): void {
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, patch) },
    order: [paperId],
    activeId: paperId
  })
}

function mountHost(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(<CloseTabDialogHost />)
  })
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="dialog"]')
}

function buttonName(button: HTMLButtonElement): string {
  return (button.getAttribute('aria-label') ?? button.textContent ?? '').trim()
}

function buttons(): HTMLButtonElement[] {
  return [...(dialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
}

function buttonOfName(name: string): HTMLButtonElement | undefined {
  return buttons().find((button) => buttonName(button) === name)
}

async function drain(turns = 80): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

async function untilPhase(paperId: string, phase: 'confirm' | 'error'): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if (useReaderStore.getState().tabs[paperId]?.closing?.phase === phase) return
    await Promise.resolve()
  }
  throw new Error(`closing 相位未到达 ${phase}`)
}

async function clickAndDrain(button: HTMLButtonElement | undefined): Promise<void> {
  if (button === undefined) throw new Error('待点按钮缺失')
  await act(async () => {
    button.click()
    await drain()
  })
}

function dispatchEscape(isComposing: boolean): void {
  const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  Object.defineProperty(ev, 'isComposing', { value: isComposing })
  document.dispatchEvent(ev)
}

const DISMISS_PATHS: Array<[string, (d: HTMLElement) => void]> = [
  ['标题叉「关闭对话框」', (d) => {
    const titleClose = d.querySelector<HTMLButtonElement>(`button[aria-label="${DIALOG_X}"]`)
    if (titleClose === null) throw new Error('标题叉缺失')
    titleClose.click()
  }],
  ['遮罩', (d) => {
    const overlay = d.parentElement
    if (overlay === null) throw new Error('遮罩缺失')
    overlay.click()
  }],
  ['Esc', () => {
    dispatchEscape(false)
  }]
]

beforeEach(() => {
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
})

afterEach(async () => {
  await act(async () => {
    for (const id of Object.keys(useReaderStore.getState().tabs)) chooseCloseTabDecision(id, false)
    await drain(20)
  })
  act(() => {
    root?.unmount()
  })
  host?.remove()
  root = null
  host = null
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.getState().resetEditStateForTests()
})

describe('reader-close-dialog —— R08 关闭确认对话框真按钮与关闭许可', () => {
  it('成功且 U=1：显示 R08 精确文案与 取消/关闭 真按钮；标题叉为「关闭对话框」；点「关闭」放行', async () => {
    seedTab('p-1', { unfinalized: true })
    mountHost()
    let closing!: Promise<boolean>
    await act(async () => {
      closing = requestCloseTab('p-1')
      await untilPhase('p-1', 'confirm')
    })
    const d = dialog()
    expect(d !== null).toBe(true)
    if (d === null) throw new Error('确认对话框缺失')
    const text = d.textContent ?? ''
    expect(text).toContain(CONFIRM_TEXT)
    expect(text).not.toContain('当前文件未被标记为已保存')
    expect(text).not.toContain(ERROR_TEXT)
    const titleClose = buttonOfName(DIALOG_X)
    expect(titleClose !== undefined).toBe(true)
    expect(titleClose?.getAttribute('title')).toBe(DIALOG_X)
    const actions = buttons().filter((button) => button !== titleClose)
    expect(actions.map(buttonName).join('|')).toBe('取消|关闭')
    const primary = actions[1]
    expect(primary?.getAttribute('data-testid')).toBe('close-tab-confirm-yes')
    expect(primary?.textContent?.trim()).toBe('关闭')
    expect(titleClose !== primary).toBe(true)
    await clickAndDrain(primary)
    await expect(closing).resolves.toBe(true)
    expect(useReaderStore.getState().tabs['p-1']?.closing?.phase ?? 'none').toBe('none')
    expect(useReaderStore.getState().tabs['p-1']?.unfinalized).toBe(true)
    expect(dialog() === null).toBe(true)
  })

  it('取消按钮：放下关闭（false）并保留标签与 U', async () => {
    seedTab('p-2', { unfinalized: true })
    mountHost()
    let closing!: Promise<boolean>
    await act(async () => {
      closing = requestCloseTab('p-2')
      await untilPhase('p-2', 'confirm')
    })
    expect(dialog() !== null).toBe(true)
    await clickAndDrain(buttonOfName('取消'))
    await expect(closing).resolves.toBe(false)
    expect(useReaderStore.getState().tabs['p-2'] !== undefined).toBe(true)
    expect(useReaderStore.getState().tabs['p-2']?.unfinalized).toBe(true)
    expect(useReaderStore.getState().tabs['p-2']?.closing?.phase ?? 'none').toBe('none')
    expect(dialog() === null).toBe(true)
  })

  it.each(DISMISS_PATHS)('confirm 相 %s：放下关闭（false）并保留标签与 U', async (_name: string, dismiss: (d: HTMLElement) => void) => {
    seedTab('p-3', { unfinalized: true })
    mountHost()
    let closing!: Promise<boolean>
    await act(async () => {
      closing = requestCloseTab('p-3')
      await untilPhase('p-3', 'confirm')
    })
    const d = dialog()
    expect(d !== null).toBe(true)
    await act(async () => {
      if (d !== null) dismiss(d)
      await drain()
    })
    await expect(closing).resolves.toBe(false)
    expect(useReaderStore.getState().tabs['p-3'] !== undefined).toBe(true)
    expect(useReaderStore.getState().tabs['p-3']?.unfinalized).toBe(true)
    expect(useReaderStore.getState().tabs['p-3']?.closing?.phase ?? 'none').toBe('none')
    expect(dialog() === null).toBe(true)
  })

  it('Esc IME 组词对照：组词中不关；非组词 Esc 照常放下关闭', async () => {
    seedTab('p-4', { unfinalized: true })
    mountHost()
    let closing!: Promise<boolean>
    let settled = false
    await act(async () => {
      closing = requestCloseTab('p-4')
      void closing.then(() => {
        settled = true
      })
      await untilPhase('p-4', 'confirm')
    })
    act(() => {
      dispatchEscape(true)
    })
    await act(async () => {
      await drain()
    })
    expect(settled).toBe(false)
    expect(dialog() !== null).toBe(true)
    expect(useReaderStore.getState().tabs['p-4']?.closing?.phase).toBe('confirm')
    await act(async () => {
      dispatchEscape(false)
      await drain()
    })
    await expect(closing).resolves.toBe(false)
    expect(settled).toBe(true)
    expect(dialog() === null).toBe(true)
    expect(useReaderStore.getState().tabs['p-4']?.unfinalized).toBe(true)
  })

  it('已知失败：保留原错误/closeTabErrorText/重试/留在当前 tab；重试仍败不造成功；不显示 R08 文案', async () => {
    seedTab('p-5', { unfinalized: true, dirty: true })
    mountHost()
    let closing!: Promise<boolean>
    await act(async () => {
      closing = requestCloseTab('p-5')
      await untilPhase('p-5', 'error')
    })
    const errorDialog = dialog()
    expect(errorDialog !== null).toBe(true)
    if (errorDialog === null) throw new Error('失败对话框缺失')
    const errorText = errorDialog.textContent ?? ''
    expect(errorText).toContain(ERROR_TEXT)
    expect(errorText).toContain(closeTabErrorText(ERROR_REASON))
    expect(errorText).not.toContain(CONFIRM_TEXT)
    const titleClose = buttonOfName(DIALOG_X)
    expect(titleClose !== undefined).toBe(true)
    const actions = buttons().filter((button) => button !== titleClose)
    expect(actions.map(buttonName).join('|')).toBe('留在当前 tab|重试')
    const retry = buttonOfName('重试')
    expect(retry?.getAttribute('data-testid')).toBe('close-tab-retry')
    // 重试真按钮：仍处失败则回到 error 相（不关闭、不显示 R08 文案）
    await clickAndDrain(retry)
    expect(useReaderStore.getState().tabs['p-5']?.closing?.phase).toBe('error')
    const retriedDialog = dialog()
    expect(retriedDialog !== null).toBe(true)
    const retriedText = retriedDialog?.textContent ?? ''
    expect(retriedText).toContain(closeTabErrorText(ERROR_REASON))
    expect(retriedText).not.toContain(CONFIRM_TEXT)
    await clickAndDrain(buttonOfName('留在当前 tab'))
    await expect(closing).resolves.toBe(false)
    expect(useReaderStore.getState().tabs['p-5'] !== undefined).toBe(true)
    expect(useReaderStore.getState().tabs['p-5']?.dirty).toBe(true)
    expect(useReaderStore.getState().tabs['p-5']?.closing?.phase ?? 'none').toBe('none')
    expect(dialog() === null).toBe(true)
  })

  it.each(DISMISS_PATHS)('error 相 %s：放下关闭（false）并留稿', async (_name: string, dismiss: (d: HTMLElement) => void) => {
    seedTab('p-6', { unfinalized: true, dirty: true })
    mountHost()
    let closing!: Promise<boolean>
    await act(async () => {
      closing = requestCloseTab('p-6')
      await untilPhase('p-6', 'error')
    })
    const d = dialog()
    expect(d !== null).toBe(true)
    await act(async () => {
      if (d !== null) dismiss(d)
      await drain()
    })
    await expect(closing).resolves.toBe(false)
    expect(useReaderStore.getState().tabs['p-6'] !== undefined).toBe(true)
    expect(useReaderStore.getState().tabs['p-6']?.dirty).toBe(true)
    expect(useReaderStore.getState().tabs['p-6']?.closing?.phase ?? 'none').toBe('none')
    expect(dialog() === null).toBe(true)
  })
})
