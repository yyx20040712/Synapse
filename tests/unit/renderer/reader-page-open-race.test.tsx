// @vitest-environment jsdom
/**
 * [sr2-lg-08] ReaderPage 挂载时序竞态回归锁（锁定合约，always-active——
 * 不经 guardedDescribe，ADR-0017 裁决 3）。
 *
 * 脉络双击发生在 ReaderPage 挂载前。旧实现依赖挂载时重发第二事件，曾丢失目标。
 * T6.2 改为核准后先准备真实实例，挂载只领定位；有锚和无锚都须恰好打开一次。
 * 保留真实总线、store、ReaderPage；只隔离 IPC 和 PDF 绘制，定位精度另见 S5。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

import { bindReaderEntryFixture } from './reader-entry-fixture'
const { reader } = makeApiStub({ reader: {
  open: vi.fn(async ({ paperId }: { paperId: string }) => ({ ok: true, data: {
    title: paperId, fileName: `${paperId}.pdf`, fileUrl: `app-file://${paperId}`, lastReadPage: 4
  } })),
  listAnnotations: vi.fn(async () => ({ ok: true, data: [] })), saveProgress: vi.fn(async () => ({ ok: true, data: null }))
} })

vi.mock('../../../src/renderer/features/reader/state/PdfDocProvider', () => ({
  PdfDocProvider: () => null
}))

vi.mock('../../../src/renderer/features/reader/view/PageColumn', () => ({
  PageColumn: () => null,
  nearestPage: () => 0
}))

import { ReaderPage } from '../../../src/renderer/features/reader/view/ReaderPage'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { requestOpenPaperAnchored, takePendingOpenPaper } from '../../../src/renderer/shared/open-paper-bus'

let root: Root | null = null
let host: HTMLDivElement | null = null
let unbind: () => void

function mount(element: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(element)
  })
}

const flush = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  // 模块级闩锁单例跨用例复位（消费式清空——open-paper-bus 无重置口）
  takePendingOpenPaper()
  useReaderStore.setState({
    tabs: {},
    order: [],
    activeId: null,
    noteHighlight: null
  })
  reader.open.mockClear()
  useReaderStore.setState({ researchOpen: false, scrollRequest: null })
  unbind = bindReaderEntryFixture({ activeFolderId: 'f', owns: (id, f) => f === 'f' && ['p1', 'p2'].includes(id) })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  unbind()
  useReaderStore.getState().close()
  vi.useRealTimers()
})

describe('ReaderPage 挂载时序 —— 打开请求消费 vs 监听器注册（sr2-lg-08）', () => {
  it('带锚闩锁：先打开再挂载，定位原篇且不重发', async () => {
    requestOpenPaperAnchored({
      paperId: 'p1', anchor: { quoteText: '竞态锚文', prefixText: '', suffixText: '', anchorPage: 0 }
    }, 'f')
    await flush()
    expect(useReaderStore.getState().activeId).toBe('p1')
    mount(<ReaderPage />)
    await flush()
    expect(reader.open.mock.calls).toEqual([[{ paperId: 'p1' }]])
    expect(useReaderStore.getState().tabs.p1?.page).toBe(0)
    expect(takePendingOpenPaper()).toBeNull()
  })

  it('无锚闩锁：打开一次，挂载不重置原阅读页', async () => {
    requestOpenPaperAnchored({ paperId: 'p2' }, 'f')
    mount(<ReaderPage />)
    await flush()
    expect(reader.open.mock.calls).toEqual([[{ paperId: 'p2' }]])
    expect(useReaderStore.getState().tabs.p2?.page).toBe(4)
    expect(useReaderStore.getState().scrollRequest).toBeNull()
    expect(takePendingOpenPaper()).toBeNull()
  })
})
