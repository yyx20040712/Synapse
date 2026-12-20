import { expect } from 'vitest'
import { act } from 'react'
import { waitForFolderSelection } from '../../../src/renderer/app/folder-navigation'
import * as ModeBarModule from '../../../src/renderer/features/lineage/LineageModeBar'
import { useLineageViewStore, type LineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { isCurrentFinalized, runTopicGlobalFinalize } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
import { defaultLineTypeNames, type LineageNode } from '../../../src/shared/models/lineage'
import type { LineageGraphRes } from '../../../src/shared/ipc/schemas'

/** [W12-E3 批01b·D1=A 门族] 真桥＋凭证建立（目标图先物化——01a §7.2 捕获集边界；
 *  分层验证：runTopicGlobalFinalize 终态成功且 isCurrentFinalized() 真锁进本格） */
import { installGateBridge } from './folder-gate-bridge'

async function establishCredential(): Promise<void> {
  installGateBridge('default', 'mode-focus-gate:1')
  configureReaderHistoryBackend('reader')
  resetTopicHistoryClientForTests()
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome, '前提：真实定稿终态成功').toBe('success')
  expect(isCurrentFinalized(), '分层验证：封口回显后凭证谓词为真').toBe(true)
}

/** 目标 API 的最小类型说明（B5 视图复位和清空聚焦按钮的断言入口） */
type ViewStoreTarget = LineageViewStore & {
  /** §2.2 #26、§5.2：课题切换复位——清全部集合并归 browse（不复用 resetForMount） */
  resetForWorkspace(): void
}
type ModeBarModuleTarget = typeof ModeBarModule & {
  /** §3.1：LineageModeBar 同文件导出清空聚焦子件（父工具栏在规定槽位渲染） */
  LineageFocusClearButton?: () => JSX.Element
}

const MAIN = '__main__'
const B = 'f-b'

function node(id: string, folderId: string = MAIN): LineageNode {
  return { id, paperId: `paper-${id}`, title: `节点${id}`, year: 2022, x: 1, y: 1, month: 9, slot: 0, folderId, createdAt: 't', updatedAt: 't' }
}
const graphOf = (nodes: LineageNode[]): LineageGraphRes =>
  ({ nodes, edges: [], paperMetrics: {}, pubNos: {}, tagNames: {}, lineTypeNames: defaultLineTypeNames(), floatingNotes: [] })
const settle = async (turns = 10): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

const view = () => useLineageViewStore.getState() as ViewStoreTarget

/** 清空聚焦子件（§3.1：LineageModeBar 同文件导出）——导出在场是断言面，缺失即红 */
const focusClearButton = (): (() => JSX.Element) => {
  const Clear = (ModeBarModule as ModeBarModuleTarget).LineageFocusClearButton
  expect(Clear, 'LineageModeBar 应导出清空聚焦子件 LineageFocusClearButton（§3.1）').toBeTypeOf('function')
  return Clear as unknown as () => JSX.Element
}
/** 清空聚焦钮（设计稿未指定 testid——按可访问名「清空聚焦」定位：文本或 aria-label 任一命中） */
const CLEAR_NAME = '清空聚焦'
const findClear = (host: HTMLDivElement | null): HTMLButtonElement | null =>
  Array.from(host?.querySelectorAll('button') ?? []).find(
    (b) => b.textContent?.trim() === CLEAR_NAME || b.getAttribute('aria-label') === CLEAR_NAME
  ) ?? null

export { B, MAIN, establishCredential, findClear, focusClearButton, graphOf, node, settle, view }

/** 反例也等整次导航落定；不能因为原来就在来源图而提前断言没有切走。 */
export async function pickHostFolder(host: HTMLElement, id: string): Promise<void> {
  act(() => { host.querySelector<HTMLButtonElement>('[data-testid="lineage-nav-graph"]')!.click() })
  await act(async () => {
    host.querySelector<HTMLButtonElement>(`[data-testid="lineage-nav-graph-menu"] [data-folder-id="${id}"]`)!.click()
    await waitForFolderSelection()
    await settle()
  })
}
