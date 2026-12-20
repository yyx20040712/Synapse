// @vitest-environment jsdom
/**
 * [F-FOLDERFLOW-01] 切换前确认水位补核（主成功、重试与接线族）——经
 * prepareWorkspaceSwitch 真实入口观察：首次 ACK 未达时补核分支补真实 ACK(N)
 * →只读 start 核实→推进本地 L→本轮留在原处并提示再次选择目标课题；普通写入
 * 的确认失败/读失败/等待窗取号均可重试且不推进；无绑定或 L=N 常态零新增 IPC
 * （对照断言并入首条真实旅程——原版在该旅程的欠确认段放行即红）；switchTo
 * 接线不自动续切。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toastStoreSpy } from '../../utils/api-client-mock'
import {
  drainUntil,
  expectConfirmedThrough,
  expectNotConfirmedThrough,
  releaseHeldStarts,
  seedDirtyNote,
  setupAckWorld,
  workspaceSwitchSpy,
  world
} from './workspace-switch-ack-world'
import { configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
import { peekTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import { prepareWorkspaceSwitch, clearAllMemoryHistoryForSwitch } from '../../../src/renderer/app/workspace-switch'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { resetFixtureFolder } from '../../utils/renderer-fixture-folder'

const CONFIRMED = '已核实保存结果，请再次选择目标课题'
const CONFIRM_FAILED = '保存结果核实未完成，请稍后重试切换课题'

beforeEach(() => {
  vi.clearAllMocks()
  setupAckWorld()
})

afterEach(() => {
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
  resetFixtureFolder()
})

describe('F-FOLDERFLOW-01 补核主路（真实入口=prepareWorkspaceSwitch；严格桥回包观察）', () => {
  it('首次 ACK 未达：同轮补真实 ACK(N)→start 核实→推进 L→提示再选目标课题→false；再点走原门 true 且零新增 IPC', async () => {
    await seedDirtyNote('p-ack', '补核主路正文')
    world.ackScript = ['fail']
    world.ackDefault = 'ok'
    const first = await prepareWorkspaceSwitch()
    // 对照（旧已绿同事实）：真实总评写提交恰一笔、其 ACK 调用已发生
    expect(world.version).toBe(1)
    expect(world.submitRequestIds).toEqual([1])
    // 补核分支：本轮总返回 false（不自动续切）
    expect(first).toBe(false)
    // 恰一补 ACK(N=1)＋恰一 start 核实（另一次=首次绑定）；主端 H=1 已记账
    expect(world.ackCalls).toEqual([1, 1])
    expect(world.startCalls).toBe(2)
    expect(world.confirmedThrough).toBe(1)
    expectConfirmedThrough(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRMED, 'info')
    // 下次走原门：L=N 常态放行，零新增 ACK/start
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    expect(world.ackCalls).toEqual([1, 1])
    expect(world.startCalls).toBe(2)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
  })

  it('补确认持续失败：每轮 false、不读 start、L 不推进；故障解除后同轮补核成功再点放行', async () => {
    await seedDirtyNote('p-ack', '持续失败正文')
    world.ackScript = ['fail']
    world.ackDefault = 'fail'
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(world.ackCalls).toEqual([1, 1])
    expect(world.startCalls).toBe(1)
    expectNotConfirmedThrough(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRM_FAILED, 'error')
    // 再点：补确认仍失败（提示可重试、状态不劣化）
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(world.ackCalls).toEqual([1, 1, 1])
    expect(world.startCalls).toBe(1)
    expectNotConfirmedThrough(1)
    // 故障解除：下一轮补核成功（仍留原处提示），再点放行
    world.ackDefault = 'ok'
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRMED, 'info')
    expectConfirmedThrough(1)
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
  })

  it('ACK 正回执但 start 读失败：不提前推进 L；修复后补核重查成功', async () => {
    await seedDirtyNote('p-ack', '读失败正文')
    world.ackScript = ['fail']
    world.ackDefault = 'ok'
    world.startOverride = { throws: true }
    world.startOverrideFromCall = 2
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(world.ackCalls).toEqual([1, 1])
    expect(world.startCalls).toBe(2)
    expectNotConfirmedThrough(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRM_FAILED, 'error')
    // 读恢复：再点补核按原路径重查（主端重复确认幂等）→成功→再点放行
    world.startOverride = null
    world.startOverrideFromCall = null
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(world.ackCalls).toEqual([1, 1, 1])
    expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRMED, 'info')
    expectConfirmedThrough(1)
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
  })
})

describe('F-FOLDERFLOW-01 真实旅程（未绑定→正常保存确认常态→新篇欠确认补核——对照断言并入）', () => {
  it('未绑定放行→正常保存 #1 确认成功 L=N 零新增 IPC→新篇 #2 首次 ACK 失败同轮补核留页→再次选择走原门', async () => {
    // ① 未绑定（对照）：prepare 照常放行，零 IPC 零提示
    expect(peekTopicHistorySession()).toBeNull()
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    expect(world.ackCalls).toEqual([])
    expect(world.startCalls).toBe(0)
    expect(toastStoreSpy).not.toHaveBeenCalled()
    // ② 正常保存（对照）：#1 提交且确认成功——L=N 常态再放行，零补核动作
    await seedDirtyNote('p-clean', '常态正文')
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    expect(world.ackCalls).toEqual([1])
    expect(world.startCalls).toBe(1)
    expectConfirmedThrough(1)
    expect(toastStoreSpy).not.toHaveBeenCalled()
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    expect(world.ackCalls).toEqual([1])
    expect(world.startCalls).toBe(1)
    expect(toastStoreSpy).not.toHaveBeenCalled()
    // ③ 新一篇保存：#2 提交但首次 ACK 失败——同轮进入补核（红：原版在此直接放行）
    await seedDirtyNote('p-gap', '欠确认正文')
    world.ackScript = ['fail']
    world.ackDefault = 'ok'
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(world.submitRequestIds).toEqual([1, 2])
    // 恰一补 ACK(2)＋恰一 start 核实（另两次=两次绑定）；主端 H=2 已记账
    expect(world.ackCalls).toEqual([1, 2, 2])
    expect(world.startCalls).toBe(2)
    expect(world.confirmedThrough).toBe(2)
    expectConfirmedThrough(2)
    expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRMED, 'info')
    // 下次走原门：L=N 常态放行，零新增 ACK/start
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    expect(world.ackCalls).toEqual([1, 2, 2])
    expect(world.startCalls).toBe(2)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
  })
})

describe('F-FOLDERFLOW-01 两入口共用接线（switchTo→prepare 同门）', () => {
  it('dirty 确认后进入补核分支：switchTo false、零 switch IPC、零 reload、留原课题；下次同门放行才切换', async () => {
    const locationDescriptor = Object.getOwnPropertyDescriptor(window, 'location')
    const confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => true)
    try {
      workspaceSwitchSpy.mockResolvedValue({ ok: true as const, data: { ok: true } })
      const reloadSpy = vi.fn()
      Object.defineProperty(window, 'location', { configurable: true, value: { reload: reloadSpy } })
      useWorkspaceStore.setState({
        items: [
          { id: 'ws-a', name: '课题甲', createdAt: '2026-01-01T00:00:00.000Z', paperCount: 0 },
          { id: 'ws-b', name: '课题乙', createdAt: '2026-01-02T00:00:00.000Z', paperCount: 0 }
        ],
        currentId: 'ws-a',
        loading: false,
        error: null
      })
      await seedDirtyNote('p-wire', '接线正文')
      world.ackScript = ['fail']
      world.ackDefault = 'ok'
      const first = await useWorkspaceStore.getState().switchTo('ws-b', {
        dirty: true,
        prepare: prepareWorkspaceSwitch,
        afterSwitch: clearAllMemoryHistoryForSwitch
      })
      // 补核分支：不自动续切（零 switch IPC、零 reload），本轮留原处
      expect(first).toBe(false)
      expect(workspaceSwitchSpy).not.toHaveBeenCalled()
      expect(reloadSpy).not.toHaveBeenCalled()
      expect(useWorkspaceStore.getState().currentId).toBe('ws-a')
      expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRMED, 'info')
      expectConfirmedThrough(1)
      // 下次同门走原流程：确认→prepare 常态放行→switch→reload
      const second = await useWorkspaceStore.getState().switchTo('ws-b', {
        dirty: true,
        prepare: prepareWorkspaceSwitch,
        afterSwitch: clearAllMemoryHistoryForSwitch
      })
      expect(second).toBe(true)
      expect(workspaceSwitchSpy).toHaveBeenCalledTimes(1)
      expect(reloadSpy).toHaveBeenCalledTimes(1)
    } finally {
      confirmSpy.mockRestore()
      if (locationDescriptor !== undefined) {
        Object.defineProperty(window, 'location', locationDescriptor)
      }
    }
  })
})

describe('F-FOLDERFLOW-01 等待窗取号（新输入使 N 推进→本轮不推进 L）', () => {
  it('补核等待窗内真实新保存取号：start 核实见 N 已进→会话事实变化不推进、false；下次按新事实补 ACK(2) 后放行', async () => {
    await seedDirtyNote('p-race', '等待窗首笔')
    world.ackScript = ['fail', 'ok']
    world.ackDefault = 'fail'
    world.startHoldFromCall = 2
    const first = prepareWorkspaceSwitch()
    await drainUntil(() => world.heldStarts.length > 0)
    // 等待窗内用户新输入：真实第二笔保存（分配 #2；其确认也失败→L 不前进）
    useNotesStore.getState().edit('p-race', { contentMd: '等待窗内新正文' })
    await useNotesStore.getState().flushAllNow()
    expect(world.submitRequestIds).toEqual([1, 2])
    world.ackDefault = 'ok'
    world.startHoldFromCall = null
    releaseHeldStarts()
    expect(await first).toBe(false)
    expect(world.startCalls).toBe(2)
    // L 未推进：#1/#2 均已观察终态（C=N=2）但都不在已确认前缀
    const sessionAfterWait = peekTopicHistorySession()
    expect(sessionAfterWait?.projection.queryRequest(1).status).toBe('committed')
    expect(sessionAfterWait?.projection.continuousAcknowledgementRequestId()).toBe(2)
    expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRM_FAILED, 'error')
    // 下次补核按新事实（C=N=2）：补 ACK(2)→核实→推进→留原处提示；再点放行
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    // ACK 序列：首笔写 ack(1) 失败、补核 ack(1) 成功、第二笔写随链 ack(2) 失败
    // （其 C=2 但主端回执 not-ok——L 不前进）、补核 ack(2) 成功
    expect(world.ackCalls).toEqual([1, 1, 2, 2])
    expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRMED, 'info')
    expectConfirmedThrough(2)
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
  })
})
