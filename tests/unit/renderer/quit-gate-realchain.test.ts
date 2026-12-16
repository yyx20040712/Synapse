// @vitest-environment jsdom
/**
 * [F-VISFB-64] closing gate 真实链判别测试（拆自 quit-gate-sources——文件 ≤500
 * 行红线拆件，门二 P0-2 主控终裁承接）。
 *
 * 覆盖（always-active）：
 * - ②.5 真实同步链判别对（回炉 W-r1-02）：裸 fire closing 下提交会话被闸
 *   （红锚）／runQuitInternal 包裹穿闸提交；
 * - ②.5 全链（runQuitFlush ②.5 穿闸——quit-flush 包裹摘除即红，变异锚）；
 * - SelectionLayer 保存 create 链（回炉 W-r1-03）：冻结期拒绝零 api+选区保持；
 * - 批注草稿值入口（门二 P0-1 主控终裁承接）：applyEdit/undoEdit/redoEdit
 *   typing 值入口冻结期拒绝（值+栈+保存态不变——un-attempted 值不留组件
 *   本地不入④表面；LineageFloatingNotes onChange 对称面）。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab, mkItem, mkText, seedRegistry } from '../../utils/factories'
import { stubElementRects, stubRangeGBCR, type StubBox } from '../../utils/geometry'
import {
  dbNote,
  FOLDER,
  forwardSubmits,
  seedNote,
  setupEdgeScope,
  show,
  teardownEdgeScope
} from './w9-edge-scope-fixture'

const mocks = vi.hoisted(() => ({ annoCreate: vi.fn() }))
makeApiStub({ reader: { saveAnnotation: mocks.annoCreate } })

import { runQuitInternal, setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
// [batch7] 穿闸链可达性：提交航段的 pageVisible 准入读脉络页挂载边界——本格补挂
// （生产语义=笔记编辑发生在脉络页在场时；卸载归 finally）
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { runQuitFlush } from '../../../src/renderer/app/quit-flush'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import {
  fireLineageNoteCommit,
  noteDraftPending,
  setNoteDraftPending
} from '../../../src/renderer/features/lineage/lineage-note-draft'
import { SelectionLayer } from '../../../src/renderer/features/reader/interact/SelectionLayer'
import { useAnnotationDraft } from '../../../src/renderer/features/reader/interact/use-annotation-draft'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import type { FloatingNote } from '../../../src/shared/models/lineage'
// [W12-E2 02b] SelectionLayer 创建=annotation-create topic 提交——setupTopicWorld
// 供真实 coordinator＋七方法桥＋tab 实例；api.reader.saveAnnotation 作旧正向零调用哨兵
import { setupTopicWorld, teardownW4IsolationFixture } from '../../utils/w4-isolation-fixture'


const NOTE: FloatingNote = {
  id: 'fn-1',
  folderId: FOLDER,
  x: 10,
  y: 10,
  content: '基线内容',
  createdAt: 't0',
  updatedAt: 't0'
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let knobs: ReturnType<typeof setupTopicWorld> | null = null
let world: 'reader' | 'notes' | null = null

/** 既有笔记走真库＋真 lineage 适配器；编辑成功不能只靠无桥 IPC 假成功。 */
async function setupRealNotes(): Promise<void> {
  world = 'notes'
  await setupEdgeScope()
  seedNote(NOTE.id, NOTE.content, NOTE.x, NOTE.y)
  show()
}

function setupReaderWorld(): void {
  world = 'reader'
  knobs = setupTopicWorld()
}

/** 挂真实 LineageFloatingNotes（edit+select 交互门开——beginEdit/textarea 可达） */
function mountNotes(contentEl: HTMLDivElement): void {
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root!.render(createElement(LineageFloatingNotes, { contentRef: { current: contentEl } }))
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  setQuitClosing(false)
  world = null
  knobs = null
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  // notes 编辑态清扫（弃改 API 退役——测试隔离锚）
  useNotesStore.getState().resetEditStateForTests()
  useLineageStore.setState({
    floatingNotes: [NOTE],
    nodes: [],
    edges: [],
    saveStatus: 'clean',
    queue: [],
    flushing: false,
    lastWriteError: null,
    undoStack: [],
    redoStack: []
  })
  useLineageViewStore.setState({ mode: 'edit', tool: 'select' })
  setNoteDraftPending(false)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  if (world === 'notes') teardownEdgeScope()
  if (world === 'reader') teardownW4IsolationFixture()
  world = null
  host?.remove()
  root = null
  host = null
  setQuitClosing(false)
  setNoteDraftPending(false)
})

