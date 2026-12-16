// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6 切片 G] switch-gate 判定矩阵（W12-E2 02d：档位短路退役——
 * verdict 按现态单点判定，无桥/坏桥不直通；隔离档孪生矩阵在
 * switch-gate-isolation.test.ts）。
 *
 * 锁面：第零级空课题豁免（W5 参与面五类全空 ∧ W1 两侧零单元→pass，不要求桥与
 * 凭证）；参与者非空（lineage 会话图内容承载）缺凭证→blocked——桥缺席/在场均
 * 不直通；值级豁免键先于门判定（同图同夹）；三守卫 toast 恰一次、文案常量原样。
 * 纯同步只读：verdict 不触传输（零 start/snapshot 面可达）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastStoreSpy } from '../../utils/api-client-mock'
makeApiStub({})

import {
  TOPIC_SWITCH_FINALIZE_BUSY,
  TOPIC_SWITCH_FINALIZE_REQUIRED,
  TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH,
  blockFolderScopeSwitchUnlessFinalized,
  blockGraphSwitchUnlessFinalized,
  blockTopicSwitchUnlessFinalized,
  topicSwitchGateVerdict
} from '../../../src/renderer/app/topic-finalize/switch-gate'
import { sameFolderScope } from '../../../src/renderer/features/library/library.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

beforeEach(() => {
  toastStoreSpy.mockClear()
  resetLineageSessionsForTests()
})

afterEach(() => {
  vi.clearAllMocks()
  resetLineageSessionsForTests()
})

/** 参与者非空最小形态：registry 会话带图内容（可定稿承载——topic-work-empty ③） */
function seedContentSession(): void {
  const entry = lineageRegistry.ensure('f-content')
  entry.data.nodes = [{ id: 'n1', paperId: 'p', title: '图卡', year: 2026, month: 1, slot: 0, folderId: 'f-content', x: 0, y: 0, createdAt: '', updatedAt: '' }]
  lineageRegistry.activate('f-content')
}

describe('W6 verdict 按现态判定（02d 去短路——缺桥不直通）', () => {
  it('全空裸 jsdom（无桥无参与者）：第零级空课题豁免 pass（不要求桥与凭证）', () => {
    expect(window.apiHistoryIsolation).toBeUndefined()
    expect(topicSwitchGateVerdict()).toBe('pass')
  })

  it('参与者非空且无凭证：无桥亦 blocked（不能直通）', () => {
    seedContentSession()
    expect(topicSwitchGateVerdict()).toBe('blocked')
  })

  it('桥在场（backend=reader）仍按现态：非空缺凭证 blocked；清空后全空豁免 pass', async () => {
    const { configureReaderHistoryBackend } = await import(
      '../../../src/renderer/shared/history/reader-history-backend'
    )
    window.apiHistoryIsolation = {
      start: async () => ({ ok: true as const, data: { workspaceId: 'default', snapshot: null as never } })
    } as unknown as NonNullable<typeof window.apiHistoryIsolation>
    configureReaderHistoryBackend('reader')
    try {
      seedContentSession()
      expect(topicSwitchGateVerdict()).toBe('blocked')
      resetLineageSessionsForTests()
      expect(topicSwitchGateVerdict()).toBe('pass') // 全空豁免不要求凭证
    } finally {
      configureReaderHistoryBackend('off')
      delete window.apiHistoryIsolation
    }
  })
})

describe('W6 三守卫（现态判定；toast 恰一次）', () => {
  it('blockTopicSwitchUnlessFinalized：全空 false+零 toast；非空缺凭证 true+REQUIRED 恰一次', () => {
    expect(blockTopicSwitchUnlessFinalized()).toBe(false)
    expect(toastStoreSpy).not.toHaveBeenCalled()
    seedContentSession()
    expect(blockTopicSwitchUnlessFinalized()).toBe(true)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
  })

  it('blockFolderScopeSwitchUnlessFinalized：异值+非空 true；同值豁免 false（值级键先于门）', () => {
    seedContentSession()
    expect(
      blockFolderScopeSwitchUnlessFinalized({ kind: 'folder', folderId: 'f-1' }, undefined)
    ).toBe(true)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(
      blockFolderScopeSwitchUnlessFinalized({ kind: 'folder', folderId: 'f-1' }, { kind: 'folder', folderId: 'f-1' })
    ).toBe(false)
    expect(blockFolderScopeSwitchUnlessFinalized(undefined, undefined)).toBe(false)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1) // 豁免零新 toast
    resetLineageSessionsForTests()
    expect(
      blockFolderScopeSwitchUnlessFinalized({ kind: 'folder', folderId: 'f-1' }, undefined)
    ).toBe(false) // 全空豁免放行
  })

  it('blockGraphSwitchUnlessFinalized：异 id+非空 true（GRAPH 文案）；同 id 豁免 false', () => {
    seedContentSession()
    expect(blockGraphSwitchUnlessFinalized('f-2', 'f-1')).toBe(true)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    expect(blockGraphSwitchUnlessFinalized('f-1', 'f-1')).toBe(false)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1) // 同图豁免零新 toast
  })

  it('busy 与两拦面共用单点出口：busy 文案常量与 REQUIRED 族互异（出口内分流的数据面）', () => {
    expect(TOPIC_SWITCH_FINALIZE_BUSY).not.toBe(TOPIC_SWITCH_FINALIZE_REQUIRED)
    expect(TOPIC_SWITCH_FINALIZE_BUSY).not.toBe(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH)
  })
})

describe('W6 文案三常量（界面裁决原文逐字——裁决书已决 3）', () => {
  it('W6a/W6c 与 W6b 文案有别；busy 三面共用', () => {
    expect(TOPIC_SWITCH_FINALIZE_REQUIRED).toBe('请先到脉络图定稿课题，再切换')
    expect(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH).toBe('请先定稿课题，再切换')
    expect(TOPIC_SWITCH_FINALIZE_BUSY).toBe('定稿进行中，请稍候')
    expect(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH).not.toBe(TOPIC_SWITCH_FINALIZE_REQUIRED)
  })
})

describe('sameFolderScope 值级判别单源（W6 门豁免键委托——第二消费方导出）', () => {
  it('真值表：引用同值/kind+folderId 两字段值级相等；undefined 与对象不等；异 kind 不等', () => {
    const f1 = { kind: 'folder' as const, folderId: 'f-1' }
    expect(sameFolderScope(f1, f1)).toBe(true)
    expect(sameFolderScope(f1, { kind: 'folder', folderId: 'f-1' })).toBe(true)
    expect(sameFolderScope(undefined, undefined)).toBe(true)
    expect(sameFolderScope(f1, undefined)).toBe(false)
    expect(sameFolderScope(undefined, f1)).toBe(false)
    expect(sameFolderScope(f1, { kind: 'folder', folderId: 'f-2' })).toBe(false)
    expect(sameFolderScope({ kind: 'all' }, f1)).toBe(false)
    expect(sameFolderScope({ kind: 'all' }, { kind: 'all' })).toBe(true)
  })
})
