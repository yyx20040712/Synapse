// @vitest-environment jsdom
/**
 * [T6.3/F-FOLDERFLOW-01] shared/ui/Dialog 键盘真模态边界定向（modal-before.log
 * 实证最短链：删除弹窗开着 Tab 到背后夹行 Enter，背景已换夹而弹窗仍在——
 * 原生遮罩只拦鼠标）。标量断言：
 * ①打开即落焦卡面（不默认聚焦任何按钮=危险操作不获焦点）；
 * ②Tab/Shift+Tab 卡内环绕，不落到弹窗背后元素；
 * ③嵌套弹窗仅最上层响应 Esc（下层不随同关闭）；
 * ④嵌套期 Tab 圈禁由最上层承担（圈禁不落到外层卡）；
 * ⑤关闭恢复打开前焦点；IME 组词期 Esc 照旧不关（F-FOLDER-02·T1 保留）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { Dialog } from '../../../src/renderer/shared/ui/Dialog'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null

async function renderTree(node: ReactNode): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(node)
  })
}

async function rerenderTree(node: ReactNode): Promise<void> {
  await act(async () => {
    root?.render(node)
  })
}

afterEach(async () => {
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
})

/** 第 idx 张卡面（DOM 序=挂载序；单卡用 0） */
function cardAt(idx: number): HTMLElement {
  const cards = [...(host?.querySelectorAll<HTMLElement>('[role="dialog"]') ?? [])]
  expect(cards.length, `至少 ${idx + 1} 张卡在场`).toBeGreaterThan(idx)
  return cards[idx]!
}

function buttonIn(card: HTMLElement, label: string): HTMLElement {
  const btn = [...card.querySelectorAll<HTMLElement>('button')].find(
    (b) => (b.textContent ?? '').trim() === label || b.getAttribute('aria-label') === label
  )
  expect(btn != null, `按钮存在：${label}`).toBe(true)
  return btn!
}

function press(key: string, init: KeyboardEventInit = {}): void {
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  document.dispatchEvent(ev)
}

