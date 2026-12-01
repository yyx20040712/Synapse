// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W7b] 快照导入前置门·常规档负向（真实 App 组合根；无隔离
 * mock——HISTORY_ISOLATION_BUILD 实值 false、无隔离桥；挂载链桩=W7 返工 F8
 * 共享夹具）。锁面：W7b 只扩隔离档——常规构建 topicSwitchGateVerdict 单点短
 * 路 'pass'（零门装配），B8 原门（quitDirty/两域 U/篇链待写）照常拦、照常放
 * 行；W6 课题定稿文案零出现（文案常量不跨档穿透）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clickImport,
  resetGateCommonEnv,
  stubApi,
  teardownGateHost,
  toastSpy,
  toastStoreSpy
} from './w7-snapshot-gate-fixture'

import { makeTab } from '../../utils/factories'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { HISTORY_ISOLATION_BUILD } from '../../../src/shared/history/isolation-build'

beforeEach(() => {
  expect(HISTORY_ISOLATION_BUILD).toBe(false)
  resetGateCommonEnv()
})

afterEach(async () => {
  await teardownGateHost()
})

describe('W7b 快照导入前置门·常规档', () => {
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
    expect(toastStoreSpy).not.toHaveBeenCalledWith('请先到脉络图定稿课题，再切换', 'info')
  })

  it('quitDirty（notes 待写，需打开 tab）→blocked；U 清零后放行恰一次', async () => {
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
    expect(stubApi.snapshot.importFromFile).toHaveBeenCalledTimes(1)
  })

  it('B8 全空：门放行（无隔离桥=verdict 常规短路，零 W6 概念参与）', async () => {
    await clickImport()
    expect(stubApi.snapshot.importFromFile).toHaveBeenCalledTimes(1)
    expect(toastSpy).not.toHaveBeenCalledWith('请先定稿保存，再导入快照', 'info')
  })
})
