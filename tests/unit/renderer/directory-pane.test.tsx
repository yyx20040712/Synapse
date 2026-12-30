// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { DirectoryPane } from '../../../src/renderer/features/library/DirectoryPane'

it('目录开关在悬浮和聚焦时给出操作名；临时展开不丢原稿，编辑器的 Esc 不关闭目录', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const hint = () => document.querySelector('[role="tooltip"]')?.textContent
  const button = (name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
  try {
    act(() => root.render(
      <DirectoryPane onDrop={() => undefined} onDragOver={() => undefined}>
        <input aria-label="新文件夹名" />
      </DirectoryPane>
    ))
    const input = host.querySelector('input')!
    input.value = '径流研究'
    const close = button('收起目录')
    act(() => { close.dispatchEvent(new Event('pointerenter')) })
    expect(hint()).toBe('收起目录')
    act(() => { close.dispatchEvent(new Event('pointerleave')); close.focus() })
    expect(hint()).toBe('收起目录')
    act(() => close.click())
    expect(document.activeElement === button('展开目录')).toBe(true)
    expect(hint()).toBe('展开目录')
    act(() => button('展开目录').click())
    expect(hint()).toBeUndefined()
    act(() => { input.focus(); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(host.querySelector('nav')?.dataset.display).toBe('peek')
    expect(host.querySelector('input') === input).toBe(true)
    expect(input.value).toBe('径流研究')
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
