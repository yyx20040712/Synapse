// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6 切片 G] switch-gate 常规档矩阵（复审条件 C1/F5c——
 * 文件级 vi.mock(isolation-build) 一文件一档位：本文件锁 HISTORY_ISOLATION_BUILD=false，
 * 隔离档矩阵在 switch-gate-isolation.test.ts）。
 *
 * 锁面：常规构建与显式 off 档=零门装配的单点证词——verdict 恒 'pass'、三守卫
 * 恒返回 false、零 toast（toastStoreSpy 零调用——门件经 toast-store 直连，
 * Toast.tsx 模块入口的 toastSpy 捕获不到本件输出）。always-active。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: false }))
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

beforeEach(() => {
  toastStoreSpy.mockClear()
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('W6 常规档：verdict 恒 pass（构建位 false 单点短路——零门装配）', () => {
  it('无桥无凭证（缺省 jsdom 形态）：verdict=pass', () => {
    expect(topicSwitchGateVerdict()).toBe('pass')
  })

  it('即使桥在场（backend=reader）：构建位 false 仍单点短路 pass（不依赖调用方判档）', async () => {
    const { configureReaderHistoryBackend } = await import(
      '../../../src/renderer/shared/history/reader-history-backend'
    )
    window.apiHistoryIsolation = {
      start: async () => ({ ok: true as const, data: { workspaceId: 'default', snapshot: null as never } })
    } as unknown as NonNullable<typeof window.apiHistoryIsolation>
    configureReaderHistoryBackend('reader')
    try {
      expect(topicSwitchGateVerdict()).toBe('pass')
    } finally {
      configureReaderHistoryBackend('off')
      delete window.apiHistoryIsolation
    }
  })
})

describe('W6 常规档：三守卫恒 false 且零 toast（原切换行为逐位不变）', () => {
  it('blockTopicSwitchUnlessFinalized：false+零 toast', () => {
    expect(blockTopicSwitchUnlessFinalized()).toBe(false)
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })

  it('blockFolderScopeSwitchUnlessFinalized：异值 false+零 toast（门不装配时异值切换照常放行）', () => {
    expect(
      blockFolderScopeSwitchUnlessFinalized({ kind: 'folder', folderId: 'f-1' }, undefined)
    ).toBe(false)
    expect(
      blockFolderScopeSwitchUnlessFinalized(undefined, { kind: 'folder', folderId: 'f-1' })
    ).toBe(false)
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })

  it('blockFolderScopeSwitchUnlessFinalized：同值豁免 false（sameFolderScope 委托键）', () => {
    expect(
      blockFolderScopeSwitchUnlessFinalized({ kind: 'folder', folderId: 'f-1' }, { kind: 'folder', folderId: 'f-1' })
    ).toBe(false)
    expect(blockFolderScopeSwitchUnlessFinalized(undefined, undefined)).toBe(false)
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })

  it('blockGraphSwitchUnlessFinalized：异 id false+零 toast；同 id 豁免 false', () => {
    expect(blockGraphSwitchUnlessFinalized('f-2', 'f-1')).toBe(false)
    expect(blockGraphSwitchUnlessFinalized('f-1', 'f-1')).toBe(false)
    expect(toastStoreSpy).not.toHaveBeenCalled()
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
