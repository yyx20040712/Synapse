// @vitest-environment jsdom
/**
 * [F-VISFB-65 回炉轮2 Z2] 冻结期收口/卸载清态丢草稿——fireLineageNoteCommit
 * 挂退出冻结门：冻结期同步句柄正常返回也不得清 pending+快照（草稿保真不静默丢）；
 * 解冻后可收口。always-active。
 * [Task 4 T2] 恢复冻结门随恢复域退役；本件改用真实退出门（quit-closing-gate）验证
 * 拒绝不清、取消冻结后再次交接才清。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import {
  fireLineageNoteCommit,
  noteDraftPending,
  noteDraftSnapshot,
  registerNoteDraftFlush,
  setNoteDraftPending,
  setNoteDraftSnapshot,
  unregisterNoteDraftFlush
} from '../../../src/renderer/features/lineage/lineage-note-draft'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'

beforeEach(() => {
  vi.clearAllMocks()
  setQuitClosing(false)
  setNoteDraftSnapshot(null)
  // 保持冻结用例的基础会话（本件直接驱动注册族，不挂编辑器组件）
  useLineageStore.setState({
    floatingNotes: [{ id: 'fn-1', folderId: '__main__', x: 0, y: 0, content: '底稿', createdAt: 't', updatedAt: 't' }],
    saveStatus: 'clean',
    queue: [],
    flushing: false,
    needsReload: false,
    undoStack: [],
    redoStack: [],
    folderId: '__main__',
    status: 'ready'
  })
})

afterEach(() => {
  setQuitClosing(false)
  unregisterNoteDraftFlush()
  setNoteDraftSnapshot(null)
})

describe('Z2 退出冻结期草稿保真（收口门）', () => {
  it('退出冻结期 fireLineageNoteCommit：句柄正常返回但 pending+快照保留；取消冻结后 fire 清态', () => {
    setNoteDraftPending(true)
    setNoteDraftSnapshot({ noteId: 'fn-1', text: '冻结窗草稿' })
    const flush = vi.fn(() => undefined)
    registerNoteDraftFlush(flush) // 句柄正常返回（真实退出门拒绝后再交接）
    setQuitClosing(true) // 真实退出门冻结
    fireLineageNoteCommit()
    expect(flush).toHaveBeenCalledTimes(1)
    expect(noteDraftPending(), '冻结期不得清 pending').toBe(true)
    expect(noteDraftSnapshot(), '冻结期不得清快照').toEqual({ noteId: 'fn-1', text: '冻结窗草稿' })
    // 取消退出门冻结后再次交接才清态
    setQuitClosing(false)
    fireLineageNoteCommit()
    expect(flush).toHaveBeenCalledTimes(2)
    expect(noteDraftPending()).toBe(false)
    expect(noteDraftSnapshot()).toBeNull()
  })
})
