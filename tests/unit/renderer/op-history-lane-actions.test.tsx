// @vitest-environment jsdom
/**
 * [B4-A 回炉三 A → 回归 | W12-E2 02b 迁移] 操作层 history 写的链位——动作域直测
 * 面（无挂载控制器）：写经 popups-actions 入链（自 op-history-lane 拆驻——母件
 * 行数锁回收，布景/观察面随格迁移）。
 *
 * 红绿归属（仓外 b4a-rework3）：
 * - 对改动前树红 1 例（22-final-red-vs-prechange.log）：同实体（回炉二探针序列转正）；
 * - 原「reader 裸预写 bound expected」格 [02b 迁移]：裸写载荷=prepare 冻结面
 *   （before=冻结段实读行、after 仅替换 comment；同号复用同一冻结载荷——原
 *   context.expectedRow 绑定面随旧写体退役）。
 * 锁定行为：
 * - 同实体：窗内入链的 A 新写排在操作层反向写之后落库，库=新值；
 * - 裸预写载荷冻结面（prepare 分配请求号即冻结，提交面复用）。
 * [02b 迁移] 正向写唯一路由=topic：真桥世界（setupTopicWorld）＋tab 实例＋开户；
 * 写序观察单源=桥 submit 包装（annotation-comment-save 的 after.comment，同号核账
 * 重发去重）＋update 桩（反向 strict 条件写，经真实 reader service 落库）；
 * 「DB」=真实库行。B8 记账退役：普通正向写不再建立操作项。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { seedPaper } from '../../utils/lineage-history-db'
import { db, repos, setupTopicWorld, teardownW4IsolationFixture } from '../../utils/w4-isolation-fixture'
import { createReaderService } from '../../../src/main/services/reader.service'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'

const mocks = vi.hoisted(() => ({ updateAnnotation: vi.fn(), deleteAnnotation: vi.fn() }))
makeApiStub({
  reader: { updateAnnotation: mocks.updateAnnotation, deleteAnnotation: mocks.deleteAnnotation }
})

import {
  useAnnotationPopupActions,
  type AnnotationPopupActions
} from '../../../src/renderer/features/reader/interact/annotation-popups-actions'
import {
  clearReaderOpHistory,
  clearStack,
  openReaderOpHistory,
  peekUndo,
  pushUndo,
  redoDepth,
  stackDepth
} from '../../../src/renderer/features/reader/state/annotation-undo'
import { undoTabOperations } from '../../../src/renderer/features/reader/state/reader-history-commands'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetTabLanes, laneDrain } from '../../../src/renderer/shared/tab-write-lane'

const P = 'p-op-lane'
const WS = 'default'
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
const ANNO_INPUT = { page: 0, kind: 'highlight', color: 'yellow', quoteText: 'q', prefixText: '', suffixText: '', startOffset: 1, endOffset: 10, rects: [RECT] } as const

/** 微任务排空（async 链逐跳） */
async function turns(n = 30): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve()
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let rowA: Annotation
let rowB: Annotation
let worldUp = false
/** 写序观察（单源）：正向=桥 submit 包装（after.comment）、反向=update 桩（comment） */
let order: string[] = []
/** 正向写挂起旋钮：命中标签的 submit 到达计数后扣住，releaseHeld() 放行 */
let holdTag: string | null = null
let releaseHeld: () => void = () => undefined
let worldService: ReturnType<typeof createReaderService>

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mocks.updateAnnotation.mockReset()
  mocks.deleteAnnotation.mockReset()
  setupTopicWorld()
  worldUp = true
  order = []
  seedPaper(db, P)
  rowA = repos.annotations.insert(P, { ...ANNO_INPUT, rects: [...ANNO_INPUT.rects], comment: 'a' })
  rowB = repos.annotations.insert(P, { ...ANNO_INPUT, rects: [...ANNO_INPUT.rects], comment: '' })
  worldService = createReaderService({ repos, currentWorkspaceId: () => WS })
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useReaderStore.setState({
    tabs: { [P]: makeTab(P, { annotations: [rowA, rowB], instanceId: 'tab-op' }) },
    order: [P],
    activeId: P
  })
  openReaderOpHistory(P)
  // 反向写桩：strict 条件写经真实 service 落库（expected 全行指纹裁决——桩不伪造成功）
  mocks.updateAnnotation.mockImplementation(async (req: Parameters<typeof worldService.updateAnnotation>[0]) => {
    order.push(req.annotation.comment)
    const data = await worldService.updateAnnotation(req)
    return { ok: true as const, data }
  })
  instrumentWrites()
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  vi.clearAllTimers()
  vi.useRealTimers()
  holdTag = null
  resetTabLanes()
  clearReaderOpHistory(P)
  clearStack(P)
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  if (worldUp) {
    worldUp = false
    teardownW4IsolationFixture()
  }
})

