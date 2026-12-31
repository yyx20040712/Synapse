// @vitest-environment jsdom
/**
 * [LG-04→F-UIRES-03 B2·RR1] openFromBus 消费方级测试（INV-20 单入口接缝
 * ——always-active 裸 it，不经 guardedDescribe）。[RR1] 自 lineage-side-panel
 * .test.tsx 拆出（主件 500 行红线——B1 tag-dropdown 拆件先例；语义零改）。
 *
 * 覆盖：带锚请求→locateAnchor 单入口（锚三元组透传，B2 起 aiNoteId 面退役）
 * /无锚请求→openPaper 既有链路（locateAnchor 不介入）/页级降级（resolve
 * page）静默——降级提示归 locateAnchor 内部不重复 toast/无锚打开失败→动作型
 * toast（既有文案保持）。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

import { bindReaderEntryFixture } from './reader-entry-fixture'
import { requestOpenPaper, takePendingOpenPaper } from '../../../src/renderer/shared/open-paper-bus'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'

// 无锚的打开与失败提示已迁到发布端，真实 loader 只在 IPC 边界替身。
const openPaperStub = vi.fn()
makeApiStub({ reader: { open: openPaperStub, listAnnotations: vi.fn(async () => ({ ok: true, data: [] })) } })
const { locateAnchorStub } = vi.hoisted(() => ({ locateAnchorStub: vi.fn() }))
let unbind: () => void
vi.mock('../../../src/renderer/features/reader/anchors/anchor-locate', () => ({
  locateAnchor: locateAnchorStub
}))

import { showToast } from '../../../src/renderer/shared/ui/toast-store'
import { openFromBus } from '../../../src/renderer/features/reader/anchors/open-paper-anchor'

const flush = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve()
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  locateAnchorStub.mockResolvedValue('exact')
  openPaperStub.mockResolvedValue({ ok: true, data: {
    fileUrl: 'app-file://p-1', fileName: 'p.pdf', title: '原篇', lastReadPage: 3
  } })
  unbind = bindReaderEntryFixture({ activeFolderId: 'f', owns: (id, f) => id === 'p-1' && f === 'f' })
})

afterEach(() => {
  unbind()
  useReaderStore.getState().close()
})

async function publishPlain(): Promise<void> {
  requestOpenPaper('p-1', 'f')
  await flush()
  const req = takePendingOpenPaper()
  if (!req) throw new Error('核准后未发布')
  openFromBus(req)
  await flush()
  expect(openPaperStub.mock.calls).toEqual([[{ paperId: 'p-1' }]])
}

it('消费方级：带锚请求→locateAnchor 单入口（锚三元组透传；openPaper 不重复调）', async () => {
  openFromBus({
    paperId: 'p-1',
    anchor: { quoteText: 'q', prefixText: 'p', suffixText: 's', anchorPage: 2 }
  })
  await flush()
  expect(locateAnchorStub).toHaveBeenCalledWith({
    paperId: 'p-1',
    anchor: { quoteText: 'q', prefixText: 'p', suffixText: 's', anchorPage: 2 }
  })
  expect(openPaperStub).not.toHaveBeenCalled()
})

// [F-LOCATE-01] 视觉停驻恢复：片段锚载荷携带 annotationId（构造单点=
// LineageSidePanel.handleFragmentDblClick——Annotation.id 直传）时，
// openFromBus 必须将其透传至 locateAnchor 的 target 顶层字段（exact 层
// flashAnnotation 滚动+闪烁的滚动目标锚——缺省则 exact 只完成页级停驻）
it('消费方级：[F-LOCATE-01] 带锚载荷含 annotationId→locateAnchor 收到 target.annotationId（exact 层滚动目标锚透传）', async () => {
  openFromBus({
    paperId: 'p-1',
    anchor: { quoteText: 'q', prefixText: 'p', suffixText: 's', anchorPage: 1, annotationId: 'a-1' }
  })
  await flush()
  expect(locateAnchorStub).toHaveBeenCalledWith({
    paperId: 'p-1',
    anchor: { quoteText: 'q', prefixText: 'p', suffixText: 's', anchorPage: 1, annotationId: 'a-1' },
    annotationId: 'a-1'
  })
})

it('消费方级：无锚请求→openPaper 既有链路（locateAnchor 不介入）', async () => {
  await publishPlain()
  expect(useReaderStore.getState().tabs['p-1']?.page).toBe(3)
  expect(locateAnchorStub).not.toHaveBeenCalled()
})

it('消费方级：页级降级（resolve page）静默——降级提示归 locateAnchor 内部，不重复 toast', async () => {
  locateAnchorStub.mockResolvedValue('page')
  openFromBus({ paperId: 'p-1', anchor: { quoteText: 'q', prefixText: '', suffixText: '' } })
  await flush()
  expect(showToast).not.toHaveBeenCalled()
})

it('消费方级：无锚打开失败→动作型 toast（既有文案保持）', async () => {
  openPaperStub.mockRejectedValue(new Error('文件不存在'))
  await publishPlain()
  expect(locateAnchorStub).not.toHaveBeenCalled()
  expect(showToast).toHaveBeenCalledTimes(1)
  expect(showToast).toHaveBeenCalledWith('文件不存在', 'error')
})
