// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6c] prepareWorkspaceSwitch 的 B8 档 busy 半例（复审条件
 * C3/裁决书已决 9/N5 修正口径：隔离档真实 flight 为正式用例
 * 〔workspace-switch-isolation.test.ts〕；B8 档无法产生真实 flight——
 * runTopicGlobalFinalize 在非隔离档直接 unavailable——本件以 vi.mock 注入
 * topicFinalizeBusy=true 单列，**非真实集成**，回执申报）。
 *
 * 锁面：W5r1 互斥是 prepare 外层必经（B8 档同一路径）——busy=true 时
 * prepareWorkspaceSwitch 直接 false，零 flush 副作用（notes 读零调用）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: false }))
const mocks = vi.hoisted(() => ({
  topicFinalizeBusy: vi.fn(() => true)
}))
/** 类型仅取 actual 的形状（运行时经 importOriginal 返回同模块——toolbar-finalize-routing 同型）。 */
type FinalizeCoordinatorModule = {
  topicFinalizeBusy: (...args: unknown[]) => boolean
}
vi.mock('../../../src/renderer/app/topic-finalize/finalize-coordinator', async (importOriginal) => {
  const actual = await importOriginal<FinalizeCoordinatorModule & Record<string, unknown>>()
  return { ...actual, topicFinalizeBusy: mocks.topicFinalizeBusy }
})
import { makeApiStub } from '../../utils/api-client-mock'

const mocksApi = vi.hoisted(() => ({ notesGet: vi.fn() }))
makeApiStub({ notes: { get: mocksApi.notesGet } })

import { prepareWorkspaceSwitch } from '../../../src/renderer/app/workspace-switch'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.topicFinalizeBusy.mockImplementation(() => true)
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
})

describe('W6c B8 档 busy 半例（vi.mock 注入——非真实集成，申报面）', () => {
  it('topicFinalizeBusy=true：prepareWorkspaceSwitch 直接 false、零 flush 副作用（W5r1 外层必经）', async () => {
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(mocks.topicFinalizeBusy).toHaveBeenCalledTimes(1)
    expect(mocksApi.notesGet, '互斥早退=零 flush 副作用').not.toHaveBeenCalled()
  })
})
