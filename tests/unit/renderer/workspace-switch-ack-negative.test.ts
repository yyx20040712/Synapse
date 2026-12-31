// @vitest-environment jsdom
/**
 * [F-FOLDERFLOW-01] 切换前确认水位补核（阻断与负格族）——经 prepareWorkspaceSwitch
 * 真实入口观察：busy=false 但有未核账定稿不代确认（含首次 ACK 已成功而权威核实
 * 读失败的实际可达形态——此查先于 L=N 常态豁免；回原处完成同号核账后原门放行）；
 * 丢回执缺号零 ACK；非定稿缺号（既有领号 prepare 接口、更高号真实完成）不越号
 * 确认、不补空取消；只读 start 核实负格（不同工作区/不同代/H 不符/错形）不推进
 * 可重试；补确认有界超时、过期晚回执不推进、timer 清理；prepare 重入拒斥。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toastStoreSpy } from '../../utils/api-client-mock'
import { makeAnnotation } from '../../utils/factories'
import {
  drain,
  drainUntil,
  expectConfirmedThrough,
  expectNotConfirmedThrough,
  releaseHeldAcks,
  seedDirtyNote,
  setupAckWorld,
  world,
  type AckWorldState
} from './workspace-switch-ack-world'
import { topicHistorySubmitReqSchema } from '../../../src/shared/history/topic-isolation-surface'
import { configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
import { peekTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import { prepareTopicAnnotationCreate } from '../../../src/renderer/shared/history/topic-reader-request'
import { toOperationInput } from '../../../src/renderer/features/reader/state/annotation-undo'
import { prepareWorkspaceSwitch } from '../../../src/renderer/app/workspace-switch'
import { runTopicGlobalFinalize } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetFixtureFolder } from '../../utils/renderer-fixture-folder'

const CONFIRMED = '已核实保存结果，请再次选择目标课题'
const FINALIZE_PENDING = '当前文件夹定稿结果待核对，请先再次执行定稿完成核对'
const UNSETTLED = '课题仍有未核实的保存记录，请稍后重试切换课题'
const CONFIRM_FAILED = '保存结果核实未完成，请稍后重试切换课题'

beforeEach(() => {
  vi.clearAllMocks()
  setupAckWorld()
})

afterEach(() => {
  vi.useRealTimers()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
  resetFixtureFolder()
})

describe('F-FOLDERFLOW-01 待核定稿阻断（busy=false 的未核账定稿不代确认）', () => {
  it('首 ACK 已成功而权威核实读失败（实际可达，L=N）：prepare 不代确认留页要求原命令核实；复核成功后原门放行', async () => {
    // 只让首次权威核实读（confirmEcho 的权威快照）失败——首次 ACK 成功保留（L=N）
    world.snapshotFailOnCall = 2
    const first = await runTopicGlobalFinalize()
    expect(first.outcome).toBe('unconfirmed')
    expect(world.ackCalls).toEqual([1])
    expect(peekTopicHistorySession()?.nextRequestId).toBe(2)
    expectConfirmedThrough(1)
    // L=N 常态豁免前先查未核账定稿：不代确认、零新增 ACK/start、警示留页
    // （红：原版在 L=N 直接放行）
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(world.ackCalls).toEqual([1])
    expect(world.startCalls).toBe(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(FINALIZE_PENDING, 'info')
    // 原命令核实：再次执行定稿（同号核账，幂等共享终态）→成功；随后原门放行且零补核动作
    const second = await runTopicGlobalFinalize()
    expect(second.outcome).toBe('success')
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    expect(world.ackCalls).toEqual([1])
    expect(world.startCalls).toBe(1)
    expectConfirmedThrough(1)
  })

  it('权威回显未确认（确认未达）：prepare 警示回原处、零新增 ACK/start、L 不推进；再次执行定稿完成核对后原门放行', async () => {
    world.ackDefault = 'fail'
    const first = await runTopicGlobalFinalize()
    expect(first.outcome).toBe('unconfirmed')
    expect(world.ackCalls).toEqual([1, 1])
    expect(peekTopicHistorySession()?.nextRequestId).toBe(2)
    // 切换准备：不代确认（零新增 ACK/start）、警示留原处
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(world.ackCalls).toEqual([1, 1])
    expect(world.startCalls).toBe(1)
    expectNotConfirmedThrough(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(FINALIZE_PENDING, 'info')
    // 回原处核实：再次执行定稿（同号核账）→成功；随后原门放行且零补核动作
    world.ackDefault = 'ok'
    const second = await runTopicGlobalFinalize()
    expect(second.outcome).toBe('success')
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    expect(world.ackCalls).toEqual([1, 1, 1])
    expect(world.startCalls).toBe(1)
    expectConfirmedThrough(1)
  })

  it('丢回执（未核账定稿）且缺号：零 ACK 零 start、警示回原处、false', async () => {
    world.submitThrowOnce = true
    const first = await runTopicGlobalFinalize()
    expect(first.outcome).toBe('unknown')
    expect(world.submitRequestIds).toEqual([1])
    // 缺号（#1 无已观察终态、无未决意图——未核账定稿自持未知）：分支按
    // 未核账定稿优先阻断，不 ACK 不核实
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(world.ackCalls).toEqual([])
    expect(world.startCalls).toBe(1)
    expect(peekTopicHistorySession()?.projection.continuousAcknowledgementRequestId()).toBeNull()
    expect(toastStoreSpy).toHaveBeenCalledWith(FINALIZE_PENDING, 'info')
  })
})

describe('F-FOLDERFLOW-01 非定稿缺号（既有领号 prepare 接口）', () => {
  it('更高号真实先完成、缺号未到达：不越号确认、不补空取消、零新增 IPC 留页可重试', async () => {
    // 既有领号 prepare 接口：#1 分配即冻结合法 strict 正向载荷并登记意图、不提交
    //（不伪造到达；#1 属另一篇，与 #2 的总评写不同篇）
    const prepared = await prepareTopicAnnotationCreate({
      workspaceId: 'default',
      paperId: 'p-gapnum-anno',
      annotation: toOperationInput(makeAnnotation('缺号格批注')),
      originInstance: 'i-gapnum'
    })
    if (!prepared.done) throw new Error('缺号格领号 prepare 失败')
    // 标量真前提：#1 整个冻结原件为合法 strict 正向信封，且实际领号 1
    expect(topicHistorySubmitReqSchema.safeParse(prepared.prepared.request).success).toBe(true)
    expect(prepared.prepared.request.request.requestId).toBe(1)
    // 更高号 #2 经真实总评保存完成（提交+终态观察）；其确认水位因缺号不越号（零 ACK）
    await seedDirtyNote('p-gapnum', '缺号格正文')
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(world.submitRequestIds).toEqual([2])
    expect(world.ackCalls).toEqual([])
    expect(world.cancelCalls).toEqual([])
    expect(world.startCalls).toBe(1)
    // 缺号未观察且意图未决：留页提示可重试；#2 已观察但确认水位未推进
    expect(toastStoreSpy).toHaveBeenCalledWith(UNSETTLED, 'error')
    const session = peekTopicHistorySession()
    expect(session?.projection.queryRequest(2).status).toBe('committed')
    expect(session?.projection.continuousAcknowledgementRequestId()).toBeNull()
    // 再点仍留原处（状态不劣化、零新增 IPC）
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(world.ackCalls).toEqual([])
    expect(world.cancelCalls).toEqual([])
  })
})

describe('F-FOLDERFLOW-01 只读 start 核实负格（不推进、可重试）', () => {
  async function expectVerifyFailedAndRecover(override: AckWorldState['startOverride']): Promise<void> {
    world.startOverride = override
    world.startOverrideFromCall = 2
    await seedDirtyNote('p-verify', '核实负格正文')
    world.ackScript = ['fail']
    world.ackDefault = 'ok'
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(world.ackCalls).toEqual([1, 1])
    expect(world.startCalls).toBe(2)
    expectNotConfirmedThrough(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRM_FAILED, 'error')
    // 负格解除：再点补核重查成功（主端重复确认幂等）→留原处提示→再点放行
    world.startOverride = null
    world.startOverrideFromCall = null
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRMED, 'info')
    expectConfirmedThrough(1)
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
  }

  it('start 回包工作区不同：核实失败不推进', async () => {
    await expectVerifyFailedAndRecover({ workspaceId: 'other-ws' })
  })

  it('start 回包代际不同：核实失败不推进', async () => {
    await expectVerifyFailedAndRecover({ generation: 'ack-switch:2' })
  })

  it('start 回包 H≠N（主端未记账该确认）：核实失败不推进', async () => {
    await expectVerifyFailedAndRecover({ acknowledgedRequestId: 0 })
  })

  it('start 回包快照 stale（非 active 同代）：核实失败不推进', async () => {
    await expectVerifyFailedAndRecover({ status: 'stale' })
  })

  it('start 回包错形（缺 snapshot 成员）：严格解析失败不推进', async () => {
    await expectVerifyFailedAndRecover({ malformed: true })
  })
})

describe('F-FOLDERFLOW-01 有界超时与晚回执', () => {
  it('补确认等待超时：false、不读 start；晚回执放行后不推进不核实、timer 清理', async () => {
    vi.useFakeTimers()
    await seedDirtyNote('p-timeout', '超时正文')
    world.ackScript = ['fail', 'hold']
    const first = prepareWorkspaceSwitch()
    await drainUntil(() => world.heldAcks.length > 0)
    await vi.advanceTimersByTimeAsync(5000)
    expect(await first).toBe(false)
    expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRM_FAILED, 'error')
    expect(world.startCalls).toBe(1)
    // 晚回执：结果被丢弃——不核实、不推进本地、不跳转
    releaseHeldAcks(true)
    await drain()
    expect(world.startCalls).toBe(1)
    expectNotConfirmedThrough(1)
    // timer 清理（toast 经 spy 无计时器；唯一定时器=补确认时限）
    expect(vi.getTimerCount()).toBe(0)
    // 故障解除后再点：补核成功→留原处提示；再点放行
    world.ackDefault = 'ok'
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRMED, 'info')
    expectConfirmedThrough(1)
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
  })
})

describe('F-FOLDERFLOW-01 重入拒斥', () => {
  it('补核在途时第二次 prepare 直接 false：零新增 flush/ACK/start；首次完成后提示并放行', async () => {
    await seedDirtyNote('p-reentry', '重入正文')
    world.ackScript = ['fail', 'hold']
    const first = prepareWorkspaceSwitch()
    await drainUntil(() => world.heldAcks.length > 0)
    const second = await prepareWorkspaceSwitch()
    expect(second).toBe(false)
    // 挂起 ACK 已发出（首次补核在途）；重入零新增 ACK/start
    expect(world.ackCalls).toEqual([1, 1])
    expect(world.startCalls).toBe(1)
    releaseHeldAcks(true)
    expect(await first).toBe(false)
    expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRMED, 'info')
    expect(world.startCalls).toBe(2)
    expectConfirmedThrough(1)
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
  })
})