describe('quit-gate-realchain —— closing gate 真实链判别（F-VISFB-64）', () => {
  it('[轮2 W-r1-02] ②.5 真实同步链判别对：裸 fire closing 下提交会话被闸（红锚）；runQuitInternal 包裹穿闸提交（课题链派发）', async () => {
    await setupRealNotes()
    const contentEl = document.createElement('div')
    document.body.appendChild(contentEl)
    mountNotes(contentEl)
    const noteEl = host!.querySelector<HTMLDivElement>('.tl-note')!
    act(() => {
      noteEl.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    })
    const ta = host!.querySelector<HTMLTextAreaElement>('textarea')
    if (ta === null) throw new Error('编辑会话 textarea 未挂载')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    act(() => {
      setter?.call(ta, '轮2 收口输入')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(noteDraftPending()).toBe(true)
    const cmds0 = forwardSubmits().length
    try {
      setQuitClosing(true)
      // 裸调（无豁免域，非 quit 收口链调用形）：closeEdit 提交会话整体被闸——
      // 编辑会话+pending 保真（不静默丢稿）、零派发
      fireLineageNoteCommit()
      expect(noteDraftPending()).toBe(true)
      expect(forwardSubmits()).toHaveLength(cmds0) // [batch7] 零派发（真实 W9 桥 submit 记录）
      // 包裹（quit-flush ②.5 同形同步豁免域）：穿闸提交派发+pending 清
      lineagePageMounted() // [batch7] 航段 pageVisible 准入（脉络页在场——生产语境）
      runQuitInternal(fireLineageNoteCommit)
      expect(noteDraftPending()).toBe(false)
      await act(async () => {
        for (let i = 0; i < 24; i++) await Promise.resolve() // [batch7] 航段结算（提交异步——接纳段同步、submit 在微任务链后）
      })
      expect(forwardSubmits().slice(cmds0).map((c) => c.command)).toEqual(['floating-note-edit']) // 穿闸提交恰一 edit 真实派发
      expect(dbNote(NOTE.id)?.content).toBe('轮2 收口输入') // 真协调器＋真库成功，非无桥假成功
    } finally {
      lineagePageUnmounted()
      setQuitClosing(false)
      setNoteDraftPending(false)
      contentEl.remove()
    }
  })

  it('[轮2 W-r1-02·全链] closing=true 下 runQuitFlush ②.5 穿闸提交（quit-flush 包裹摘除即红——变异锚）', async () => {
    await setupRealNotes()
    const contentEl = document.createElement('div')
    document.body.appendChild(contentEl)
    mountNotes(contentEl)
    const noteEl = host!.querySelector<HTMLDivElement>('.tl-note')!
    act(() => {
      noteEl.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    })
    const ta = host!.querySelector<HTMLTextAreaElement>('textarea')
    if (ta === null) throw new Error('编辑会话 textarea 未挂载')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    act(() => {
      setter?.call(ta, '轮2 全链输入')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(noteDraftPending()).toBe(true)
    try {
      setQuitClosing(true)
      const stillDirty = await runQuitFlush()
      // ②.5 经同步豁免域穿闸提交→③ save 正道落库排空队列→④ 全净
      expect(useLineageStore.getState().queue).toEqual([])
      expect(noteDraftPending()).toBe(false)
      expect(stillDirty).toBe(false)
      expect(forwardSubmits().map((c) => c.command)).toEqual(['floating-note-edit'])
      expect(dbNote(NOTE.id)?.content).toBe('轮2 全链输入')
    } finally {
      setQuitClosing(false)
      setNoteDraftPending(false)
      contentEl.remove()
    }
  })

  it('[门二 P0-1·主控终裁承接] 批注草稿值入口（typing/undo/redo）：冻结期拒绝（值+栈+保存态不变）；closing 外正常迁移', async () => {
    setupReaderWorld()
    let draft: ReturnType<typeof useAnnotationDraft> | null = null
    function Host(): null {
      // [B4-A R1 迁移] hook 签名改 TextTargetKey+opts（批注/总评共用文本控制器）
      draft = useAnnotationDraft(
        { paperId: 'paper-gate-64', kind: 'annotation-comment', annotationId: 'anno-typ-64' },
        'init',
        {
          // [W12-E2 02b] 裸写/反向写契约={ok,row} 结构化（布尔桩缺回显行→
          // '补裸预写缺少回显'/'文本反向写缺少真实回显' 拒绝）
          onAutosave: async () => true,
          onAutosaveRaw: async () => ({ ok: true as const, row: { paperId: 'paper-gate-64', comment: 'stub' } })
        }
      )
      return null
    }
    /** [B4-A R1 迁移] 文本 undo/redo=异步真实链（冲微任务到终态） */
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 12; i++) await Promise.resolve()
    }
    ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(createElement(Host))
    })
    // closing 外：typing → dirty（值迁移+保存态）
    act(() => {
      draft!.applyEdit('用户输入')
    })
    expect(draft!.comment).toBe('用户输入')
    expect(draft!.saveState).toBe('dirty')
    expect(draft!.canUndo).toBe(true)
    setQuitClosing(true)
    // 冻结期：typing 拒绝——值/保存态不变（un-attempted 值不留组件本地）
    act(() => {
      draft!.applyEdit('冻结窗输入')
    })
    expect(draft!.comment).toBe('用户输入')
    expect(draft!.saveState).toBe('dirty')
    // 冻结期：undo 拒绝——栈不弹、值不变（异步链：冲到终态后断言）
    await act(async () => {
      void draft!.undoEdit()
      await settle()
    })
    expect(draft!.comment).toBe('用户输入')
    expect(draft!.canUndo).toBe(true)
    setQuitClosing(false)
    // 解冻后：typing 恢复（红绿分界——闸不残留）
    act(() => {
      draft!.applyEdit('解冻输入')
    })
    expect(draft!.comment).toBe('解冻输入')
    // redo 面（终裁条件——门二 GO_WITH_CONDITIONS 唯一条件）：解冻后 undo 建
    // redo 栈，再冻结 redo 拒绝（栈不弹值不变）、解冻恢复。
    // [B4-A R1 迁移·断言翻转] 「用户输入」与「解冻输入」间无提交边界（冻结期
    // 输入被拒不成边界）——同属一个文本单元：undo 一步回到单元 before='init'
    await act(async () => {
      void draft!.undoEdit()
      await settle()
    })
    expect(draft!.comment).toBe('init')
    expect(draft!.canRedo).toBe(true)
    setQuitClosing(true)
    await act(async () => {
      void draft!.redoEdit()
      await settle()
    })
    expect(draft!.comment).toBe('init')
    expect(draft!.canRedo).toBe(true)
    setQuitClosing(false)
    await act(async () => {
      void draft!.redoEdit()
      await settle()
    })
    expect(draft!.comment).toBe('解冻输入')
  })

  it('[轮2 W-r1-03] SelectionLayer 保存（create 链）：冻结期拒绝零 api+选区保持；closing 外落库', async () => {
    setupReaderWorld()
    vi.useFakeTimers()
    let rangeStub: { restore(): void } | null = null
    const page1 = document.createElement('div')
    try {
      page1.setAttribute('data-page-root', '1')
      page1.innerHTML = '<div class="textLayer"><span>page one alpha beta</span></div>'
      document.body.appendChild(page1)
      const rects = new Map<Element, StubBox>()
      rects.set(page1, { x: 0, y: 0, width: 600, height: 800 })
      rects.set(page1.querySelector('.textLayer')!, { x: 0, y: 0, width: 600, height: 800 })
      stubElementRects(rects)
      rangeStub = stubRangeGBCR(() => ({ x: 10, y: 60, width: 200, height: 20 }))
      seedRegistry(1, mkText([mkItem('page one alpha beta', 72, 700)]))
      ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
      // [W12-E2 02b] 创建写需 tab 实例身份（writeNoteViaTopic 同源 fail-closed）
      useReaderStore.setState({
        tabs: { 'p-1': makeTab('p-1', { instanceId: 'tab-gate-64' }) },
        order: ['p-1'],
        activeId: 'p-1'
      })
      host = document.createElement('div')
      document.body.appendChild(host)
      root = createRoot(host)
      const onSaved = vi.fn()
      await act(async () => {
        root!.render(
          createElement(SelectionLayer, { pageRoot: page1, paperId: 'p-1', page: 0, onSaved })
        )
      })
      const span = page1.querySelector('span')!.firstChild!
      const sel = window.getSelection()
      const range = document.createRange()
      range.setStart(span, 0)
      range.setEnd(span, 4)
      sel?.removeAllRanges()
      sel?.addRange(range)
      act(() => {
        document.dispatchEvent(new MouseEvent('mouseup'))
      })
      const bar = host.querySelector<HTMLElement>('[data-testid="selection-toolbar"]')
      if (bar === null) throw new Error('selection-toolbar 未挂载（划选驱动失败）')
      const highlight = (): HTMLButtonElement => {
        const b = Array.from(bar.querySelectorAll<HTMLButtonElement>('button')).find(
          (x) => x.textContent === '高亮'
        )
        if (b === undefined) throw new Error('高亮钮未找到')
        return b
      }
      setQuitClosing(true)
      await act(async () => {
        highlight().click()
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(mocks.annoCreate).not.toHaveBeenCalled()
      expect(
        host.querySelector<HTMLElement>('[data-testid="selection-toolbar"]')
      ).not.toBeNull()
      setQuitClosing(false)
      await act(async () => {
        highlight().click()
        await vi.advanceTimersByTimeAsync(0)
      })
      // [W12-E2 02b] 创建=恰一 annotation-create topic 提交落库（旧 saveAnnotation
      // 零调用哨兵）
      expect(mocks.annoCreate).not.toHaveBeenCalled()
      expect(knobs?.submitCallsArr).toHaveLength(1)
      expect(knobs?.submitCommandsArr).toContain('annotation-create')
    } finally {
      vi.useRealTimers()
      rangeStub?.restore()
      page1.remove()
    }
  })
})
