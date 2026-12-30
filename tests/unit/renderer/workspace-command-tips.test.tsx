// @vitest-environment jsdom
/**
 * [Task 8 / R20–R22 · V08] 顶部命令钮与标签灰点的名称、真实可见提示和快捷键范围。
 * 只经现有入口观察：ReaderToolbar（保存本篇｜撤销｜重做）、LineageToolbar（原保存
 * 槽＝定稿当前文件夹｜撤销｜重做）、TabBar 灰点、图页 Ctrl+S。挂载与取元素夹具=
 * workspace-command-tips-fixture（先 import 夹具、后 import 被测模块）。
 *
 * 提示合约（R20「鼠标悬浮或键盘聚焦给出名称和有效快捷键」）：
 * - 悬浮或聚焦时文档中有真实渲染的 role=tooltip：文本可见（不是 sr-only、不带
 *   aria-hidden、不是 visibility:hidden），位于触发它的工具栏子树之外（不裁剪）。
 * - 同一时刻只有一个提示：后触发的取代先触发的（鼠标停在撤销上再用键盘聚焦
 *   重做，只剩重做）。鼠标仍停在钮上时失焦，提示回到悬停提示。
 * - 提示文字不进入按钮 textContent；按钮原有 title、aria-label、sr-only 不变；
 *   鼠标悬停在禁用钮上同样可见。
 * - 快捷键按真实入口列：撤销 Ctrl+Z；重做 Ctrl+Y 与 Ctrl+Shift+Z；保存本篇
 *   Ctrl+S；定稿只在图页有 Ctrl+S。
 *
 * 图页在途指示：普通保存在途 spinner 名「保存中」且不禁用；文件夹定稿在途
 * spinner 名「定稿中」且禁用——两种在途各自具名。
 *
 * 图 Ctrl+S 合约：已被其他监听消费的事件与组词期（事件 isComposing，或编辑宿主
 * 登记为组词中）不触发定稿；其余仍到达定稿协调器。
 *
 * [RW4/D8] 图页定稿图形＝前后错位双软盘（四条真实轮廓，与保存本篇的单软盘不
 * 共用路径）；通知、按下、冻结、组词与快捷键的正控由夹具发布的真实图修改工作
 * （savedOutsideHistory）承载，初空原生禁用不在本件（v08h-finalize-toolbar-empty）。
 */
import {
  cleanupTipsWorld, ctrlS, el, enter, leave, mountLineage, mountReader, mountShortcut, mountTabs,
  onlyTipText, resetTipsWorld, tips, view
} from './workspace-command-tips-fixture'

import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FolderNavigationNotice, showFolderNotice } from '../../../src/renderer/app/FolderNavigationNotice'
import * as coordinator from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { setTopicFinalizeView } from '../../../src/renderer/app/topic-finalize/result-store'
import * as folderNavigation from '../../../src/renderer/app/folder-navigation'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import { observeNavigationInput } from '../../../src/renderer/shared/navigation-input'
import { ICON_SAVE } from '../../../src/renderer/shared/icons'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { installCommandFolder } from './folder-command-fixture'

beforeEach(() => {
  resetTipsWorld()
})

afterEach(async () => {
  await cleanupTipsWorld()
})

