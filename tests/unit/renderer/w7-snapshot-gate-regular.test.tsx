// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W7b] 快照导入前置门·无桥世界（真实 App 组合根；无隔离 mock、
 * 无隔离桥；挂载链桩=W7 返工 F8 共享夹具）。锁面：B8 原门（quitDirty/两域 U/
 * 篇链待写）照常拦、照常放行；[W12-E2 02d] W6 verdict 无档位短路——本世界课题
 * 面全空（无 registry 会话内容、无凭证）由第零级空课题豁免放行（不要求桥）；
 * W6 课题定稿文案零出现（verdict 纯谓词零 toast，文案常量不穿透）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act } from 'react'
import {
  clickImport,
  NOOP_OK,
  resetGateCommonEnv,
  settle,
  stubApi,
  teardownGateHost,
  toastSpy,
  toastStoreSpy
} from './w7-snapshot-gate-fixture'

import { makeTab } from '../../utils/factories'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { hasPendingNavigationWork } from '../../../src/renderer/app/folder-work'

beforeEach(() => {
  resetGateCommonEnv()
  // [02d] W6 verdict 无短路——第零级豁免按现态判定：域态逐格复位（隔离孪生同口径）
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
  resetLineageSessionsForTests()
  resetTopicFinalizeIntentsForTests()
})

afterEach(async () => {
  await teardownGateHost()
})

describe('W7b 快照导入前置门·无桥世界', () => {
  it('B8 原门仍拦：U 角标未定稿→blocked 零 importFromFile、文案恰一次', async () => {
    useReaderStore.setState({
      tabs: { 'p-reg': makeTab('p-reg', { unfinalized: true }) },
      order: ['p-reg'],
      activeId: 'p-reg'
    })
    await clickImport()
    expect(stubApi.snapshot.importFromFile).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith('请先定稿保存，再导入快照', 'info')
    expect(toastStoreSpy).not.toHaveBeenCalledWith('请先在文献库、阅读器或脉络图定稿当前文件夹，再切换', 'info')
  })

  it('quitDirty（notes 待写，需打开 tab）→blocked；notes 清后仍拦（打开篇=参与者非空、无凭证不直通）', async () => {
    useReaderStore.setState({
      tabs: { 'p-note': makeTab('p-note', { unfinalized: false }) },
      order: ['p-note'],
      activeId: 'p-note'
    })
    useNotesStore.setState({
      noteByPaper: { 'p-note': { contentMd: 'x', saving: false, savedAt: null, pending: true, saveFailed: false } as never }
    })
    await clickImport()
    expect(stubApi.snapshot.importFromFile).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith('请先定稿保存，再导入快照', 'info')
    useNotesStore.setState({ noteByPaper: {} })
    await clickImport()
    // [02d] W6 verdict 无短路：打开篇在场=可定稿参与者非空、无凭证→零 import、再提示一次
    expect(stubApi.snapshot.importFromFile).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(2)
    expect(toastSpy).toHaveBeenCalledWith('请先定稿保存，再导入快照', 'info')
  })

  it('B8 全空＋课题面全空：第零级空课题豁免放行（不要求桥与凭证）恰一次', async () => {
    await clickImport()
    expect(stubApi.snapshot.importFromFile).toHaveBeenCalledTimes(1)
    expect(toastSpy).not.toHaveBeenCalledWith('请先定稿保存，再导入快照', 'info')
  })

  it('快照导入在途：计入离夹在途工作，落定后解除', async () => {
    let release!: () => void
    stubApi.snapshot.importFromFile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(NOOP_OK)
        })
    )
    await clickImport()
    expect(stubApi.snapshot.importFromFile).toHaveBeenCalledTimes(1)
    expect(hasPendingNavigationWork(), '快照导入在途计入离夹检查').toBe(true)
    await act(async () => {
      release()
    })
    await settle()
    expect(hasPendingNavigationWork(), '导入落定后解除').toBe(false)
  })
})
