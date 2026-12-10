// @vitest-environment jsdom
/**
 * [W11-G 回炉 B2] R7 reader/off 对照（计划/R 片原口径——图域分档负证，一文件
 * 一档位：HISTORY_ISOLATION_BUILD=false 与真实常规构建同形）。三例结构沿
 * topic-business-surface-regular（:80-100 真常规态无桥 / :122-127 档位驱动非桥
 * 存在性驱动 / 档位负向）＋w11-u-lineage-toolbar 常规档负锚：
 *
 * - reader 档（无桥）：业务桥缺席（apiHistoryIsolation undefined）、常规包零驱
 *   动（__synapseW3TopicHistory 缺席——装配单件静默零安装）、图原 recorder 语
 *   义可用（drawEdge B8 入栈＋旧域 undo/redo 可逆）、topic 层零接触（start/
 *   submit/snapshot 计数零增量）。
 * - reader 档（桥在场）：档位驱动非桥存在性驱动——隔离构建标志 false 时即便桥
 *   在场，图手势仍走 B8 recorder、topic 层零接触（非平凡零证：桥可计而计为零）。
 * - 显式 off 档：与 reader 档同口径（backend off 不改变图域 B8 语义；零 topic）。
 *
 * 装配沿 w8-key-routing-fixture（isolationOn(false)＝常规构建同形；先 import
 * 夹具、后 import 被测模块）。drawEdge B8 flush 的落库面=夹具 upsertEdge 真写
 * 桩（本轮回炉追加——B8 undo/redo 逆写面需真实行在场，见夹具头注）。
 */
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  dropBridge, FOLDER_A, isolationOn, seedSecondNode, setupW8Keys, show,
  startCount, startDelta, snapshotCount, snapshotDelta, submitCount, submitDelta, teardownW8Keys
} from './w8-key-routing-fixture'
import { configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { installLineageTopicHistoryCommands } from '../../../src/renderer/features/lineage/topic-isolation-commands'

beforeEach(async () => {
  await setupW8Keys()
  seedSecondNode() // 画边 FK 端点面（n-b 行；show() 投影仍恒单卡 n-a 零扰动）
  show(FOLDER_A)
})

afterEach(teardownW8Keys)

const DRAW = { dashed: false, color: '#c07a2a', label: 'R7 边', fromAnchor: { side: 'left', slot: 0 }, toAnchor: { side: 'right', slot: 1 } } as const

/** 图原 recorder 手势（B8 同一 drawEdge 入口）＋旧域栈可逆断言。 */
async function drawViaB8AndAssertLocalSemantics(): Promise<void> {
  const r = useLineageStore.getState().drawEdge('n-a', 'n-b', DRAW)
  expect(r).toMatchObject({ ok: true })
  expect(useLineageStore.getState().undoStack).toHaveLength(1) // B8 recorder 本地项（图原语义——旧域栈入项）
  expect(useLineageStore.getState().queue.some((a) => a.kind === 'upsert-edge')).toBe(true) // 旧写队列排入
  // 旧域 undo/redo 可逆（B8 原语义：本地栈弹出/回填＋投影随逆；undo/redo=异步命令返回 boolean——
  // 预 drain 落库后经 main history-unit 真实行逆写）
  // 先 flush 再 undo（自然用户序：保存后撤销）——未 flush 窗内新建实体的首撤会经
  // 预 drain→echo→再锚后的 req.changes 与落库行 createdAt 差窗撞 history-unit 指
  // 纹 CONFLICT（一次失败、二撤成功——疑似产品时序缺口，G 片零产品码如实上报，
  // 见 report §未决项）；本例按保存后撤销口径断言旧域栈可逆。
  await useLineageStore.getState().save()
  expect(useLineageStore.getState().saveStatus).toBe('clean')
  expect(await useLineageStore.getState().undo()).toBe(true)
  expect(useLineageStore.getState().undoStack).toHaveLength(0)
  expect(useLineageStore.getState().redoStack).toHaveLength(1)
  expect(useLineageStore.getState().edges.some((e) => e.label === DRAW.label)).toBe(false) // undo 撤乐观投影
  expect(await useLineageStore.getState().redo()).toBe(true)
  expect(useLineageStore.getState().redoStack).toHaveLength(0)
  expect(useLineageStore.getState().edges.some((e) => e.label === DRAW.label)).toBe(true) // redo 复投影
}

/** flush 走 upsertEdge 桩（B8 写链原样）后核 topic 三计数零增量（可计而计为零）。 */
async function assertTopicCountersZero(): Promise<void> {
  const before = { submit: submitCount(), snapshot: snapshotCount(), start: startCount() }
  await useLineageStore.getState().save()
  expect(useLineageStore.getState().saveStatus).toBe('clean')
  expect(submitDelta(before.submit)).toBe(0)
  expect(snapshotDelta(before.snapshot)).toBe(0)
  expect(startDelta(before.start)).toBe(0)
}

it('reader 档（无桥＝常规构建同形）：桥缺席、零驱动、图原 recorder 可逆、topic 层零接触', async () => {
  isolationOn(false)
  configureReaderHistoryBackend('reader')
  dropBridge()
  installLineageTopicHistoryCommands() // 装配单件静默零安装（topic-business-surface-regular 同判）
  expect(window.apiHistoryIsolation).toBeUndefined() // 业务桥不装
  expect((window as unknown as Record<string, unknown>).__synapseW3TopicHistory).toBeUndefined() // 常规包零驱动
  await drawViaB8AndAssertLocalSemantics()
  await assertTopicCountersZero()
})

it('reader 档（桥在场）：档位驱动非桥存在性驱动——手势仍走 B8、topic 层零接触（可计而计为零）', async () => {
  isolationOn(false) // 隔离构建标志 false＝常规构建同形；桥为夹具桩（在场可计）
  configureReaderHistoryBackend('reader')
  installLineageTopicHistoryCommands()
  expect((window as unknown as Record<string, unknown>).__synapseW3TopicHistory).toBeUndefined() // 测试开关仍挡驱动（解耦锚同判）
  await drawViaB8AndAssertLocalSemantics()
  await assertTopicCountersZero()
})

it('显式 off 档：与 reader 档同口径（backend off 不改图域 B8 语义；零 topic 接触）', async () => {
  isolationOn(false)
  configureReaderHistoryBackend('off')
  dropBridge()
  installLineageTopicHistoryCommands()
  expect(window.apiHistoryIsolation).toBeUndefined()
  expect((window as unknown as Record<string, unknown>).__synapseW3TopicHistory).toBeUndefined()
  await drawViaB8AndAssertLocalSemantics()
  await assertTopicCountersZero()
})