describe('V08 阅读器命令栏：保存本篇｜撤销｜重做', () => {
  it('保存本篇以 title、aria-label、sr-only 三处同名承载；命令栏顺序保存本篇｜撤销｜重做，不含文件夹定稿钮', async () => {
    await mountReader()
    const save = el<HTMLButtonElement>('[data-testid="reader-toolbar-save"]')
    expect(save.getAttribute('title')).toBe('保存本篇')
    expect(save.getAttribute('aria-label')).toBe('保存本篇')
    expect(save.querySelector('span.sr-only')?.textContent).toBe('保存本篇')
    const commands = [...view().querySelectorAll('[data-testid="reader-toolbar-save"], [data-testid="reader-toolbar-undo"], [data-testid="reader-toolbar-redo"]')]
    expect(commands.map((node) => node.getAttribute('data-testid'))).toEqual([
      'reader-toolbar-save', 'reader-toolbar-undo', 'reader-toolbar-redo'
    ])
    expect(view().querySelector('[data-testid="folder-finalize"]'), '阅读器命令栏不挂文件夹定稿钮（由顶部公共栏承载）').toBeNull()
  })

  it('鼠标悬停禁用的保存本篇：真实提示含名称与 Ctrl+S，位于工具栏之外；移开后消失；提示字不进按钮', async () => {
    await mountReader()
    const save = el<HTMLButtonElement>('[data-testid="reader-toolbar-save"]')
    expect(save.disabled, '未修改时保存本篇禁用').toBe(true)
    enter(save)
    const all = tips()
    expect(all.length).toBe(1)
    const tip = all[0]!
    expect(tip.textContent).toContain('保存本篇')
    expect(tip.textContent).toContain('Ctrl+S')
    expect([tip.classList.contains('sr-only'), tip.getAttribute('aria-hidden'), tip.style.visibility, view().contains(tip),
      tip.parentElement === document.body], '可见文本、不带 aria-hidden、已定位、在工具栏子树之外').toEqual([false, null, '', false, true])
    expect(save.textContent).not.toContain('Ctrl+S')
    leave(save)
    expect(tips().length).toBe(0)
  })

  it('键盘聚焦保存本篇显示提示；鼠标仍在钮上时失焦保留悬停提示，移开后消失', async () => {
    await mountReader()
    act(() => {
      useReaderStore.getState().markTabUnfinalized('p-tips')
    })
    const save = el<HTMLButtonElement>('[data-testid="reader-toolbar-save"]')
    expect(save.disabled).toBe(false)
    act(() => {
      save.focus()
    })
    expect(onlyTipText()).toContain('保存本篇')
    act(() => {
      save.blur()
    })
    expect(tips().length, '失焦后提示消失').toBe(0)
    enter(save)
    act(() => {
      save.focus()
    })
    expect(onlyTipText()).toContain('保存本篇')
    act(() => {
      save.blur()
    })
    expect(onlyTipText(), '鼠标仍在钮上：回到悬停提示').toContain('保存本篇')
    leave(save)
    expect(tips().length).toBe(0)
  })

  it('撤销提示列 Ctrl+Z，重做提示列 Ctrl+Y 与 Ctrl+Shift+Z；后触发的提示取代先触发的，离开不误收别的提示', async () => {
    await mountReader()
    act(() => {
      useReaderStore.getState().markTabUnfinalized('p-tips')
    })
    const save = el<HTMLButtonElement>('[data-testid="reader-toolbar-save"]')
    const undo = el<HTMLButtonElement>('[data-testid="reader-toolbar-undo"]')
    const redo = el<HTMLButtonElement>('[data-testid="reader-toolbar-redo"]')
    expect(undo.getAttribute('aria-label')).toBe('撤销')
    expect(redo.getAttribute('aria-label')).toBe('重做')
    expect(undo.disabled, '无课题顶时撤销禁用——禁用钮同样有提示').toBe(true)
    enter(undo)
    expect(onlyTipText()).toContain('撤销')
    expect(onlyTipText()).toContain('Ctrl+Z')
    enter(redo)
    const text = onlyTipText()
    expect(text).toContain('重做')
    expect(text).toContain('Ctrl+Y')
    expect(text).toContain('Ctrl+Shift+Z')
    expect(text).not.toContain('Ctrl+Z')
    leave(undo)
    expect(onlyTipText(), '鼠标离开撤销不收起重做的提示').toContain('Ctrl+Y')
    act(() => {
      save.focus()
    })
    expect(onlyTipText(), '键盘聚焦保存本篇取代重做的提示').toContain('保存本篇')
    leave(redo)
    expect(onlyTipText(), '鼠标离开重做不收起保存本篇的聚焦提示').toContain('保存本篇')
  })

  it('文件夹定稿进行中保存本篇禁用，结束后恢复', async () => {
    await mountReader()
    act(() => {
      useReaderStore.getState().markTabUnfinalized('p-tips')
    })
    const save = el<HTMLButtonElement>('[data-testid="reader-toolbar-save"]')
    expect(save.disabled).toBe(false)
    act(() => {
      setTopicFinalizeView({ kind: 'busy' })
    })
    expect(save.disabled).toBe(true)
    act(() => {
      setTopicFinalizeView({ kind: 'idle' })
    })
    expect(save.disabled).toBe(false)
  })
})

