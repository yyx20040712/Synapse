// @vitest-environment jsdom
/**
 * [F-VISFB-65 回炉 R5] 编辑器门与内存残稿回收边界——LineageFloatingNotes 交互面、
 * 无挂载编辑器时的内存再水化/缺行新建、flushing 拒绝保稿、正常 blur 收口与空稿回收。
 * 原恢复冻结/available/defer 专属屏障随恢复域退役（[Task 4 T2]）；运行期拒绝
 * （flushing）仍不得消费残稿，创建被拒或未增行不消费、不误挂已有旁行。
 * createRoot/act 惯例。always-active。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  dbNote, FOLDER, FOLDER_B, snap,
  forwardSubmits,
  seedNote,
  setupEdgeScope,
  show,
  teardownEdgeScope
} from './w9-edge-scope-fixture'

import { makeApiStub } from '../../utils/api-client-mock'
import { makeFolderWorkBridge, CLEAN_FOLDER_WORK } from './local-entry-fixture'
import { checkDeparture, hasPendingNavigationWork } from '../../../src/renderer/app/folder-work'
import { dismissFolderNotice } from '../../../src/renderer/app/FolderNavigationNotice'
import { captureLineageEntries, clearLineageEntryUnfinalized } from '../../../src/renderer/features/lineage/lineage-closeout-port'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { noteDraftSnapshot, setNoteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null
let contentEl: HTMLDivElement | null = null

function mountNotes(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  contentEl = document.createElement('div')
  contentEl.className = 'tl-content'
  host.appendChild(contentEl)
  contentEl.getBoundingClientRect = () =>
    ({ left: 40, top: 20, right: 1040, bottom: 820, width: 1000, height: 800, x: 40, y: 20 }) as DOMRect
  Object.defineProperty(contentEl, 'offsetWidth', { value: 1000, configurable: true })
  Object.defineProperty(contentEl, 'offsetHeight', { value: 800, configurable: true })
  root = createRoot(host)
  act(() => {
    root?.render(<LineageFloatingNotes contentRef={{ current: contentEl }} />)
  })
}

const settle = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

beforeEach(async () => {
  vi.clearAllMocks()
  await setupEdgeScope()
  setNoteDraftSnapshot(null)
  seedNote('fn-1', '底稿', 100, 100)
  show()
  useLineageViewStore.setState({ mode: 'edit', focusSet: [], navCollapsed: false, navWidth: 208 })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  setNoteDraftSnapshot(null)
  host?.remove()
  root = null
  host = null
  contentEl = null
  teardownEdgeScope()
})

const openEditor = (): void => {
  act(() => {
    const note = document.querySelector('.tl-note') as HTMLElement
    note.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 150, clientY: 150 }))
  })
}

describe('内存残稿再水化（在场笔记／无行新建／旁行守卫）', () => {
  it('残留快照在场笔记：重挂载即再水化（textarea 重现正文）', async () => {
    act(() => {
      setNoteDraftSnapshot({ noteId: 'fn-1', text: '残留正文' })
    })
    mountNotes()
    await act(async () => {
      await settle()
    })
    const input = document.querySelector('.tl-note-input') as HTMLTextAreaElement
    expect(input).not.toBeNull()
    expect(input.value).toBe('残留正文')
  })

  it('残留快照死笔记 id：走新笔记草稿路径——内容入新建+编辑器', async () => {
    act(() => {
      setNoteDraftSnapshot({ noteId: 'gone-1', text: '孤儿正文' })
    })
    mountNotes()
    await act(async () => {
      await settle()
    })
    const notes = useLineageStore.getState().floatingNotes
    expect(notes.length).toBe(2) // createNewNote 新建（无再水化=0——红）
    expect(notes[notes.length - 1]!.content).toBe('孤儿正文')
    const input = document.querySelector('.tl-note-input') as HTMLTextAreaElement
    expect(input).not.toBeNull()
    expect(input.value).toBe('孤儿正文')
  })

  it('B-ADJ-1 格①：flushing+死 id+零既有笔记——快照保真不清（创建被拒不可消费）', async () => {
    act(() => {
      useLineageStore.setState({ floatingNotes: [], flushing: true })
      setNoteDraftSnapshot({ noteId: 'gone-1', text: '孤儿正文' })
    })
    mountNotes()
    await act(async () => {
      await settle()
    })
    expect(noteDraftSnapshot()).toEqual({ noteId: 'gone-1', text: '孤儿正文' }) // 消费即清=丢稿（红）
    expect(useLineageStore.getState().floatingNotes.length).toBe(0) // 未误建
    // 解除 flushing 后重建成立+消费
    await act(async () => {
      useLineageStore.setState({ flushing: false, floatingNotes: [...useLineageStore.getState().floatingNotes] })
      await settle()
    })
    const notes = useLineageStore.getState().floatingNotes
    expect(notes.length).toBe(1)
    expect(notes[0]!.content).toBe('孤儿正文')
    expect(noteDraftSnapshot()).toBeNull() // 重建成功且 draft==content——信号效应正确归零（非未收口态）
  })

  it('B-ADJ-1 格②：flushing+死 id+已有其他笔记——不开错编辑器且不新增行（不误挂旁行）', async () => {
    act(() => {
      useLineageStore.setState({ flushing: true })
      setNoteDraftSnapshot({ noteId: 'gone-1', text: '孤儿正文' })
    })
    mountNotes()
    await act(async () => {
      await settle()
    })
    expect(noteDraftSnapshot()).toEqual({ noteId: 'gone-1', text: '孤儿正文' }) // 保真（红）
    const input = document.querySelector('.tl-note-input') as HTMLTextAreaElement
    expect(input).toBeNull() // 不得把孤儿正文挂到 fn-1 编辑器（红——旧 .at(-1) 会开）
    expect(useLineageStore.getState().floatingNotes).toHaveLength(1)
    expect(useLineageStore.getState().floatingNotes[0]!.content).toBe('底稿') // fn-1 未被污染
  })
})

describe('k1-B1 残留分支甄别（正常收口不复活）+W-1 内存缺行残稿移交', () => {
  const typeText = async (input: HTMLTextAreaElement, text: string): Promise<void> => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await settle()
    })
  }
  const blurInput = async (input: HTMLTextAreaElement): Promise<void> => {
    await act(async () => {
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      await settle()
    })
  }

  it('正常 blur 收口：一次 blur 即关编辑器（不复活）+正文更新', async () => {
    mountNotes()
    openEditor()
    const input = document.querySelector('.tl-note-input') as HTMLTextAreaElement
    expect(input).not.toBeNull()
    await typeText(input, '新正文')
    await blurInput(input)
    expect(document.querySelector('.tl-note-input')).toBeNull() // 复活=红（B-1 主锚）
    expect(document.querySelector('.tl-note-text')!.textContent).toBe('新正文')
    await vi.waitFor(() => expect(dbNote('fn-1')?.content).toBe('新正文'))
    expect(forwardSubmits().map((c) => c.command)).toEqual(['floating-note-edit'])
  })

  it('空稿 blur 回收：笔记删除且无幻影重建', async () => {
    mountNotes()
    openEditor()
    const input = document.querySelector('.tl-note-input') as HTMLTextAreaElement
    await typeText(input, '')
    await blurInput(input)
    expect(useLineageStore.getState().floatingNotes.length).toBe(0) // 回收（幻影重建=1 红）
    expect(document.querySelector('.tl-note-input')).toBeNull()
    await vi.waitFor(() => expect(dbNote('fn-1')).toBeNull())
    expect(forwardSubmits().map((c) => c.command)).toEqual(['floating-note-remove']) // 真删除恰一次
  })

  it('W-1：非空内存缺行残稿消费撞 flushing 拒——移交快照保真（非静默丢）', async () => {
    act(() => {
      useLineageStore.setState({ flushing: true }) // beginUnit saving 拒窗
      setNoteDraftSnapshot({ noteId: 'gone-9', text: '计划稿' })
    })
    mountNotes()
    await act(async () => {
      await settle()
    })
    expect(useLineageStore.getState().floatingNotes.length).toBe(1) // 未建（fn-1 原有）
    expect(noteDraftSnapshot()).toEqual({ noteId: 'gone-9', text: '计划稿' }) // 移交承载（静默丢=null 红）
    act(() => {
      // 解除 saving 窗+轻推 notes 身份（flushing 非组件订阅面——真实链路 flush
      // 完结必动 store 触发重渲染，此处等价模拟该重渲染驱动效应重跑）
      const notes = useLineageStore.getState().floatingNotes
      useLineageStore.setState({ flushing: false, floatingNotes: [...notes] })
    })
    await act(async () => {
      await settle()
    })
    const notes = useLineageStore.getState().floatingNotes
    expect(notes.length).toBe(2) // 残留分支重试建立
    expect(notes[notes.length - 1]!.content).toBe('计划稿')
    const created = notes[notes.length - 1]!
    expect(useLineageStore.getState().queue).toHaveLength(1) // 恢复重放只入原普通队列
    await act(async () => {
      await useLineageStore.getState().save()
      await settle(24)
    })
    expect(dbNote(created.id)?.content).toBe('计划稿') // 重试建立经真实 IPC 落库
    expect(forwardSubmits()).toEqual([]) // recovery-replay 不冒作用户 W1 新建
    expect(useLineageStore.getState().undoStack).toHaveLength(0) // 恢复重放不入栈
  })
})

// [T6.2 D1] 缺行恢复走普通队列，不能用课题双侧或单独灰点代替实际写入。
it('非空残稿按新 id 真实补写：双侧为空仍拦；旧修订不能放行，确认本次修订后直入', async () => {
  const ctx = { workspaceId: 'default', generation: snap().currentGeneration, folderId: FOLDER, folderEpoch: 0 }
  const query = vi.fn(makeFolderWorkBridge(ctx, CLEAN_FOLDER_WORK, (id) => id === FOLDER_B))
  makeApiStub({ workspaces: { folderWork: query } })
  const check = () => checkDeparture(ctx, { targetFolderId: FOLDER_B }, () => true, true)
  const capture = () => {
    const entry = captureLineageEntries().find((e) => e.folderId === FOLDER)
    if (!entry) throw new Error('原图未挂载')
    return entry
  }
  try {
    const before = capture()
    expect(await check()).toBe('enter')
    setNoteDraftSnapshot({ noteId: 'gone-note', text: '重建的内容' })
    mountNotes()
    await act(async () => {
      await settle()
      await useLineageStore.getState().save()
      await settle(24)
    })
    const created = useLineageStore.getState().floatingNotes.find((n) => n.content === '重建的内容')
    if (!created) throw new Error('重建行缺失')
    expect(created.id).not.toBe('gone-note')
    expect(dbNote(created.id)?.content).toBe('重建的内容')
    expect(forwardSubmits()).toEqual([])
    expect([snap().past.length, snap().future.length]).toEqual([0, 0])
    expect(hasPendingNavigationWork()).toBe(false)
    expect(clearLineageEntryUnfinalized(before)).toBe(false)
    expect(await check()).toBe('blocked')
    expect(query).toHaveBeenCalledTimes(2)
    dismissFolderNotice()
    expect(await check()).toBe('blocked')
    await act(async () => { expect(clearLineageEntryUnfinalized(capture())).toBe(true) })
    expect(await check()).toBe('enter')
    expect(dbNote(created.id)?.content).toBe('重建的内容')
  } finally { dismissFolderNotice() }
})
