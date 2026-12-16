// @vitest-environment jsdom
/**
 * 全局出口 × 课题正向写未决状态。[Task 4 T3：旧名保留可追溯；恢复宿主/恢复域已退役，
 * 改为同进程运行期验证——未决原件是内存 forwardWrite 与已认领草稿，不经旧槽投影/载入。]
 * 使用真实图组件、真实写链/协调器与 SQLite：pre=委托前丢回执，sql=真实事务 rolled-back；
 * 不是只给 registry 塞一个静态错误。Q/F、U 与历史错误语义保持原合同，forwardWrite 单独
 * 决定退出/切换/定稿是否可放行；显式定稿不代替显式重试/同号核实。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import {
  api,
  bypassSql,
  dbNode,
  dbNote,
  entryData,
  failNextSubmit,
  FOLDER,
  FOLDER_B,
  forwardSubmits,
  graphPayload,
  holdMain,
  releaseMain,
  seedFrameNode,
  seedFramePaper,
  seedNote,
  setupEdgeScope,
  show,
  showOther,
  snap,
  teardownEdgeScope
} from './w9-edge-scope-fixture'

const stubApi = makeApiStub({
  notes: { get: vi.fn(), save: vi.fn() },
  folders: { list: vi.fn() }
})

import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import {
  noteDraftSnapshot,
  setNoteDraftSnapshot,
  unregisterNoteDraftFlush
} from '../../../src/renderer/features/lineage/lineage-note-draft'
import { defaultLineTypeNames } from '../../../src/shared/models/lineage'
import { runWithNoteWriteSource } from '../../../src/renderer/features/lineage/lineage-note-draft-identity'
import { runQuitFlush } from '../../../src/renderer/app/quit-flush'
import { prepareWorkspaceSwitch } from '../../../src/renderer/app/workspace-switch'
import { readSaveAggregates } from '../../../src/renderer/app/use-save-aggregates'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import {
  isCurrentFinalized,
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { topicSwitchGateVerdict } from '../../../src/renderer/app/topic-finalize/switch-gate'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null
const state = () => useLineageStore.getState()

async function settle(turns = 20): Promise<void> {
  await act(async () => {
    for (let i = 0; i < turns; i += 1) await Promise.resolve()
  })
}

function mountNotes(): void {
  host = document.createElement('div')
  const surface = document.createElement('div')
  surface.className = 'tl-content'
  host.appendChild(surface)
  document.body.appendChild(host)
  surface.getBoundingClientRect = () => ({
    left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, x: 0, y: 0
  }) as DOMRect
  Object.defineProperty(surface, 'offsetWidth', { value: 1000, configurable: true })
  Object.defineProperty(surface, 'offsetHeight', { value: 800, configurable: true })
  root = createRoot(host)
  act(() => root?.render(<LineageFloatingNotes contentRef={{ current: surface }} />))
}

async function typeNote(id: string, text: string): Promise<void> {
  const note = host?.querySelector(`[data-note-id="${id}"]`)
  expect(note).not.toBeNull()
  act(() => note!.dispatchEvent(new MouseEvent('pointerdown', {
    bubbles: true, button: 0, cancelable: true, clientX: 150, clientY: 150
  })))
  const input = note!.querySelector('textarea')
  expect(input).not.toBeNull()
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, text)
    input!.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function blurNote(): Promise<void> {
  const input = host?.querySelector('textarea')
  expect(input).not.toBeNull()
  await act(async () => input!.blur())
  await settle()
}

async function finalizeSuccessfully(): Promise<void> {
  const outcome = await act(async () => runTopicGlobalFinalize())
  expect(outcome.outcome).toBe('success')
  expect(isCurrentFinalized()).toBe(true)
}

function seedSuspendedNode(): void {
  seedFramePaper('paper-b', FOLDER_B)
  seedFrameNode('node-b', 'paper-b', '挂起图卡', 0, FOLDER_B)
  showOther()
  useLineageStore.setState({ nodes: [dbNode('node-b')!] })
  show()
}

beforeEach(async () => {
  vi.clearAllMocks()
  await setupEdgeScope()
  seedNote('fn-a', '旧文')
  api.lineage.graph.mockImplementation(async (req: { folderId: string }) => {
    const nodeIds = req.folderId === FOLDER_B ? ['node-b'] : ['n-a', 'n-b']
    return {
      ok: true as const,
      data: {
        nodes: nodeIds.map(dbNode).filter((n) => n !== null),
        edges: [],
        floatingNotes: req.folderId === FOLDER && dbNote('fn-a') !== null ? [dbNote('fn-a')!] : [],
        lineTypeNames: defaultLineTypeNames(), paperMetrics: {}, pubNos: {}, tagNames: {}
      }
    }
  })
  useNotesStore.getState().resetEditStateForTests()
  stubApi.folders.list.mockResolvedValue({
    ok: true as const,
    data: [{ id: FOLDER, name: '图', position: 0, createdAt: 't' }]
  })
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeIntentsForTests()
  setNoteDraftSnapshot(null)
  setQuitClosing(false)
  show()
  useLineageViewStore.setState({ mode: 'edit', tool: 'select', zoom: 1 })
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  host?.remove()
  host = null
  unregisterNoteDraftFlush()
  setNoteDraftSnapshot(null)
  setQuitClosing(false)
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeIntentsForTests()
  teardownEdgeScope()
})

describe('笔记真实写失败后的退出与文字副本', () => {
  it.each(['pre', 'sql'] as const)('%s：Q0/F0 仍须确认退出，且不自动再发写', async (cause) => {
    mountNotes()
    if (cause === 'pre') failNextSubmit()
    else bypassSql('PRAGMA query_only=ON')
    try {
      await typeNote('fn-a', '新文')
      await blurNote()
    } finally {
      if (cause === 'sql') bypassSql('PRAGMA query_only=OFF')
    }
    expect(dbNote('fn-a')?.content).toBe('旧文')
    expect([entryData(FOLDER).queue.length, entryData(FOLDER).inflight]).toEqual([0, null])
    expect(readSaveAggregates().lineagePending).toBe(false)
    const writes = forwardSubmits().length
    await expect(runQuitFlush()).resolves.toBe(true)
    expect(forwardSubmits()).toHaveLength(writes)
    expect(readSaveAggregates().quitDirty).toBe(true)
    expect(dbNote('fn-a')?.content).toBe('旧文')
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-a', text: '新文' })
    expect(entryData(FOLDER).forwardWrite?.kind).toBe(cause === 'pre' ? 'unknown' : 'rollback')
    const sealedVersion = snap().version
    const outcome = await act(async () => runTopicGlobalFinalize())
    expect(outcome.outcome).not.toBe('success')
    expect(snap().version).toBe(sealedVersion)
    expect(forwardSubmits()).toHaveLength(writes)
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-a', text: '新文' })
  })

  it('甲 SQL 回滚后尝试编辑乙：不交接、不重发，定稿仍被阻止且保留甲稿', async () => {
    seedNote('fn-b', '乙旧', 300, 40)
    show()
    mountNotes()
    await finalizeSuccessfully()
    const sealedVersion = snap().version
    bypassSql('PRAGMA query_only=ON')
    try {
      await typeNote('fn-a', '甲稿')
      await blurNote()
    } finally {
      bypassSql('PRAGMA query_only=OFF')
    }
    expect(state().lastWriteError).toBe('rolled-back')
    const other = host?.querySelector('[data-note-id="fn-b"]')
    if (!other) throw new Error('缺少乙笔记')
    await act(async () => {
      other.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, cancelable: true }))
    })
    expect(other.querySelector('textarea') === null, '甲未解决时不得暴露乙编辑器').toBe(true)
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-a', text: '甲稿' })
    const outcome = await act(async () => runTopicGlobalFinalize())
    expect(outcome).toMatchObject({ outcome: 'failed', message: expect.stringContaining('悬浮笔记草稿未落库') })
    expect(topicSwitchGateVerdict()).toBe('blocked')
    expect(snap().version).toBe(sealedVersion)
    expect(snap().past).toHaveLength(0)
    expect(forwardSubmits()).toHaveLength(1)
    expect(dbNote('fn-a')?.content).toBe('旧文')
    expect(dbNote('fn-b')?.content).toBe('乙旧')
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-a', text: '甲稿' })
  })

  it('create 未决只保文字快照，不把乐观新行当作权威图数据', async () => {
    let noteId = ''
    failNextSubmit()
    act(() => {
      runWithNoteWriteSource({ source: 'user' }, () => {
        state().addFloatingNote(20, 30, '', (id) => { noteId = id })
      })
    })
    await settle()
    expect(noteId).not.toBe('')
    expect(dbNote(noteId)).toBeNull()
    expect(state().forwardWrite).toMatchObject({ kind: 'unknown', action: 'create', noteId })
    act(() => setNoteDraftSnapshot({ noteId, text: '创建后的正文' }))
    expect(noteDraftSnapshot()).toEqual({ noteId, text: '创建后的正文' })
    // 乐观新行只在内存投影；权威图读（库事实）不含它，未知不可放弃
    expect(state().floatingNotes.some((note) => note.id === noteId)).toBe(true)
    expect(graphPayload().floatingNotes.some((note) => note.id === noteId)).toBe(false)
    await expect(state().discardForwardWrite(state().forwardWrite!)).resolves.toBe(false)
    expect(state().forwardWrite).toMatchObject({ kind: 'unknown', action: 'create', noteId })
  })

  it.each([false, true])('SQL 回滚同进程未决原件：退出与显式定稿不补交，显式重试（再次回滚=%s）', async (failOnSeal) => {
    mountNotes()
    bypassSql('PRAGMA query_only=ON')
    try {
      await typeNote('fn-a', '恢复稿新文')
      await blurNote()
    } finally {
      bypassSql('PRAGMA query_only=OFF')
    }
    const visible = (): string | null | undefined =>
      host?.querySelector('[data-note-id="fn-a"]')?.textContent
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-a', text: '恢复稿新文' })
    expect(entryData(FOLDER).forwardWrite?.kind).toBe('rollback')
    expect(dbNote('fn-a')?.content).toBe('旧文')
    expect(visible()).toBe('恢复稿新文')
    expect(forwardSubmits()).toHaveLength(1)
    const generation = state().sessionGeneration
    const sealedVersion = snap().version
    // 退出与重新定稿使用同进程未决原件：不自动重试、不消费稿，显式定稿不当重试
    await expect(runQuitFlush()).resolves.toBe(true)
    const blocked = await act(async () => runTopicGlobalFinalize())
    expect(blocked.outcome).not.toBe('success')
    expect(state().sessionGeneration).toBe(generation)
    expect(snap().version).toBe(sealedVersion)
    expect(forwardSubmits()).toHaveLength(1)
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-a', text: '恢复稿新文' })
    expect(dbNote('fn-a')?.content).toBe('旧文')
    if (failOnSeal) bypassSql('PRAGMA query_only=ON')
    try {
      await act(async () => {
        state().retrySave()
        await state().awaitForwardWrite()
      })
    } finally {
      if (failOnSeal) bypassSql('PRAGMA query_only=OFF')
    }
    expect(forwardSubmits()).toHaveLength(2)
    if (failOnSeal) {
      expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-a', text: '恢复稿新文' })
      expect(entryData(FOLDER).forwardWrite?.kind).toBe('rollback')
      expect(dbNote('fn-a')?.content).toBe('旧文')
      expect(isCurrentFinalized()).toBe(false)
      const blockedAgain = await act(async () => runTopicGlobalFinalize())
      expect(blockedAgain.outcome).not.toBe('success')
      expect(forwardSubmits()).toHaveLength(2)
      await act(async () => {
        state().retrySave()
        await state().awaitForwardWrite()
      })
      expect(forwardSubmits()).toHaveLength(3)
    }
    expect(noteDraftSnapshot()).toBeNull()
    expect(dbNote('fn-a')?.content).toBe('恢复稿新文')
    expect(visible()).toBe('恢复稿新文')
    expect(isCurrentFinalized()).toBe(false)
    await finalizeSuccessfully()
  })
})

describe('结构正向写未决的全局出口', () => {
  it('正常 pending：退出等待本人已派发写，成功后才 clean 回复', async () => {
    holdMain()
    await act(async () => state().removeNode('n-a'))
    await settle()
    let replied = false
    let released = false
    const quit = runQuitFlush().then((dirty) => {
      replied = true
      return dirty
    })
    const release = (): void => {
      if (released) return
      released = true
      releaseMain()
    }
    try {
      await settle()
      expect(replied).toBe(false)
      release()
      await expect(quit).resolves.toBe(false)
      expect(dbNode('n-a')).toBeNull()
    } finally {
      release()
      await quit.catch(() => undefined)
    }
  })

  it('remove 未知：挂起图也阻止切换和退出，S 不自动重发原写', async () => {
    seedSuspendedNode()
    await finalizeSuccessfully()
    lineageRegistry.activate(FOLDER_B)
    failNextSubmit()
    await act(async () => state().removeNode('node-b'))
    await settle()
    lineageRegistry.activate(FOLDER)
    expect(dbNode('node-b')).not.toBeNull()
    expect([entryData(FOLDER_B).queue.length, entryData(FOLDER_B).inflight]).toEqual([0, null])
    const writes = forwardSubmits().length
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    await expect(runQuitFlush()).resolves.toBe(true)
    const outcome = await act(async () => runTopicGlobalFinalize())
    expect(outcome.outcome).not.toBe('success')
    expect(forwardSubmits()).toHaveLength(writes)
    expect(dbNode('node-b')).not.toBeNull()
  })

  it('remove SQL 回滚已 keyed 重回权威：不把旧失败一刀切，后续新 S 可成功', async () => {
    seedSuspendedNode()
    await finalizeSuccessfully()
    lineageRegistry.activate(FOLDER_B)
    bypassSql('PRAGMA query_only=ON')
    try {
      await act(async () => state().removeNode('node-b'))
      await settle()
    } finally {
      bypassSql('PRAGMA query_only=OFF')
    }
    lineageRegistry.activate(FOLDER)
    expect(dbNode('node-b')).not.toBeNull()
    expect(entryData(FOLDER_B).nodes.map((n) => n.id)).toContain('node-b')
    expect(readSaveAggregates()).toMatchObject({ quitDirty: false, lineagePending: false })
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    await expect(runQuitFlush()).resolves.toBe(false)
    const outcome = await act(async () => runTopicGlobalFinalize())
    expect(outcome.outcome).toBe('success')
    expect(dbNode('node-b')).not.toBeNull()
  })

  it('remove SQL 回滚与恢复撞上同一 S：本轮不成功，后次才可定稿', async () => {
    await finalizeSuccessfully()
    let releaseRead!: () => void
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve })
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      releaseRead()
    }
    api.lineage.graph.mockImplementationOnce(async () => {
      await readGate
      return {
        ok: true as const,
        data: {
          nodes: ['n-a', 'n-b'].map(dbNode).filter((n) => n !== null),
          edges: [], floatingNotes: dbNote('fn-a') === null ? [] : [dbNote('fn-a')!],
          lineTypeNames: defaultLineTypeNames(), paperMetrics: {}, pubNos: {}, tagNames: {}
        }
      }
    })
    bypassSql('PRAGMA query_only=ON')
    try {
      await act(async () => state().removeNode('n-a'))
      await settle()
    } finally {
      bypassSql('PRAGMA query_only=OFF')
    }
    const sealedVersion = snap().version
    const first = runTopicGlobalFinalize()
    try {
      await settle()
      release()
      const firstOutcome = await first
      expect(firstOutcome.outcome).not.toBe('success')
      expect(snap().version).toBe(sealedVersion)
      expect(state().nodes.map((n) => n.id)).toContain('n-a')
      const secondOutcome = await runTopicGlobalFinalize()
      expect(secondOutcome.outcome).toBe('success')
      expect(dbNode('n-a')).not.toBeNull()
    } finally {
      release()
      await first.catch(() => undefined)
    }
  })

  it('结构未知不得作为权威图载入，出口不重发；显式同号核实才落库', async () => {
    failNextSubmit()
    await act(async () => state().removeNode('n-a'))
    await settle()
    const generation = state().sessionGeneration
    const before = state().nodes.map((n) => n.id)
    expect(state().forwardWrite).toMatchObject({ kind: 'unknown', action: 'structure' })
    expect(dbNode('n-a')).not.toBeNull()
    await expect(runQuitFlush()).resolves.toBe(true)
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    const outcome = await act(async () => runTopicGlobalFinalize())
    expect(outcome.outcome).not.toBe('success')
    expect(state().sessionGeneration).toBe(generation)
    expect(state().nodes.map((n) => n.id)).toEqual(before)
    expect(forwardSubmits()).toHaveLength(1)
    expect(dbNode('n-a')).not.toBeNull()
    await expect(state().discardForwardWrite(state().forwardWrite!)).resolves.toBe(false)
    expect(state().forwardWrite?.kind).toBe('unknown')
    const original = forwardSubmits()[0]!
    await act(async () => {
      state().retrySave()
      await state().awaitForwardWrite()
    })
    expect(forwardSubmits()).toHaveLength(2)
    expect(forwardSubmits()[1]?.requestId).toBe(original.requestId)
    expect(dbNode('n-a')).toBeNull()
    expect(state().forwardWrite).toBeNull()
  })
})

describe('既有定稿凭证的后续输入', () => {
  it('新草稿尚未 blur 也使旧凭证与切换门立即失效', async () => {
    mountNotes()
    await finalizeSuccessfully()
    await typeNote('fn-a', '封口后的新正文')
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-a', text: '封口后的新正文' })
    expect(isCurrentFinalized()).toBe(false)
    expect(topicSwitchGateVerdict()).toBe('blocked')
  })
})
