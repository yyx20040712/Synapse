// @vitest-environment jsdom
/**
 * [F-VISFB-65 U6 / Task 4 T2 迁移] 原恢复副本集成（write-queue+store+note-draft+
 * scheduler 真接线）随磁盘恢复域退役；保留「草稿四态」中 commit 收口清快照的独立
 * 业务义务，并改用运行期交接与普通写链/真实 SQLite 验证：
 * - 先交接后清原稿：写链乐观落地时快照仍在，句柄接纳后才清原稿；
 * - 无重复提交：重复收口零新增提交；
 * - 旁图/新稿保护：在途续写独立驻稿，旧成功不清新稿，旁图行不被写入；
 * - 真库与提交次数：每笔落库恰一次、正文与归属可核。
 * 原载荷/释放/恢复载入/去重计划/stash/接管/退避/旧确认条序列随专用入口退役。
 * always-active。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  dbNote,
  FOLDER,
  FOLDER_B,
  forwardSubmits,
  holdMain,
  releaseMain,
  seedNote,
  setupEdgeScope,
  show,
  teardownEdgeScope
} from './w9-edge-scope-fixture'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { fireLineageNoteCommit, fireLineageNoteIdleCommit, noteDraftSnapshot, setNoteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLDivElement

beforeEach(async () => {
  vi.clearAllMocks()
  await setupEdgeScope()
  seedNote('fn-1', '旧稿')
  show()
  host = document.createElement('div')
  host.className = 'tl-content'
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root.render(<LineageFloatingNotes contentRef={{ current: host }} />)
    useLineageViewStore.setState({ mode: 'edit', tool: 'select', zoom: 1 })
  })
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  host.remove()
  setNoteDraftSnapshot(null)
  teardownEdgeScope()
})

const noteEl = (id: string): HTMLElement => host.querySelector<HTMLElement>(`.tl-note[data-note-id="${id}"]`)!
const textareaOf = (id: string): HTMLTextAreaElement | null => noteEl(id).querySelector('textarea')
const openNote = async (id: string): Promise<void> => {
  await act(async () => {
    noteEl(id).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 150 }))
  })
}
const typeIn = async (id: string, value: string): Promise<void> => {
  const ta = textareaOf(id)
  if (ta === null) throw new Error('笔记编辑器不在场')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('草稿四态：commit 收口与运行期交接（INV-164）', () => {
  it('commit 收口清快照：先交接后清原稿，无重复提交（运行期交接+真库）', async () => {
    await openNote('fn-1')
    await typeIn('fn-1', '新稿')
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-1', text: '新稿' })
    let snapshotAtHandoff: unknown = null
    const unsub = useLineageStore.subscribe((s, prev) => {
      if (s.floatingNotes !== prev.floatingNotes &&
        s.floatingNotes.find((n) => n.id === 'fn-1')?.content === '新稿') {
        snapshotAtHandoff = noteDraftSnapshot()
      }
    })
    let write: Promise<boolean> | null = null
    act(() => {
      fireLineageNoteCommit()
      write = useLineageStore.getState().awaitForwardWrite()
    })
    unsub()
    expect(snapshotAtHandoff, '交接先于清原稿：写链乐观落地时快照仍在').toEqual({ noteId: 'fn-1', text: '新稿' })
    expect(noteDraftSnapshot(), '句柄接纳后清原稿').toBeNull()
    await act(async () => { await write! })
    expect(dbNote('fn-1')?.content).toBe('新稿')
    expect(forwardSubmits()).toHaveLength(1)
    // 已交接稿件已清：再次收口零新增提交
    await act(async () => {
      fireLineageNoteCommit()
      await Promise.resolve()
    })
    expect(forwardSubmits()).toHaveLength(1)
    expect(dbNote('fn-1')?.content).toBe('新稿')
    expect(noteDraftSnapshot()).toBeNull()
  })

  it('旁图/新稿保护：在途续写独立驻稿，旧成功不清新稿且旁图零写', async () => {
    seedNote('sentinel', '异图正文', 90, 80, FOLDER_B)
    await openNote('fn-1')
    await typeIn('fn-1', '甲稿')
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-1', text: '甲稿' })
    holdMain()
    try {
      await act(async () => { expect(fireLineageNoteIdleCommit()).toBe(true) })
      await vi.waitFor(() => expect(forwardSubmits()).toHaveLength(1))
      expect(useLineageStore.getState().forwardWrite?.kind).toBe('pending')
      await typeIn('fn-1', '甲稿续写')
      expect(noteDraftSnapshot(), '在途续写独立存在').toEqual({ noteId: 'fn-1', text: '甲稿续写' })
    } finally {
      releaseMain()
    }
    await act(async () => { await useLineageStore.getState().awaitForwardWrite() })
    expect(dbNote('fn-1')?.content).toBe('甲稿')
    expect(dbNote('fn-1')?.folderId).toBe(FOLDER)
    expect(noteDraftSnapshot(), '旧成功不清新稿').toEqual({ noteId: 'fn-1', text: '甲稿续写' })
    expect(textareaOf('fn-1')?.value).toBe('甲稿续写')
    expect(dbNote('sentinel')).toMatchObject({ folderId: FOLDER_B, content: '异图正文' })
    // 续写经本人再次交接落库；每笔恰一次
    await act(async () => {
      const ta = textareaOf('fn-1')
      if (ta === null) throw new Error('续写编辑器不在场')
      ta.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      await useLineageStore.getState().awaitForwardWrite()
    })
    expect(forwardSubmits().map((s) => (s.forward as { content: string }).content)).toEqual(['甲稿', '甲稿续写'])
    expect(dbNote('fn-1')?.content).toBe('甲稿续写')
    expect(noteDraftSnapshot()).toBeNull()
    expect(dbNote('sentinel')?.content).toBe('异图正文')
  })
})
