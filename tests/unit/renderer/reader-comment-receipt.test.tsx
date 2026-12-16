// @vitest-environment jsdom
/**
 * Task 5 / BR 前置测试取证：批注 comment 双断后的原请求核实（非 V04 通过口径）。
 *
 * 目的：在真实组件/编辑器/工具栏/协调器/SQLite 世界（复用 B 私有夹具）复现原号
 * 未决下的恢复保存，锁定「先核原号（已提交/未达）再结算」的目标行为：
 * - 单断对照：同号补传共享终态，确认连续（旧实现应绿）；
 * - 双断已提交/未达：恢复保存先 cancel 原号再按真实终态复领/换号，主端 ack、
 *   原件一致、intent/intent 结清、实写/历史/U/重做/下一轮真实定稿；
 * - 复领断/未登记负控：仍待核实，不换号、不 ack、不冒充明确失败；
 * - A→B 双断→真实回基线 A 的等值短路：不得漏核或无恢复入口；
 * - 明确业务拒绝保留失败原因，与「待核实」可见文案区分。
 *
 * 旧实现预期红点：无双断未决原件时恢复保存直接换新号、无 cancel、H 不连续、
 * intent 残留、待核实与明确失败不分；本文件不修改既有断言。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import { beginReceiptWorld, type ReceiptWorld } from './reader-comment-receipt-world'
import { coordinator, generation } from '../../utils/w4-isolation-fixture'
import type { Annotation } from '../../../src/shared/models/annotation'

const PENDING_TEXT = '标注保存结果待确认'
const FAILED = '标注保存失败'
let world: ReceiptWorld

beforeEach(() => {
  world = beginReceiptWorld()
})

afterEach(async () => {
  await world.dispose()
})

const requestIds = (): number[] => world.log.submits.map((item) => item.requestId)
const cancelIds = (): number[] => world.log.cancels.map((item) => item.requestId)
const eventsOf = (): string[] => world.log.events

function seedSingle(paperId: string, baseline = ''): Annotation {
  const annotation = world.insertAnnotation(paperId, baseline)
  world.seedTabs([{ paperId, annotations: [annotation], instanceId: `inst-${paperId}` }], paperId)
  return annotation
}

interface CommentForward {
  kind: string
  workspaceId: string
  paperId: string
  annotationId: string
  before: Annotation
  after: Annotation
}

function forwardOf(unit: { forward: unknown }): CommentForward {
  return unit.forward as CommentForward
}

function expectUnit(paperId: string, annotation: Annotation, unitId: string, before: string, after: string): void {
  const snapshot = coordinator.getSnapshot(generation)
  const unit = snapshot.past[snapshot.past.length - 1]
  if (unit === undefined) throw new Error('历史单元不在场')
  expect(unit.unitId).toBe(unitId)
  expect(unit.command).toBe('annotation-comment-save')
  expect(unit.scopeId).toEqual([paperId])
  const forward = forwardOf(unit)
  expect(forward).toMatchObject({
    kind: 'annotation-comment-save',
    workspaceId: 'default',
    paperId,
    annotationId: annotation.id
  })
  expect([forward.before.comment, forward.after.comment]).toEqual([before, after])
}

async function settledRecovery(): Promise<void> {
  world.recover()
  world.clearToast()
  await world.saveClick()
}

describe('Task 5 / BR 批注保存原请求核实前置取证', () => {
  it('单断对照：同号补传共享已提交终态，确认连续、实写一次、意图结清', async () => {
    const A = 'p-br-single'
    const a = seedSingle(A)
    world.setFaults({ afterMain: 1, annotationId: a.id })
    world.edit(a)
    world.type('draft')
    await world.idle()
    expect(requestIds()).toEqual([1, 1])
    expect(world.log.cancels).toHaveLength(0)
    expect(world.log.submits.map((item) => item.transport)).toEqual(['after-main-drop', 'delivered'])
    expect(world.log.submits[0]?.unitId).toBe(world.log.submits[1]?.unitId)
    expect(world.log.submits[0]?.request).toEqual(world.log.submits[1]?.request)
    expect(eventsOf()).toEqual(['submit:1', 'submit:1', 'ack:1'])
    expect(world.log.acks).toEqual([{ requestId: 1, ok: true }])
    expect(world.rowComment(a.id)).toBe('draft')
    expect(world.sqlWrites(a.id)).toBe(1)
    expect(world.history()).toMatchObject({ version: 1, acknowledged: 1 })
    expect(world.history().pastIds).toHaveLength(1)
    expect(world.rendererVersion()).toBe(1)
    expect(world.unsettledIntents()).toBe(false)
    expect(world.storeComment(A, a.id)).toBe('draft')
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: true, editRevision: 1 })
    expect(world.toastMessages()).toEqual([])
    expect(coordinator.queryRequest(generation, 1)).toMatchObject({
      requestId: 1,
      status: 'stale',
      reason: 'request-reclaimed'
    })
    expectUnit(A, a, world.log.submits[0]!.unitId, '', 'draft')
  })

  it('双断已提交：恢复保存先 cancel 原号，再同完整信封复领、ack 与下一轮真实定稿', async () => {
    const A = 'p-br-drop-after'
    const a = seedSingle(A)
    world.setFaults({ afterMain: 2, annotationId: a.id })
    world.edit(a)
    world.type('draft')
    await world.idle()
    expect(requestIds()).toEqual([1, 1])
    expect(world.log.submits.map((item) => item.transport)).toEqual(['after-main-drop', 'after-main-drop'])
    expect(world.rowComment(a.id)).toBe('draft')
    expect(world.sqlWrites(a.id)).toBe(1)
    expect(world.history().pastIds).toHaveLength(1)
    expect(world.history().version).toBe(1)
    expect(world.history().acknowledged).toBe(0)
    expect(world.rendererVersion()).toBe(0)
    expect(world.tab(A)).toEqual({ dirty: true, unfinalized: true, editRevision: 1 })
    expect(world.storeComment(A, a.id)).toBe('')
    expect(world.toastMessages()).toEqual([PENDING_TEXT])
    expect(world.unsettledIntents()).toBe(true)
    expect(world.log.cancels).toHaveLength(0)
    const original = world.log.submits[0]!
    const originalRequest = structuredClone(original.request)
    expect(original).toMatchObject({
      requestId: 1,
      command: 'annotation-comment-save',
      beforeComment: '',
      afterComment: 'draft',
      originInstance: `inst-${A}`
    })
    await settledRecovery()
    expect(cancelIds()).toEqual([1])
    const cancel = world.log.cancels[0]!
    expect(cancel).toMatchObject({
      requestId: 1,
      transport: 'delivered',
      status: 'committed',
      committedVersion: 1,
      unrecorded: false
    })
    expect(cancel.request).toEqual(originalRequest)
    expect(requestIds()).toEqual([1, 1, 1])
    const reclaim = world.log.submits[2]!
    expect(reclaim).toMatchObject({
      requestId: 1,
      transport: 'delivered',
      reply: 'committed',
      committedVersion: 1,
      settledUnitId: original.unitId
    })
    expect(reclaim.unitId).toBe(original.unitId)
    expect(reclaim.request).toEqual(originalRequest)
    expect(eventsOf()).toEqual(['submit:1', 'submit:1', 'cancel:1', 'submit:1', 'ack:1'])
    expect(world.log.acks).toEqual([{ requestId: 1, ok: true }])
    expect(world.rowComment(a.id)).toBe('draft')
    expect(world.storeComment(A, a.id)).toBe('draft')
    expect(world.sqlWrites(a.id)).toBe(1)
    expect(world.history()).toMatchObject({ version: 1, acknowledged: 1 })
    expect(world.history().pastIds).toEqual([original.unitId])
    expect(world.history().futureIds).toEqual([])
    expect(world.rendererVersion()).toBe(1)
    expect(world.unsettledIntents()).toBe(false)
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: false, editRevision: 1 })
    expect(world.toastMessages()).toEqual([])
    expect(world.canUndo(A, a.id)).toBe(true)
    expect(world.canRedo(A, a.id)).toBe(false)
    expect(coordinator.queryRequest(generation, 1)).toMatchObject({
      requestId: 1,
      status: 'stale',
      reason: 'request-reclaimed'
    })
    expectUnit(A, a, original.unitId, '', 'draft')
    const outcome = await world.finalize()
    expect(outcome.outcome).toBe('success')
    expect(world.history().pastIds).toEqual([])
    expect(world.sqlWrites(a.id)).toBe(1)
    expect(world.unsettledIntents()).toBe(false)
  })

  it('双断未达：恢复保存先证明原号已登记取消，再允许新号落库，确认连续', async () => {
    const A = 'p-br-drop-before'
    const a = seedSingle(A)
    world.setFaults({ beforeMain: 2, annotationId: a.id })
    world.edit(a)
    world.type('draft')
    await world.idle()
    expect(requestIds()).toEqual([1, 1])
    expect(world.log.submits.map((item) => item.transport)).toEqual(['before-main-drop', 'before-main-drop'])
    expect(world.log.cancels).toHaveLength(0)
    expect(world.rowComment(a.id)).toBe('')
    expect(world.sqlWrites(a.id)).toBe(0)
    expect(world.history().pastIds).toEqual([])
    expect(world.history().acknowledged).toBe(0)
    expect(world.rendererVersion()).toBe(0)
    expect(world.tab(A)).toEqual({ dirty: true, unfinalized: true, editRevision: 1 })
    expect(world.toastMessages()).toEqual([PENDING_TEXT])
    expect(world.unsettledIntents()).toBe(true)
    const original = world.log.submits[0]!
    const originalRequest = structuredClone(original.request)
    await settledRecovery()
    expect(cancelIds()).toEqual([1])
    const cancel = world.log.cancels[0]!
    expect(cancel).toMatchObject({
      requestId: 1,
      transport: 'delivered',
      status: 'cancelled',
      reason: 'before-arrival',
      unrecorded: false
    })
    expect(cancel.request).toEqual(originalRequest)
    expect(requestIds()).toEqual([1, 1, 2])
    const events = eventsOf()
    const cancelAt = events.indexOf('cancel:1')
    const newAt = events.indexOf('submit:2')
    expect(cancelAt).toBeGreaterThanOrEqual(0)
    expect(newAt).toBeGreaterThan(cancelAt)
    const fresh = world.log.submits[2]!
    expect(fresh).toMatchObject({
      requestId: 2,
      transport: 'delivered',
      reply: 'committed',
      beforeComment: '',
      afterComment: 'draft'
    })
    expect(fresh.unitId).not.toBe(original.unitId)
    expect(world.rowComment(a.id)).toBe('draft')
    expect(world.storeComment(A, a.id)).toBe('draft')
    expect(world.sqlWrites(a.id)).toBe(1)
    expect(world.history()).toMatchObject({ version: 1, acknowledged: 2 })
    expect(world.history().pastIds).toEqual([fresh.unitId])
    expect(world.history().futureIds).toEqual([])
    expect(world.rendererVersion()).toBe(1)
    expect(world.unsettledIntents()).toBe(false)
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: false, editRevision: 1 })
    expect(world.toastMessages()).toEqual([])
    expect(world.canUndo(A, a.id)).toBe(true)
    expect(world.canRedo(A, a.id)).toBe(false)
    expect(coordinator.queryRequest(generation, 1)).toMatchObject({
      requestId: 1,
      status: 'stale',
      reason: 'request-reclaimed'
    })
    expectUnit(A, a, fresh.unitId, '', 'draft')
    const outcome = await world.finalize()
    expect(outcome.outcome).toBe('success')
    expect(world.history().pastIds).toEqual([])
    expect(world.sqlWrites(a.id)).toBe(1)
  })

  it('复领断：取消已提交但复领无回执时保留待核实，不换号、不 ack、保稿与 U', async () => {
    const A = 'p-br-reclaim-down'
    const a = seedSingle(A)
    world.setFaults({ afterMain: 2, annotationId: a.id })
    world.edit(a)
    world.type('draft')
    await world.idle()
    expect(requestIds()).toEqual([1, 1])
    expect(world.toastMessages()).toEqual([PENDING_TEXT])
    const original = world.log.submits[0]!
    const originalRequest = structuredClone(original.request)
    world.recover()
    world.setFaults({ afterMain: 8, annotationId: a.id })
    world.clearToast()
    await world.saveClick()
    expect(world.log.cancels).toHaveLength(1)
    expect(world.log.cancels[0]).toMatchObject({
      requestId: 1,
      status: 'committed',
      committedVersion: 1
    })
    expect(world.log.cancels[0]?.request).toEqual(originalRequest)
    expect(requestIds().filter((id) => id === 2)).toEqual([])
    expect(requestIds().every((id) => id === 1)).toBe(true)
    expect(world.log.acks).toEqual([])
    expect(world.history().acknowledged).toBe(0)
    expect(world.rendererVersion()).toBe(0)
    expect(world.unsettledIntents()).toBe(true)
    expect(world.rowComment(a.id)).toBe('draft')
    expect(world.storeComment(A, a.id)).toBe('')
    expect(world.sqlWrites(a.id)).toBe(1)
    expect(world.history().version).toBe(1)
    expect(world.history().pastIds).toHaveLength(1)
    expect(world.tab(A)).toEqual({ dirty: true, unfinalized: true, editRevision: 1 })
    expect(world.toastMessages()).toContain(PENDING_TEXT)
    expect(world.toastMessages()).not.toContain(FAILED)
    expect(world.textareaValue()).toBe('draft')
    await settledRecovery()
    expect(cancelIds()).toEqual([1, 1])
    expect(world.log.cancels.map((item) => item.status)).toEqual(['committed', 'committed'])
    expect(requestIds().every((id) => id === 1)).toBe(true)
    for (const submit of world.log.submits) expect(submit.request).toEqual(originalRequest)
    expect(world.log.acks.map((item) => item.requestId)).toContain(1)
    expect(world.history().acknowledged).toBe(1)
    expect(world.rendererVersion()).toBe(1)
    expect(world.unsettledIntents()).toBe(false)
    expect(world.rowComment(a.id)).toBe('draft')
    expect(world.storeComment(A, a.id)).toBe('draft')
    expect(world.sqlWrites(a.id)).toBe(1)
    expect(world.history().version).toBe(1)
    expect(world.history().pastIds).toEqual([original.unitId])
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: false, editRevision: 1 })
    expect(world.toastMessages()).toEqual([])
    expect(world.canUndo(A, a.id)).toBe(true)
    expect(world.canRedo(A, a.id)).toBe(false)
    const outcome = await world.finalize()
    expect(outcome.outcome).toBe('success')
    expect(world.history().pastIds).toEqual([])
  })

  it('未登记取消：unrecorded 不算已取消终态，不换号、不 ack；恢复后再核才落库', async () => {
    const A = 'p-br-unrecorded'
    const a = seedSingle(A)
    world.setFaults({ beforeMain: 2, annotationId: a.id })
    world.edit(a)
    world.type('draft')
    await world.idle()
    expect(requestIds()).toEqual([1, 1])
    world.recover()
    world.setFaults({ cancelUnrecorded: 8 })
    world.clearToast()
    await world.saveClick()
    expect(world.log.cancels.length).toBeGreaterThan(0)
    expect(world.log.cancels.every((item) =>
      item.requestId === 1 && item.status === 'rejected' && item.unrecorded
    )).toBe(true)
    expect(requestIds()).toEqual([1, 1])
    expect(world.log.acks).toEqual([])
    expect(world.history().acknowledged).toBe(0)
    expect(world.rendererVersion()).toBe(0)
    expect(world.unsettledIntents()).toBe(true)
    expect(world.rowComment(a.id)).toBe('')
    expect(world.sqlWrites(a.id)).toBe(0)
    expect(world.history().pastIds).toEqual([])
    expect(world.tab(A)).toEqual({ dirty: true, unfinalized: true, editRevision: 1 })
    expect(world.toastMessages()).toContain(PENDING_TEXT)
    expect(world.toastMessages()).not.toContain(FAILED)
    expect(world.textareaValue()).toBe('draft')
    await settledRecovery()
    expect(world.log.cancels[world.log.cancels.length - 1]).toMatchObject({
      requestId: 1,
      status: 'cancelled',
      unrecorded: false
    })
    expect(requestIds()).toEqual([1, 1, 2])
    expect(world.history().acknowledged).toBe(2)
    expect(world.unsettledIntents()).toBe(false)
    expect(world.rendererVersion()).toBe(1)
    expect(world.rowComment(a.id)).toBe('draft')
    expect(world.storeComment(A, a.id)).toBe('draft')
    expect(world.sqlWrites(a.id)).toBe(1)
    expect(world.history().pastIds).toHaveLength(1)
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: false, editRevision: 1 })
    expect(world.toastMessages()).toEqual([])
    const outcome = await world.finalize()
    expect(outcome.outcome).toBe('success')
  })

  it('等值短路：A→B 双断后真实改回基线 A，保存仍核实原号并以新号落回 A', async () => {
    const A = 'p-br-aba'
    const a = seedSingle(A, 'A')
    world.setFaults({ afterMain: 2, annotationId: a.id })
    world.edit(a)
    world.type('B')
    await world.idle()
    const original = world.log.submits[0]!
    const originalRequest = structuredClone(original.request)
    expect(original).toMatchObject({ beforeComment: 'A', afterComment: 'B' })
    expect(requestIds()).toEqual([1, 1])
    expect(world.rowComment(a.id)).toBe('B')
    expect(world.sqlWrites(a.id)).toBe(1)
    expect(world.history().version).toBe(1)
    expect(world.history().acknowledged).toBe(0)
    expect(world.unsettledIntents()).toBe(true)
    expect(world.toastMessages()).toEqual([PENDING_TEXT])
    expect(world.tab(A)).toEqual({ dirty: true, unfinalized: true, editRevision: 1 })
    world.type('A')
    expect(world.textareaValue()).toBe('A')
    expect(world.tab(A)).toEqual({ dirty: true, unfinalized: true, editRevision: 2 })
    await settledRecovery()
    expect(cancelIds()).toEqual([1])
    expect(world.log.cancels[0]).toMatchObject({
      requestId: 1,
      status: 'committed',
      committedVersion: 1
    })
    expect(world.log.cancels[0]?.request).toEqual(originalRequest)
    expect(requestIds()).toEqual([1, 1, 1, 2])
    expect(world.log.submits.slice(0, 3).map((item) => item.request)).toEqual([
      originalRequest,
      originalRequest,
      originalRequest
    ])
    const fresh = world.log.submits[3]!
    expect(fresh).toMatchObject({
      requestId: 2,
      transport: 'delivered',
      reply: 'committed',
      beforeComment: 'B',
      afterComment: 'A'
    })
    expect(fresh.unitId).not.toBe(original.unitId)
    const events = eventsOf()
    const cancelAt = events.indexOf('cancel:1')
    const reclaimAt = events.indexOf('submit:1', 2)
    const firstAckAt = events.findIndex((event) => event.startsWith('ack:'))
    expect(cancelAt).toBeGreaterThanOrEqual(0)
    expect(reclaimAt).toBeGreaterThan(cancelAt)
    expect(firstAckAt).toBeGreaterThan(reclaimAt)
    expect(world.rowComment(a.id)).toBe('A')
    expect(world.storeComment(A, a.id)).toBe('A')
    expect(world.sqlWrites(a.id)).toBe(2)
    expect(world.history()).toMatchObject({ version: 2, acknowledged: 2 })
    expect(world.history().pastIds).toEqual([original.unitId, fresh.unitId])
    expect(world.history().futureIds).toEqual([])
    expect(world.rendererVersion()).toBe(2)
    expect(world.unsettledIntents()).toBe(false)
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: false, editRevision: 2 })
    expect(world.toastMessages()).toEqual([])
    expect(world.canUndo(A, a.id)).toBe(true)
    expect(world.canRedo(A, a.id)).toBe(false)
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.past).toHaveLength(2)
    const first = forwardOf(snapshot.past[0]!)
    const second = forwardOf(snapshot.past[1]!)
    expect([first.before.comment, first.after.comment]).toEqual(['A', 'B'])
    expect([second.before.comment, second.after.comment]).toEqual(['B', 'A'])
    expect(snapshot.past[1]!.unitId).toBe(fresh.unitId)
    const outcome = await world.finalize()
    expect(outcome.outcome).toBe('success')
    expect(world.history().pastIds).toEqual([])
    expect(world.sqlWrites(a.id)).toBe(2)
  })

  it('分清明确失败：条件写拒绝显示失败原因、不冒充待确认；恢复后独立重试换号', async () => {
    const A = 'p-br-definite'
    const a = seedSingle(A)
    expect(world.removeRow(a.id)).toBe(true)
    world.edit(a)
    world.type('草稿')
    await world.idle()
    expect(requestIds()).toEqual([1])
    expect(world.log.cancels).toHaveLength(0)
    expect(world.log.submits[0]).toMatchObject({
      transport: 'delivered',
      reply: 'rejected',
      reason: 'conditional-write-conflict'
    })
    expect(world.toastMessages()).toEqual(['标注保存失败（conditional-write-conflict）'])
    expect(world.toastMessages()).not.toContain(PENDING_TEXT)
    expect(world.rowComment(a.id)).toBeNull()
    expect(world.storeComment(A, a.id)).toBe('')
    expect(world.sqlWrites(a.id)).toBe(0)
    expect(world.history().pastIds).toEqual([])
    expect(world.unsettledIntents()).toBe(false)
    expect(world.history().acknowledged).toBe(1)
    expect(world.tab(A)).toEqual({ dirty: true, unfinalized: true, editRevision: 1 })
    expect(world.textareaValue()).toBe('草稿')
    world.restoreRow(a)
    world.clearToast()
    await world.saveClick()
    expect(requestIds()).toEqual([1, 2])
    expect(world.rowComment(a.id)).toBe('草稿')
    expect(world.storeComment(A, a.id)).toBe('草稿')
    expect(world.sqlWrites(a.id)).toBe(1)
    expect(world.history()).toMatchObject({ version: 1, acknowledged: 2 })
    expect(world.unsettledIntents()).toBe(false)
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: false, editRevision: 1 })
    expect(world.toastMessages()).toEqual([])
  })
})
