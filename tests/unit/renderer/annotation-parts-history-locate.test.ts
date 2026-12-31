// @vitest-environment jsdom
/**
 * 课题历史的阅读器定位（topic-history-locate）对多段标注的投影与落地。
 *
 * 锁点：定位锚携带行的各段（multiAnchor）。撤销删除后的重建行带新行 ID；重做删除与
 * 撤销新增取删前行、不带 ID（不闪已删色块），同样带各段。阅读器未挂时总线请求原样
 * 带各段。无 ID 只到页的行为在 annotation-parts-locate.test.ts 锁定。
 * 单元为纯投影与派发口，不建库、不走历史协调器（两族端到端见 w11-r-locate-dispatch）。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { bindReaderEntryFixture } from './reader-entry-fixture'
import { dispatchReaderHistoryLocate, readerHistoryLocateTarget } from '../../../src/renderer/features/reader/anchors/topic-history-locate'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { takePendingOpenPaper } from '../../../src/renderer/shared/open-paper-bus'
import type { Annotation } from '../../../src/shared/models/annotation'
import type { TopicHistoryChange, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import { MULTI_ANCHOR, multiRow } from './annotation-parts-fixture'

makeApiStub({ reader: {
  open: vi.fn(), listAnnotations: vi.fn(async () => ({ ok: true, data: [] })),
  saveProgress: vi.fn(async () => ({ ok: true, data: null }))
} })

const PAPER = 'p-1'
const WORKSPACE = 'default'

function unit(command: string, forward: TopicHistoryChange, undo: TopicHistoryChange): TopicHistoryUnit {
  return { unitId: 'u-del', domain: 'reader', scopeId: [PAPER], command, forward, inverse: { undo, redo: {} } }
}
const deletionOf = (row: Annotation): TopicHistoryChange => ({
  kind: 'annotation-delete', workspaceId: WORKSPACE, paperId: PAPER, annotationId: row.id, annotation: row
})

/** 多段标注行被删除后撤销重建得到的行（新 id）。 */
const rebuilt = multiRow('m-rebuilt', PAPER)
const deleteUnit = unit('annotation-delete', deletionOf(rebuilt), {})
const createUnit = unit('annotation-create', {}, deletionOf(rebuilt))

let unbind: () => void

beforeEach(() => {
  vi.clearAllMocks()
  takePendingOpenPaper()
  unbind = bindReaderEntryFixture({ activeFolderId: 'f', owns: (id, folder) => id === PAPER && folder === 'f' })
  useReaderStore.setState({ tabs: {}, order: [], activeId: null, noteHighlight: null })
})

afterEach(() => {
  unbind()
  useReaderStore.getState().close()
})

it('撤销删除（重建行）带新行 ID 传各段；重做删除与撤销新增取删前行，不带 ID 也传各段', () => {
  expect(readerHistoryLocateTarget({ type: 'upsert', annotation: rebuilt }, deleteUnit)).toEqual({
    paperId: PAPER,
    anchor: { ...MULTI_ANCHOR, annotationId: rebuilt.id }
  })
  const redo = readerHistoryLocateTarget({ type: 'remove', id: rebuilt.id }, deleteUnit)
  expect(redo).toEqual({ paperId: PAPER, anchor: MULTI_ANCHOR })
  expect(redo?.anchor).not.toHaveProperty('annotationId')
  expect(readerHistoryLocateTarget({ type: 'remove', id: rebuilt.id }, createUnit)).toEqual({ paperId: PAPER, anchor: MULTI_ANCHOR })
})

it('阅读器未挂：总线请求携带各段（删前行不带 ID）', () => {
  useReaderStore.setState({
    tabs: { [PAPER]: makeTab(PAPER, { instanceId: 'instance-p-1', folderId: 'f' }) },
    order: [PAPER],
    activeId: null
  })
  const target = readerHistoryLocateTarget({ type: 'remove', id: rebuilt.id }, deleteUnit)
  if (target === null || target.anchor === null) throw new Error('删前行应有定位锚')
  dispatchReaderHistoryLocate(target)
  expect(takePendingOpenPaper()).toEqual({ paperId: PAPER, anchor: MULTI_ANCHOR })
})
