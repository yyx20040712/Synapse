// @vitest-environment jsdom
/**
 * [T6.2] folder-reader 等强组⑤：历史回显迟到不抢焦（renderer-plan §3 历史定位；
 * w8-reader-history-locate 的承接观察点——提交后定位在导航序号前进后只结算）。
 *
 * 锁点（旧行为先红）：
 * - reader 逆向在命令起点冻结导航序号：成功且定位资格回显后，导航序号已前进
 *   （用户已另导航）→ 只结算（U 置位保留），零定位派发（bus 零请求）；
 * - 导航序号未前进 → 恰一次定位派发（页未挂时经核准链=bus 请求）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  insertAnnotation,
  seedStoreRow,
  dbRow
} from '../../utils/w4-isolation-fixture'
import type { NavigationResult, PaperNavigation } from '../../../src/renderer/app/folder-navigation'
import { runReaderReverseFromTop, resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { readTopicReverseTop } from '../../../src/renderer/shared/history/topic-reverse-top'
import { resetTopicHistoryClientForTests } from "../../../src/renderer/shared/history/topic-history-client"
import { dispatchCommentSave } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { OPEN_PAPER_EVENT, isApprovedPaperEvent, takePendingOpenPaper, type OpenPaperRequest } from '../../../src/renderer/shared/open-paper-bus'
import {
  bindReaderNavigation,
  type ReaderNavPorts
} from '../../../src/renderer/features/reader/reader-navigation'

let navId = 1
const targets: PaperNavigation[] = []
const events: OpenPaperRequest[] = []

// 事件观察挂一次（监听器在文件级注册——不随 beforeEach 累积重复计数）
window.addEventListener(OPEN_PAPER_EVENT, (e) => {
  const d = (e as CustomEvent<OpenPaperRequest>).detail
  if (typeof d?.paperId === 'string') events.push(d)
  expect(isApprovedPaperEvent(e)).toBe(true)
})

beforeEach(() => {
  navId = 1
  targets.length = 0
  events.length = 0
  takePendingOpenPaper()
  resetReaderReverseForTests()
  setupW4IsolationFixture({
    workspaceRef: { current: 'default' },
    submitCalls: () => [],
    submitCommands: () => [],
    submitGate: () => null,
    failRequestIds: () => new Set<number>()
  })
  const ports: ReaderNavPorts = {
    requestFolderNavigation: (t) => {
      targets.push(t)
      // 核准即提交段执行 enter（激活+已核准广播）；迟到抑制在派发口更早拦下
      t.enter({ workspaceId: 'default', generation: 'g', folderId: 'f-a', folderEpoch: 1 }, () => true)
      return Promise.resolve<NavigationResult>('entered')
    },
    currentNavigationId: () => navId,
    canLeaveEditor: () => true,
    activeFolderId: () => 'f-a'
  }
  bindReaderNavigation(ports)
  useReaderStore.setState({ tabs: {}, order: [], activeId: null, scrollRequest: null, noteHighlight: null })
  resetTopicHistoryClientForTests()
})

afterEach(() => {
  bindReaderNavigation()()
  resetReaderReverseForTests()
  teardownW4IsolationFixture()
})

/** W4 建栈：DB+store 注文=B（comment-save 可撤销）；签补已核夹身份（观察核准链）。
 *  基线行先行插入不同注释——保存真实改变业务值才产生 W1 单元（no_change 折叠
 *  零单元）；本地投影结算后才有可撤销顶。 */
async function forwardSave(comment: string): Promise<void> {
  const row = insertAnnotation('基线注释')
  seedStoreRow(row)
  await dispatchCommentSave({ annotation: row, comment, isGenerationCurrent: () => true })
  expect(dbRow(row.id)?.comment).toBe(comment)
  const tab = useReaderStore.getState().tabs[paperId]
  if (tab !== undefined) {
    useReaderStore.setState({
      tabs: { ...useReaderStore.getState().tabs, [paperId]: { ...tab, folderId: 'f-a' } }
    })
  }
}

describe('folder-reader ⑤：历史回显迟到不抢焦', () => {
  it('导航序号未前进：成功回显恰一次定位派发（页未挂=核准链 bus 请求）', async () => {
    await forwardSave('B')
    const top = await readTopicReverseTop('undo')
    if (!top.done) throw new Error('读顶失败: ' + top.reason + ' ' + String(top.detail ?? ''))
    const ok = await runReaderReverseFromTop(top.top)
    expect(ok).toBe(true)
    // 提交后定位：页未挂 → 不直达，走核准链恰一次
    expect(targets).toHaveLength(1)
    expect(targets[0]).toMatchObject({ kind: 'paper', targetFolderId: 'f-a', paperId })
    expect(useReaderStore.getState().tabs[paperId]?.unfinalized).toBe(true)
    expect(events).toHaveLength(1)
  })

  it('导航序号已前进（迟到回显）：只结算不派发——零定位请求、零事件', async () => {
    await forwardSave('B')
    const top = await readTopicReverseTop('undo')
    if (!top.done) throw new Error('读顶失败: ' + top.reason + ' ' + String(top.detail ?? ''))
    const started = runReaderReverseFromTop(top.top)
    // 命令在途（冻结序号=1）用户已另导航
    navId = 2
    expect(await started).toBe(true)
    // 结算保留：U 置位仍在；定位派发为零（不抢焦）
    expect(useReaderStore.getState().tabs[paperId]?.unfinalized).toBe(true)
    expect(targets).toHaveLength(0)
    expect(events).toHaveLength(0)
    expect(takePendingOpenPaper()).toBeNull()
  })
})
