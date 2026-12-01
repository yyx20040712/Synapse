// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6c] workspace.store switchTo 的 gate/afterSwitch 注入与调用
 * 序（复审条件 C3/N2——既有 workspace.store.test.ts 零改；新用例独立文件）。
 *
 * 锁面（计划 §4 验收 #1/#5/#8 + 裁决书已决 10/N8 防御）：
 * - 门位=幂等后、confirm 前；被拦→false，confirm/prepare/switch/reload 全零、
 *   currentId 不变（F7 强断言）。
 * - 放行调用序（形态 A 口径）=gate→confirm→prepare→release→switch→
 *   afterSwitch→reload；afterSwitch 在 switch 成功后、reload 前同步调用。
 * - 半程窗：switch 抛错→afterSwitch 未调用、reload 未触发（历史未被清机器证词）。
 * - N8 防御：afterSwitch 抛错→reload 必达（main 已切库后 renderer 不得滞留旧课题）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  workspaces: { list: vi.fn(), create: vi.fn(), rename: vi.fn(), switch: vi.fn() }
})

import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'

const WS_A = { id: 'a', name: '课题甲', createdAt: '2026-01-01T00:00:00.000Z', paperCount: 0 }
const WS_B = { id: 'b', name: '课题乙', createdAt: '2026-01-02T00:00:00.000Z', paperCount: 0 }

let reloadSpy: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.clearAllMocks()
  reloadSpy = vi.fn()
  Object.defineProperty(window, 'location', { configurable: true, value: { reload: reloadSpy } })
  vi.spyOn(window, 'confirm').mockImplementation(() => true)
  useWorkspaceStore.setState({ items: [WS_A, WS_B], currentId: 'a', loading: false, error: null })
  stubApi.workspaces.switch.mockResolvedValue({ ok: true, data: { ok: true } })
})

describe('W6c switchTo gate 注入（门位=幂等后、confirm 前）', () => {
  it('gate 拦：confirm 零调用、prepare/release/switch/reload 全零、currentId 不变（F7 强断言）', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const prepare = vi.fn(async () => true)
    const onConfirmed = vi.fn()
    const gate = vi.fn(() => true)
    await expect(
      useWorkspaceStore.getState().switchTo('b', { dirty: true, prepare, onConfirmed, gate })
    ).resolves.toBe(false)
    expect(gate).toHaveBeenCalledTimes(1)
    expect(confirmSpy, '门拦=confirm 弹窗不出现').not.toHaveBeenCalled()
    expect(prepare).not.toHaveBeenCalled()
    expect(onConfirmed).not.toHaveBeenCalled()
    expect(stubApi.workspaces.switch).not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(useWorkspaceStore.getState().currentId, '留旧课题').toBe('a')
    expect(useWorkspaceStore.getState().items).toEqual([WS_A, WS_B])
  })

  it('幂等先于门：点当前课题 gate 零调用零副作用', async () => {
    const gate = vi.fn(() => true)
    await expect(
      useWorkspaceStore.getState().switchTo('a', { dirty: true, gate })
    ).resolves.toBe(false)
    expect(gate).not.toHaveBeenCalled()
    expect(stubApi.workspaces.switch).not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
  })
})

describe('W6c switchTo 调用序（验收 #5——形态 A 口径）', () => {
  it('gate(false)→confirm→prepare→release(onConfirmed)→switch→afterSwitch→reload', async () => {
    const calls: string[] = []
    const gate = vi.fn(() => {
      calls.push('gate')
      return false
    })
    vi.spyOn(window, 'confirm').mockImplementation(() => {
      calls.push('confirm')
      return true
    })
    const prepare = vi.fn(async () => {
      calls.push('prepare')
      return true
    })
    const onConfirmed = vi.fn(async () => {
      calls.push('release')
    })
    stubApi.workspaces.switch.mockImplementation(async () => {
      calls.push('switch')
      return { ok: true as const, data: { ok: true } }
    })
    const afterSwitch = vi.fn(() => {
      calls.push('afterSwitch')
    })
    await expect(
      useWorkspaceStore.getState().switchTo('b', { dirty: true, prepare, onConfirmed, gate, afterSwitch })
    ).resolves.toBe(true)
    expect(calls).toEqual(['gate', 'confirm', 'prepare', 'release', 'switch', 'afterSwitch'])
    expect(reloadSpy, 'reload 在 afterSwitch 之后必达').toHaveBeenCalledTimes(1)
  })

  it('afterSwitch 缺省（undefined）：零操作、switch→reload 照常（B8/常规档零行为变化）', async () => {
    await expect(
      useWorkspaceStore.getState().switchTo('b', { dirty: false })
    ).resolves.toBe(true)
    expect(stubApi.workspaces.switch).toHaveBeenCalledWith({ id: 'b' })
    expect(reloadSpy).toHaveBeenCalledTimes(1)
  })
})

describe('W6c 失败窗与 N8 防御（验收 #8 + 裁决书已决 10）', () => {
  it('switch 抛错（半程窗）：afterSwitch 未调用、reload 未触发（历史未被清的机器证词）', async () => {
    stubApi.workspaces.switch.mockRejectedValue(new Error('装配失败'))
    const afterSwitch = vi.fn()
    await expect(
      useWorkspaceStore.getState().switchTo('b', { dirty: false, afterSwitch })
    ).rejects.toThrow('装配失败')
    expect(afterSwitch, '半程窗清史不执行（afterSwitch 仅成功路径）').not.toHaveBeenCalled()
    expect(reloadSpy, '半程窗不 reload（留旧课题可重试）').not.toHaveBeenCalled()
    expect(useWorkspaceStore.getState().currentId).toBe('a')
  })

  it('afterSwitch 抛错（N8 防御）：reload 必达（try/finally——main 已切库后 renderer 不得滞留旧课题）', async () => {
    const afterSwitch = vi.fn(() => {
      throw new Error('afterSwitch 意外抛错')
    })
    await expect(
      useWorkspaceStore.getState().switchTo('b', { dirty: false, afterSwitch })
    ).rejects.toThrow('afterSwitch 意外抛错')
    expect(reloadSpy, 'reload 必达').toHaveBeenCalledTimes(1)
  })
})
