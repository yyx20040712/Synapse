// @vitest-environment jsdom
/**
 * [F-VISFB-15 ①面1/面2] 切 tab fire-first / 关 ACTIVE tab await 挂载句柄
 * （自 close-tab-flush.test.tsx 拆出——02b 观察点迁移使母件超存量锁定行数；
 * 拆件先例=close-tab-flush-r1 自 flush 拆出）。
 * 锁链：面1 离场篇句柄 fire-first 不阻切换；面2 clean 句柄 await 立存、failed
 * 终态 error 相承接、非活动篇句柄不越权消费；面2 集成=窗内值经句柄立存走二选。
 * [W12-E2 02b] 批注普通写=annotation-comment-save topic 提交（真实 DB 行＋tab
 * 实例；api.reader.updateAnnotation 作旧正向零调用哨兵）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { requestCloseTab, chooseCloseTabDecision } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  registerDraftFlush,
  unregisterDraftFlush
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import type { AnnotationRect } from '../../../src/shared/models/annotation'
import {
  setupTopicWorld,
  teardownW4IsolationFixture,
  db,
  repos
} from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'

const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn(),
  annoUpdate: vi.fn()
}))
makeApiStub({
  notes: { get: mocks.notesGet, save: mocks.notesSave },
  reader: { updateAnnotation: mocks.annoUpdate }
})

let world: ReturnType<typeof setupTopicWorld>
let root: Root | null = null
let host: HTMLDivElement | null = null

/** 微任务排空（async 链逐跳） */
async function drain(turns = 30): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  world = setupTopicWorld()
  mocks.notesGet.mockReset()
  mocks.notesSave.mockReset()
  mocks.annoUpdate.mockReset()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  host?.remove()
  root = null
  host = null
  teardownW4IsolationFixture()
})

describe('F-VISFB-15 ①面1/面2 —— 切 tab fire-first / 关 ACTIVE tab await 挂载句柄', () => {
  it('①面1 切 tab：离场篇挂载句柄 fire-first 消费（不阻切换——activeId 同步已变）', async () => {
    const { switchTabFlushFirst } = await import('../../../src/renderer/features/reader/state/tab-dirty')
    useReaderStore.setState({
      tabs: { 'p15-e': makeTab('p15-e'), 'p15-f': makeTab('p15-f') },
      order: ['p15-e', 'p15-f'],
      activeId: 'p15-e'
    })
    const flush = vi.fn(async () => 'saved' as const)
    registerDraftFlush('anno-p15e', flush)
    try {
      switchTabFlushFirst('p15-f')
      expect(useReaderStore.getState().activeId).toBe('p15-f')
      await drain()
      expect(flush).toHaveBeenCalledTimes(1)
    } finally {
      unregisterDraftFlush('anno-p15e')
    }
  })

  it('①面2 ACTIVE tab clean 两写面：挂载句柄 un-attempted dirty→await 立存→U=0 关闭 true 零弹窗', async () => {
    useReaderStore.setState({
      tabs: { 'p15-a': makeTab('p15-a') },
      order: ['p15-a'],
      activeId: 'p15-a'
    })
    const flush = vi.fn(async () => 'saved' as const)
    registerDraftFlush('anno-p15a', flush)
    try {
      await expect(requestCloseTab('p15-a')).resolves.toBe(true)
      expect(flush).toHaveBeenCalledTimes(1)
    } finally {
      unregisterDraftFlush('anno-p15a')
    }
  })

  it('①面2 句柄 failed 终态：error 相承接（TabState.dirty 置位——IO 失败残留单源）', async () => {
    useReaderStore.setState({
      tabs: { 'p15-b': makeTab('p15-b') },
      order: ['p15-b'],
      activeId: 'p15-b'
    })
    registerDraftFlush('anno-p15b', vi.fn(async () => 'failed' as const))
    try {
      const closing = requestCloseTab('p15-b')
      await drain()
      expect(useReaderStore.getState().tabs['p15-b']?.closing?.phase).toBe('error')
      expect(useReaderStore.getState().tabs['p15-b']?.dirty).toBe(true)
      chooseCloseTabDecision('p15-b', false)
      await expect(closing).resolves.toBe(false)
    } finally {
      unregisterDraftFlush('anno-p15b')
    }
  })

  it('①面2 关非活动 tab：活动篇挂载句柄不被消费不误入仍脏（clean 直通零弹窗）', async () => {
    useReaderStore.setState({
      tabs: { 'p15-c': makeTab('p15-c'), 'p15-d': makeTab('p15-d') },
      order: ['p15-c', 'p15-d'],
      activeId: 'p15-c'
    })
    const flush = vi.fn(async () => 'failed' as const)
    registerDraftFlush('anno-p15c', flush)
    try {
      await expect(requestCloseTab('p15-d')).resolves.toBe(true)
      expect(flush).not.toHaveBeenCalled()
    } finally {
      unregisterDraftFlush('anno-p15c')
    }
  })

  it('①面2 集成：挂载编辑器 un-attempted dirty（<1.5s 窗内值）→关 ACTIVE tab→值经句柄立存（U=1 走二选）', async () => {
    const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
    // [W12-E2 02b] 真实 DB 行＋tab 实例：关 tab 立存=annotation-comment-save topic
    // 提交落库（api.reader.updateAnnotation 作旧正向零调用哨兵）
    seedPaper(db, 'p15-g')
    const anno = repos.annotations.insert('p15-g', {
      page: 0,
      kind: 'highlight',
      color: 'yellow',
      quoteText: '引文',
      prefixText: '',
      suffixText: '',
      startOffset: 0,
      endOffset: 1,
      rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }],
      comment: ''
    })
    useReaderStore.setState({
      tabs: { 'p15-g': makeTab('p15-g', { instanceId: 'tab-p15-g', annotations: [anno] }) },
      order: ['p15-g'],
      activeId: 'p15-g'
    })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => {
      root?.render(
        <AnnotationPopups
          menu={null}
          editing={{ annotation: anno, rect: RECT }}
          busy={false}
          setMenu={vi.fn()}
          setEditing={vi.fn()}
          setBusy={vi.fn()}
          onChanged={vi.fn()}
        />
      )
    })
    const ta = host.querySelector('textarea') as HTMLTextAreaElement
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    act(() => {
      setter?.call(ta, '窗内值')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // 不推进 1.5s——un-attempted（防抖窗内值，两写面信号净）；输入已置 U（R2）
    expect(useReaderStore.getState().tabs['p15-g']?.unfinalized).toBe(true)
    const closing = requestCloseTab('p15-g')
    // topic 写链比旧 mock 深（prepare→篇链→submit→观察→确认）——排空至收口相落定
    await drain(120)
    expect(world.submitCallsArr).toHaveLength(1)
    expect(world.submitCommandsArr).toContain('annotation-comment-save')
    expect(mocks.annoUpdate).not.toHaveBeenCalled()
    expect(repos.annotations.findById(anno.id)?.comment).toBe('窗内值')
    // U=1 → confirm 相；点「是」放行
    expect(useReaderStore.getState().tabs['p15-g']?.closing?.phase).toBe('confirm')
    chooseCloseTabDecision('p15-g', true)
    await expect(closing).resolves.toBe(true)
  })
})
