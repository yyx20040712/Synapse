// @vitest-environment jsdom
/**
 * [SR2-C-06] PaperDetailPanel —— 库侧笔记编辑面下线（测试：锁定合约）
 *
 * 覆盖：旧编辑面移除（无「打开笔记」/无 NotesPanel 挂载面）；替代入口
 * 「去阅读器写笔记」→ open-paper-bus 总线事件（App 切视图+ReaderPage 打开链
 * 既有）；导出/增强面不受影响（runAction 面回归锚）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { guardedDescribe } from '../../utils/guard'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeDetail } from '../../utils/factories'

const stubApi = makeApiStub({
  library: { detail: vi.fn() },
  // [T6.2] 「去阅读器写笔记」真实核准链（发布端口→统一进入判定）同夹核篇的
  // 具名 folderContext 桥桩——makeFolderBridge 单点按本件已核 C CAS
  workspaces: { folderContext: vi.fn() },
  enrich: { fetch: vi.fn() },
  export_: { report: vi.fn(), bibtex: vi.fn(), corpus: vi.fn() },
  system: { openExternal: vi.fn() }
})

import { PaperDetailPanel } from '../../../src/renderer/features/library/PaperDetailPanel'
import { installCommandFolder } from './folder-command-fixture'
import { makeFolderBridge } from './folder-scope-fixture'
import { bindLocalEntryPorts, flushAct } from './local-entry-fixture'
import { OPEN_PAPER_EVENT } from '../../../src/renderer/shared/open-paper-bus'

let root: Root | null = null
let host: HTMLDivElement | null = null
/** [T6.2] 局部发布端口解绑（afterEach 成对撤销） */
let unbindEntryPorts: () => void = () => undefined

function mountPanel(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(<PaperDetailPanel paperId="paper-1" />)
  })
}

beforeEach(() => {
  installCommandFolder('default', 'detail:1', '__main__')
  vi.clearAllMocks()
  stubApi.library.detail.mockResolvedValue({ ok: true, data: makeDetail() })
  // [T6.2] 同夹核篇桥（与 installCommandFolder 同一已核 C 显式 CAS——不自动放行）
  stubApi.workspaces.folderContext.mockImplementation(
    makeFolderBridge({ workspaceId: 'default', generation: 'detail:1', folderId: '__main__', folderEpoch: 0 })
  )
  // [T6.2] open-paper-bus 发布端口显式装配（未装配=产品语义拒绝——独立挂载宿主
  // 的局部消费端口；端口实现=真实 app 判定函数薄导入）
  unbindEntryPorts = bindLocalEntryPorts()
})

afterEach(() => {
  unbindEntryPorts()
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
})

guardedDescribe('SR2-C-06', 'PaperDetailPanel —— 库侧编辑面下线', () => {
  it('旧编辑面移除：无「打开笔记」按钮、无 NotesPanel 挂载面', async () => {
    mountPanel()
    await act(async () => {
      await Promise.resolve()
    })
    expect(host?.textContent).not.toContain('打开笔记')
    expect(host?.textContent).not.toContain('收起笔记')
    expect(host?.querySelector('textarea[aria-label="笔记正文"]')).toBeNull()
  })

  it('替代入口：点击「去阅读器写笔记」→ open-paper-bus 总线事件（paperId 载荷）', async () => {
    mountPanel()
    await act(async () => {
      await Promise.resolve()
    })
    const opened: string[] = []
    const handler = (e: Event): void => {
      opened.push((e as CustomEvent<{ paperId: string }>).detail?.paperId)
    }
    window.addEventListener(OPEN_PAPER_EVENT, handler)
    try {
      const btn = Array.from(host?.querySelectorAll('button') ?? []).find(
        (b) => b.textContent === '去阅读器写笔记'
      )
      expect(btn).not.toBeUndefined()
      act(() => {
        btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      // [T6.2] 真实核准链（发布端口→统一进入判定→主端核篇→核准提交段广播）
      // 的异步落定沿——显式 act 交接，非超时等待；断言零改
      await flushAct()
      expect(opened).toEqual(['paper-1'])
    } finally {
      window.removeEventListener(OPEN_PAPER_EVENT, handler)
    }
  })

  it('导出面不受影响：三可见入口（报告/BibTeX/语料 md）+DOI 隐藏负向断言', async () => {
    mountPanel()
    await act(async () => {
      await Promise.resolve()
    })
    const text = host?.textContent ?? ''
    expect(text).toContain('导出读书报告')
    expect(text).toContain('导出 BibTeX')
    expect(text).toContain('导出语料 md')
    // DOI 为 null 的夹具下入口必须隐藏（deepseek W1：负向断言补全回归锚）
    expect(text).not.toContain('打开 DOI 页')
  })
})
