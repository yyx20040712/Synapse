// @vitest-environment jsdom
/**
 * 真实组件 × 假钟的悬浮笔记输入与正式写时序。[Task 4 T3：旧文件名保留可追溯；
 * 旧磁盘副本 300ms 合流触发（recovery/save）已随恢复域退役，改为 §4.3 的持续输入、
 * 停顿与再次输入：跨旧 300ms 窗只更新内存稿；实际 IDLE_FLUSH_MS 到期与失焦各提交
 * 一次正式课题写；不导旧调度器/旧 adapter，不接触旧副本通道或新增存储行。
 * 时点配方沿用同级 Vtimer 的 t4-clock 真实探针（真实 LineageFloatingNotes + 假钟）。]
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import {
  api, dbNote, dbNoteRows, forwardSubmits, seedNote, setupEdgeScope, show, snap, teardownEdgeScope
} from './w9-edge-scope-fixture'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import {
  noteDraftPending, noteDraftSnapshot, setNoteDraftSnapshot
} from '../../../src/renderer/features/lineage/lineage-note-draft'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const BASE = Date.UTC(2026, 11, 15)
let root: Root | null = null
let content: HTMLDivElement | null = null

beforeEach(async () => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(BASE)
  await setupEdgeScope()
  setNoteDraftSnapshot(null)
  seedNote('n1', '既有底稿')
  show()
  useLineageViewStore.setState({ mode: 'edit', tool: 'select', zoom: 1 })
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  content?.remove()
  content = null
  setNoteDraftSnapshot(null)
  teardownEdgeScope()
  vi.useRealTimers()
})

describe('真实组件与假钟：持续输入/停顿/再输入后的正式写时序（旧 300ms 窗无副本）', () => {
  it('跨旧 300ms 窗只保内存稿；IDLE_FLUSH_MS 到期与失焦各提交一次正式写', async () => {
    const times: number[] = []
    const state = () => useLineageStore.getState()
    const key = async (text: string): Promise<void> => {
      const field = content!.querySelector<HTMLTextAreaElement>('.tl-note textarea')
      if (field === null) throw new Error('输入目标缺席')
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    const pass = async (ms: number): Promise<void> => {
      await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    }
    const check = (draft: string | null, db: string, n: number): void => {
      times.push(Date.now() - BASE)
      const observed = [
        noteDraftSnapshot()?.noteId ?? null, noteDraftSnapshot()?.text ?? null,
        noteDraftPending(), state().queue.length, state().inflight !== null,
        dbNote('n1')?.content ?? null, forwardSubmits().length,
        api.lineage.upsertFloatingNote.mock.calls.length
      ]
      expect(observed).toEqual([draft === null ? null : 'n1', draft, draft !== null, 0, false, db, n, 0])
      expect(dbNoteRows().length).toBe(1)
    }
    expect('recovery' in api, '前提：旧副本通道未装配').toBe(false)
    content = document.createElement('div')
    content.className = 'tl-content'
    document.body.appendChild(content)
    root = createRoot(content)
    await act(async () => root!.render(<LineageFloatingNotes contentRef={{ current: content! }} />))
    expect(content.querySelector('.tl-note-text')?.textContent).toBe('既有底稿')
    await act(async () => content!.querySelector<HTMLElement>('.tl-note')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 })))
    expect(content.querySelector<HTMLTextAreaElement>('.tl-note textarea')?.value).toBe('既有底稿')
    await key('甲'); await pass(200); check('甲', '既有底稿', 0)
    await key('甲乙'); await pass(200); check('甲乙', '既有底稿', 0)
    await key('甲乙丙'); await pass(300); check('甲乙丙', '既有底稿', 0)
    await pass(IDLE_FLUSH_MS - 301); check('甲乙丙', '既有底稿', 0)
    await pass(1); check(null, '甲乙丙', 1)
    expect(content.querySelector<HTMLTextAreaElement>('.tl-note textarea')?.value).toBe('甲乙丙')
    await key('新稿丁'); await pass(301); check('新稿丁', '甲乙丙', 1)
    await act(async () => {
      content!.querySelector<HTMLTextAreaElement>('.tl-note textarea')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      await state().awaitForwardWrite()
    })
    check(null, '新稿丁', 2)
    await pass(IDLE_FLUSH_MS * 2); check(null, '新稿丁', 2)
    expect(times).toEqual([200, 400, 700, 1899, 1900, 2201, 2201, 5201])
    expect(snap().past).toHaveLength(2)
    expect(content.querySelector('.tl-note-text')?.textContent).toBe('新稿丁')
    expect(forwardSubmits().map((s) => s.command)).toEqual(['floating-note-edit', 'floating-note-edit'])
    expect(api.lineage.removeFloatingNote).not.toHaveBeenCalled()
  })
})