describe('T6.3 Dialog 键盘真模态边界', () => {
  it('打开即落焦卡面，不默认聚焦危险操作', async () => {
    await renderTree(
      <Dialog
        open
        title="删除文献？"
        onClose={() => undefined}
        actions={
          <>
            <button type="button">取消</button>
            <button type="button">删除文献</button>
          </>
        }
      >
        <p>该文献有 3 条连线。</p>
      </Dialog>
    )
    const card = cardAt(0)
    expect(document.activeElement === card, '初始落焦=卡面').toBe(true)
    expect(document.activeElement === buttonIn(card, '删除文献'), '不默认聚焦危险钮').toBe(false)
  })

  it('Tab/Shift+Tab 卡内环绕，不落到弹窗背后元素', async () => {
    await renderTree(
      <div>
        <input data-testid="bg" aria-label="背后输入" />
        <Dialog
          open
          title="删除文献？"
          onClose={() => undefined}
          actions={
            <>
              <button type="button">取消</button>
              <button type="button">删除文献</button>
            </>
          }
        >
          <p>正文</p>
        </Dialog>
      </div>
    )
    const card = cardAt(0)
    const bg = host!.querySelector<HTMLElement>('[data-testid="bg"]')
    expect(bg != null).toBe(true)
    const danger = buttonIn(card, '删除文献')
    danger.focus()
    press('Tab')
    expect(document.activeElement === buttonIn(card, '关闭对话框'), '末钮 Tab→首钮（X 关闭钮）').toBe(true)
    expect(document.activeElement?.getAttribute('data-testid'), 'Tab 不落背后输入').toBeNull()
    buttonIn(card, '关闭对话框').focus()
    press('Tab', { shiftKey: true })
    expect(document.activeElement === danger, '首钮 Shift+Tab→末钮').toBe(true)
    expect(document.activeElement?.getAttribute('data-testid'), 'Shift+Tab 不落背后输入').toBeNull()
  })

  it('嵌套弹窗仅最上层响应 Esc；上层关闭后下层恢复响应', async () => {
    const outerClose = vi.fn()
    const innerClose = vi.fn()
    const tree = (innerOpen: boolean): ReactNode => (
      <div>
        <Dialog open title="外层" onClose={outerClose}>
          <p>外层正文</p>
        </Dialog>
        <Dialog open={innerOpen} title="内层" onClose={innerClose}>
          <p>内层正文</p>
        </Dialog>
      </div>
    )
    await renderTree(tree(true))
    press('Escape')
    expect(innerClose, '最上层（后挂）响应 Esc').toHaveBeenCalledTimes(1)
    expect(outerClose, '下层不随同一次 Esc 关闭').not.toHaveBeenCalled()
    await rerenderTree(tree(false))
    press('Escape')
    expect(outerClose, '上层关闭后 Esc 落到下层').toHaveBeenCalledTimes(1)
  })

  it('嵌套期 Tab 圈禁由最上层承担（圈禁不落到外层卡）', async () => {
    const tree = (): ReactNode => (
      <div>
        <Dialog
          open
          title="外层"
          onClose={() => undefined}
          actions={
            <>
              <button type="button">外层甲</button>
              <button type="button">外层乙</button>
            </>
          }
        >
          <p>外层正文</p>
        </Dialog>
        <Dialog
          open
          title="内层"
          onClose={() => undefined}
          actions={
            <>
              <button type="button">内层甲</button>
              <button type="button">内层乙</button>
            </>
          }
        >
          <p>内层正文</p>
        </Dialog>
      </div>
    )
    await renderTree(tree())
    const outer = cardAt(0)
    const inner = cardAt(1)
    buttonIn(inner, '内层乙').focus()
    press('Tab')
    expect(document.activeElement === buttonIn(inner, '关闭对话框'), '内层末钮 Tab→内层首钮（X）').toBe(true)
    expect(
      [buttonIn(outer, '外层甲'), buttonIn(outer, '外层乙'), buttonIn(outer, '关闭对话框')].some((button) => button === document.activeElement),
      '圈禁不落到外层卡'
    ).toBe(false)
    buttonIn(inner, '关闭对话框').focus()
    press('Tab', { shiftKey: true })
    expect(document.activeElement === buttonIn(inner, '内层乙'), '内层首钮 Shift+Tab→内层末钮').toBe(true)
  })

  it('非顶层关闭不夺仍开着的最上层弹窗焦点', async () => {
    const tree = (outerOpen: boolean, innerOpen: boolean): ReactNode => (
      <div>
        <button type="button" data-testid="trigger">
          发起
        </button>
        <Dialog open={outerOpen} title="外层" onClose={() => undefined}>
          <p>外层正文</p>
        </Dialog>
        <Dialog open={innerOpen} title="内层" onClose={() => undefined}>
          <p>内层正文</p>
        </Dialog>
      </div>
    )
    await renderTree(tree(false, false))
    const trigger = host!.querySelector<HTMLElement>('[data-testid="trigger"]')!
    trigger.focus()
    expect(document.activeElement === trigger).toBe(true)
    await rerenderTree(tree(true, false))
    await rerenderTree(tree(true, true))
    const inner = cardAt(1)
    expect(document.activeElement === inner, '最上层（内层）持焦').toBe(true)
    await rerenderTree(tree(false, true))
    expect(document.activeElement === inner, '外层（非顶层）关闭焦点留在内层').toBe(true)
  })

  it('关闭恢复打开前焦点；IME 组词期 Esc 不关（保留面）', async () => {
    const close = vi.fn()
    const tree = (open: boolean): ReactNode => (
      <div>
        <button type="button" data-testid="trigger">
          发起删除
        </button>
        <Dialog
          open={open}
          title="删除文献？"
          onClose={close}
          actions={
            <>
              <button type="button">取消</button>
              <button type="button">删除文献</button>
            </>
          }
        >
          <p>正文</p>
        </Dialog>
      </div>
    )
    await renderTree(tree(false))
    const trigger = host!.querySelector<HTMLElement>('[data-testid="trigger"]')
    expect(trigger != null).toBe(true)
    trigger!.focus()
    await rerenderTree(tree(true))
    expect(document.activeElement === cardAt(0), '打开落焦卡面').toBe(true)
    await rerenderTree(tree(false))
    expect(document.activeElement === trigger, '关闭恢复打开前焦点').toBe(true)
    await rerenderTree(tree(true))
    expect(document.activeElement === cardAt(0), '再开落焦卡面').toBe(true)
    const composingEsc = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true
    })
    Object.defineProperty(composingEsc, 'isComposing', { value: true })
    document.dispatchEvent(composingEsc)
    expect(close, 'IME 组词期 Esc 不关闭').not.toHaveBeenCalled()
    press('Escape')
    expect(close, '非组词期 Esc 关闭（原行为零变）').toHaveBeenCalledTimes(1)
  })
})