/** 写序观察包装：正向写到达计数后按旋钮挂起；同号核账重发去重（同一业务写只记一笔） */
function instrumentWrites(): void {
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  const seen = new Set<number>()
  bridge.submit = async (req) => {
    const body = req.request as {
      requestId: number
      unit?: { command?: string; forward?: { annotationId?: string; after?: { comment?: string } } }
    }
    if (body.unit?.command === 'annotation-comment-save') {
      const f = body.unit.forward
      const tag = `${f?.annotationId}=${f?.after?.comment ?? ''}`
      if (!seen.has(body.requestId)) {
        seen.add(body.requestId)
        order.push(f?.after?.comment ?? '')
      }
      if (holdTag !== null && tag === holdTag) {
        await new Promise<void>((r) => {
          releaseHeld = r
        })
      }
    }
    return real(req)
  }
}

/** 仅挂动作域 hook（无编辑器——写经 popups-actions 入链，无挂载控制器） */
function mountActions(): AnnotationPopupActions {
  let actions: AnnotationPopupActions | null = null
  function Probe(): null {
    actions = useAnnotationPopupActions({
      busy: false,
      setBusy: () => undefined,
      closeEditing: () => undefined,
      closeMenu: () => undefined,
      onChanged: () => undefined
    })
    return null
  }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root!.render(<Probe />)
  })
  return actions!
}

function dbComment(annotationId: string): string {
  return repos.annotations.findById(annotationId)?.comment ?? ''
}

function storeComment(id: string): string | undefined {
  return useReaderStore.getState().tabs[P]?.annotations.find((x) => x.id === id)?.comment
}

describe('操作层 history 写的链位 —— 写经 popups-actions 入链（无挂载控制器）', () => {
  it('同实体：窗内入链的 A 新写排在操作层反向写之后落库——库=新值（回炉二探针序列转正）', async () => {
    const actions = mountActions()
    // b1 正向落库并回显；栈序：E1（A 的条目，栈顶）——[02b] b1 不再建立操作项（B8 退役）
    expect(await actions.autosaveComment(rowB, 'b1')).toBe(true)
    pushUndo(P, { kind: 'comment-edit', before: { ...rowA, comment: '' }, after: rowA })
    expect(stackDepth(P)).toBe(1)
    expect(peekUndo(P)?.kind).toBe('comment-edit')

    holdTag = `${rowB.id}=b2`
    void actions.autosaveComment(rowB, 'b2') // T0 在途（命令起步时已在链）
    await turns()
    expect(order).toEqual(['b1', 'b2'])

    const undoing = undoTabOperations(P)
    await turns(2)
    void actions.autosaveComment(rowA, 'new') // 等待窗内：同标注 A 的新写入链
    await turns(2)
    releaseHeld()
    const outcome = await undoing
    await laneDrain(P)
    // 写序=T0 → history(E1→'') → A 新值；库=新值
    expect(order).toEqual(['b1', 'b2', '', 'new'])
    expect(dbComment(rowA.id)).toBe('new')
    expect(dbComment(rowB.id)).toBe('b2')
    expect(storeComment(rowA.id)).toBe('new')
    // 恢复值=undo 落库行字面（真实 service 返回——fake timers 冻结 Date，全字段同源）
    expect(outcome).toEqual({ done: true, apply: { type: 'upsert', annotation: { ...rowA, comment: '' } } })
    // 被撤条目入 redo；窗内新写落在反向写之后（02b 不建操作项——redo 保持 1）
    expect(redoDepth(P)).toBe(1)
    expect(stackDepth(P)).toBe(0)
  })
})

describe('批注宿主动作域（popups-actions 裸写面）', () => {
  it('reader 裸预写载荷=prepare 冻结面（before=冻结段实读行、after 仅替换 comment）', async () => {
    const actions = mountActions()
    let captured: { annotationId?: string; workspaceId?: string; before?: Annotation; after?: Annotation } | undefined
    const bridge = window.apiHistoryIsolation!
    const real = bridge.submit.bind(bridge)
    bridge.submit = async (req) => {
      const unit = (req.request as { unit?: { command?: string; forward?: { annotationId?: string; workspaceId?: string; before?: Annotation; after?: Annotation } } }).unit
      if (unit?.command === 'annotation-comment-save') captured = unit.forward
      return real(req)
    }
    const result = await actions.autosaveCommentRaw(rowA, 'raw-b', {
      direction: 'undo',
      authorityEpochAtStart: 0,
      workspaceId: WS,
      expectedRow: null,
      contentGeneration: 1,
      historyScope: {
        workspaceId: WS,
        domain: 'reader-text',
        scopeId: [P, 'annotation-comment', rowA.id] as [string, string, string],
        sessionGeneration: 1
      }
    })
    expect(result).toMatchObject({ ok: true })
    expect(captured).toMatchObject({ annotationId: rowA.id, workspaceId: WS })
    // 冻结面：before=冻结段实读行（store 行同源），after 仅替换 comment
    expect(captured?.before).toEqual(rowA)
    expect(captured?.after).toEqual({ ...rowA, comment: 'raw-b' })
    expect(dbComment(rowA.id)).toBe('raw-b')
  })
})