describe('V08 脉络图：原保存槽＝定稿当前文件夹', () => {
  it('提示含名称、Ctrl+S 与清撤重说明，位于工具栏之外；按钮文字与 title 不变', async () => {
    await mountLineage()
    const save = el<HTMLButtonElement>('[data-testid="lineage-save-btn"]')
    enter(save)
    const all = tips()
    expect(all.length).toBe(1)
    expect(all[0]?.textContent).toContain('定稿当前文件夹')
    expect(all[0]?.textContent).toContain('Ctrl+S')
    expect(all[0]?.textContent).toContain('清空当前文件夹的撤销和重做')
    expect(view().contains(all[0]!)).toBe(false)
    expect(all[0]?.style.visibility).not.toBe('hidden')
    expect(save.textContent).toBe('定稿当前文件夹')
    expect(save.getAttribute('title')).toBe('定稿当前文件夹')
    leave(save)
    expect(tips().length).toBe(0)
  })

  it('图标是前后错位的双软盘：四条真实轮廓、描边无填充宽 1.8（可见属性可经共同组定义），与保存本篇的单软盘不共用任何路径；名称与清撤重说明不变', async () => {
    await mountLineage()
    const glyph = el('[data-testid="lineage-save-btn"] svg')
    expect(glyph.getAttribute('aria-hidden')).toBe('true')
    const paths = [...glyph.querySelectorAll('path')]
    const mine = paths.map((path) => path.getAttribute('d') ?? '')
    // [D8] 定稿＝叠放双软盘：后盘、前盘盒身、标签与快门四条轮廓缺一不可
    expect([...mine].sort(), '四条真实轮廓').toEqual([
      'M2 6h12l4 4v12H2Z', 'M6 22v-7h8v7', 'M6 6V2h12l4 4v12h-4', 'M6 6v5h7V6'
    ].sort())
    /** 可见描边属性沿祖先解析（路径自身或共同 <g>/svg 上定义均可——任一路径继承后可见）。 */
    const attrOf = (path: Element, name: string): string | null => {
      for (let node: Element | null = path; node !== null; node = node.parentElement) {
        const value = node.getAttribute(name)
        if (value !== null) return value
        if (node === glyph) break
      }
      return null
    }
    for (const path of paths) {
      expect([attrOf(path, 'fill'), attrOf(path, 'stroke'), attrOf(path, 'stroke-width')],
        '描边＝currentColor、无填充、宽 1.8（允许在共同组上定义）').toEqual(['none', 'currentColor', '1.8'])
    }
    // 与「保存本篇」的单软盘（ICON_SAVE）不共用任何路径，也不用其矩形盒身
    const floppy = (ICON_SAVE.props as { children: JSX.Element[] }).children
      .map((node) => (node.type === 'rect' ? null : node.props.d as string))
      .filter((d): d is string => d !== null)
    expect(mine.some((d) => floppy.includes(d))).toBe(false)
    expect(glyph.querySelector('rect') === null, '定稿双软盘不用单软盘的矩形盒身').toBe(true)
    // 名称与范围说明不随图形改变（D8：同窗两种保存仅凭轮廓区分，不靠文案补辨识）
    const save = el<HTMLButtonElement>('[data-testid="lineage-save-btn"]')
    expect(save.getAttribute('title')).toBe('定稿当前文件夹')
    expect(save.getAttribute('aria-label')).toBe('定稿当前文件夹')
    const descId = save.getAttribute('aria-describedby')
    expect(descId !== null, '清撤重说明可发现（aria-describedby）').toBe(true)
    expect(document.getElementById(descId!)?.textContent).toContain('清空当前文件夹的撤销和重做')
  })

  it('阅读器保存本篇仍是单软盘：ICON_SAVE 路径与矩形盒身原样，不随定稿双软盘改变', async () => {
    await mountReader()
    const glyph = el('[data-testid="reader-toolbar-save"] svg')
    const floppy = (ICON_SAVE.props as { children: JSX.Element[] }).children
      .map((node) => (node.type === 'rect' ? null : node.props.d as string))
      .filter((d): d is string => d !== null)
    expect([...glyph.querySelectorAll('path')].map((path) => path.getAttribute('d') ?? '').sort())
      .toEqual([...floppy].sort())
    expect(glyph.querySelector('rect') !== null, '单软盘保留矩形盒身').toBe(true)
  })

  it('撤销与重做提示列快捷键；原 title、aria-label 与 sr-only 保留', async () => {
    await mountLineage()
    const undo = el<HTMLButtonElement>('[data-testid="lineage-undo"]')
    const redo = el<HTMLButtonElement>('[data-testid="lineage-redo"]')
    expect(undo.getAttribute('title')).toBe('撤销（Ctrl+Z）')
    expect(undo.getAttribute('aria-label')).toBe('撤销（Ctrl+Z）')
    expect(undo.textContent).toBe('撤销')
    enter(undo)
    expect(onlyTipText()).toContain('Ctrl+Z')
    leave(undo)
    enter(redo)
    const text = onlyTipText()
    expect(text).toContain('Ctrl+Y')
    expect(text).toContain('Ctrl+Shift+Z')
    expect(redo.textContent).toBe('重做')
  })

  it('点击＝定稿协调器恰一次；已挂起的文件夹切换通知收起；不重提被拒的切换目标', async () => {
    installCommandFolder('default', 'tips:1', '__main__')
    const run = vi.spyOn(coordinator, 'runTopicGlobalFinalize').mockResolvedValue({ outcome: 'busy' })
    const navigate = vi.spyOn(folderNavigation, 'requestFolderNavigation')
    await mountLineage(<FolderNavigationNotice />)
    act(() => {
      showFolderNotice('__main__', false)
    })
    expect(view().querySelector('[data-testid="folder-navigation-notice"]')).not.toBeNull()
    const save = el<HTMLButtonElement>('[data-testid="lineage-save-btn"]')
    expect(save.disabled).toBe(false)
    await act(async () => {
      save.click()
      await Promise.resolve()
    })
    expect(run).toHaveBeenCalledTimes(1)
    expect(view().querySelector('[data-testid="folder-navigation-notice"]'), '接受定稿时收起切换通知').toBeNull()
    expect(navigate).not.toHaveBeenCalled()
    expect(useLibraryStore.getState().pendingFolderId).toBeNull()
  })

  it('鼠标按下不转移焦点（避免编辑器失焦抢先改变后续点击的可用性）', async () => {
    installCommandFolder('default', 'tips:1', '__main__')
    await mountLineage()
    const editor = document.createElement('textarea')
    document.body.appendChild(editor)
    editor.focus()
    try {
      // [RW4] 前提生效的验证：禁用钮不派发鼠标事件，须先证主钮因真实图修改工作可用
      expect(el<HTMLButtonElement>('[data-testid="lineage-save-btn"]').disabled, '有图修改工作：主钮可用').toBe(false)
      const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      act(() => {
        el('[data-testid="lineage-save-btn"]').dispatchEvent(press)
      })
      expect(press.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(editor)
    } finally {
      editor.remove()
    }
  })

  it('切换文件夹期间、退出冻结、定稿在途均禁用；定稿在途带 aria-busy 与「定稿中」spinner；组词期点击不发起定稿', async () => {
    installCommandFolder('default', 'tips:1', '__main__')
    const run = vi.spyOn(coordinator, 'runTopicGlobalFinalize').mockResolvedValue({ outcome: 'busy' })
    await mountLineage()
    const save = el<HTMLButtonElement>('[data-testid="lineage-save-btn"]')
    expect(save.disabled).toBe(false)
    act(() => {
      useLibraryStore.setState({ pendingFolderId: 'other' })
    })
    expect(save.disabled, '切换文件夹期间禁用').toBe(true)
    act(() => {
      useLibraryStore.setState({ pendingFolderId: null })
      setQuitClosing(true)
    })
    expect(save.disabled, '退出冻结禁用').toBe(true)
    act(() => {
      setQuitClosing(false)
      setTopicFinalizeView({ kind: 'busy' })
    })
    expect([save.disabled, save.getAttribute('aria-busy'), save.querySelector('.spinner')?.getAttribute('aria-label')])
      .toEqual([true, 'true', '定稿中'])
    act(() => {
      setTopicFinalizeView({ kind: 'idle' })
    })
    expect(save.disabled).toBe(false)
    const stopComposing = observeNavigationInput(() => 'composing')
    try {
      await act(async () => {
        save.click()
        await Promise.resolve()
      })
      expect(run, '组词期不发起定稿').not.toHaveBeenCalled()
    } finally {
      stopComposing()
    }
    await act(async () => {
      save.click()
      await Promise.resolve()
    })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('普通保存在途：spinner 名「保存中」，可见但不禁用（只有定稿在途或冻结才禁用）', async () => {
    installCommandFolder('default', 'tips:1', '__main__')
    await mountLineage()
    act(() => {
      useLineageStore.setState({ saveStatus: 'saving', flushing: true, inflight: { kind: 'write' } })
    })
    const save = el<HTMLButtonElement>('[data-testid="lineage-save-btn"]')
    expect([save.querySelector('.spinner') !== null, save.disabled, save.querySelector('.spinner')?.getAttribute('aria-label')])
      .toEqual([true, false, '保存中'])
  })
})

describe('V08 标签灰点提示', () => {
  const HINT = '本篇有新修改，尚未主动确认。'

  it('悬停灰点显示真实提示；灰点的 title、aria-label、testid 与样式类保留', async () => {
    await mountTabs()
    const dot = el('[data-testid="tab-dirty-dot"]')
    expect(dot.getAttribute('title')).toBe(HINT)
    expect(dot.getAttribute('aria-label')).toBe(HINT)
    expect(dot.classList.contains('rdr-dirty-dot')).toBe(true)
    enter(dot)
    expect(onlyTipText()).toContain(HINT)
    expect(view().contains(tips()[0]!)).toBe(false)
    leave(dot)
    expect(tips().length).toBe(0)
  })

  it('键盘聚焦有灰点的标签显示提示，移到无灰点的标签后消失', async () => {
    await mountTabs()
    const [dotted, clean] = [...view().querySelectorAll<HTMLElement>('[role="tab"]')]
    act(() => {
      dotted?.focus()
    })
    expect(onlyTipText()).toContain(HINT)
    act(() => {
      clean?.focus()
    })
    expect(tips().length).toBe(0)
  })
})

describe('图页 Ctrl+S：已消费与组词期不触发', () => {
  beforeEach(async () => {
    await mountShortcut()
  })

  it('已被其他监听消费的 Ctrl+S 不触发定稿', async () => {
    const run = vi.spyOn(coordinator, 'runTopicGlobalFinalize').mockResolvedValue({ outcome: 'busy' })
    const consumed = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true })
    consumed.preventDefault()
    await act(async () => {
      document.body.dispatchEvent(consumed)
    })
    expect(run).not.toHaveBeenCalled()
    expect(ctrlS().defaultPrevented, '未被消费的同一键仍由图页接管').toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('组词期的 Ctrl+S 不触发定稿也不拦截', async () => {
    const run = vi.spyOn(coordinator, 'runTopicGlobalFinalize').mockResolvedValue({ outcome: 'busy' })
    expect(ctrlS({ isComposing: true }).defaultPrevented).toBe(false)
    expect(run).not.toHaveBeenCalled()
  })

  it('编辑宿主登记为组词中时不触发；组词结束后同键恢复为一次定稿', async () => {
    const run = vi.spyOn(coordinator, 'runTopicGlobalFinalize').mockResolvedValue({ outcome: 'busy' })
    const stopComposing = observeNavigationInput(() => 'composing')
    try {
      ctrlS()
      expect(run).not.toHaveBeenCalled()
    } finally {
      stopComposing()
    }
    ctrlS()
    expect(run).toHaveBeenCalledTimes(1)
  })
})
