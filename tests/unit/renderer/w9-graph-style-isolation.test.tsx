// @vitest-environment jsdom
/**
 * W9⑤ 颜色/行名隔离合约（矩阵⑤行·R 件；夹具=w9-edge-scope-fixture 复用——
 * 同图域真库/真协调器/隔离桥桩装配单源，不复制；[W9⑤] 增第二夹/色行名 meta
 * 读口与会话读口）。逐项核 w9-impl-plan §4 提交⑤的 renderer 面：
 * 1) 真实宿主 LineageEditTools→LineTypeMenu 行内改名→恰一条 W1 单元＋B8 零入
 *    项＋常规 IPC 零调用；服务器归一回显应用（空名→「待命名」）；
 * 2) 输入法两种顺序（JS 合成事件，事件序=Chromium）：blur 先于 compositionend
 *    （blur 拒绝零写→compositionend 补提交恰一次）；compositionend 后 Enter 一
 *    次＋紧随 blur 不二写；
 * 3) Esc/空名/未改/锁期→零 W1 零 B8；点工具色（pickLineColor）=视图态零项；
 * 4) 既有边线形/颜色：applyEdgeLineStyle→恰一条 edge-style 单元；W8 键盘双向
 *    DB 与 UI 同步；色行名 W8 键盘整组六行对翻；
 * 5) 迟到旧夹回执：切图后释放扣住的回执——新活动夹 store 字节不动、原夹会话应
 *    用；换图后 W8 键盘对本图顶零写拒绝。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  api, setupEdgeScope, teardownEdgeScope, dbEdge, dbNamesMeta, dbNoteRows, entryData, snap, requestIds, storeEdges,
  undoStackDepth, holdMain, releaseMain, forwardSubmits, reverseSubmits, runKeyboard, show, showOther,
  FOLDER, FOLDER_B, storeLineTypeNames
} from './w9-edge-scope-fixture'
import { ApiClientError } from '../../../src/renderer/api/client'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { LineageEditTools } from '../../../src/renderer/features/lineage/LineageEditTools'
import { LINE_TYPE_COLORS, defaultLineTypeNames } from '../../../src/shared/models/lineage'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLDivElement

beforeEach(async () => {
  await setupEdgeScope()
  show()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root.render(<LineageEditTools />)
    useLineageViewStore.setState({ mode: 'edit', paletteFor: 'solid' })
  })
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  host.remove()
  teardownEdgeScope()
})

const save = (): Promise<void> => useLineageStore.getState().save()

/** 受控 input 定值（React 值跟踪器语义——native setter+input 事件） */
const setInput = (el: HTMLInputElement, value: string): void => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const openRename = async (color: string): Promise<HTMLInputElement> => {
  await act(async () => {
    host.querySelector<HTMLSpanElement>(`.linetype-row[data-color="${color}"] .linetype-name`)!.click()
  })
  return host.querySelector<HTMLInputElement>('[data-testid="lineage-linetype-name-input"]')!
}
const composeType = async (input: HTMLInputElement, fragment: string): Promise<void> => {
  await act(async () => {
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
    setInput(input, fragment)
  })
}

it('行内改名：恰一条 W1 单元＋B8 零入项＋常规 IPC 零调用；归一回显应用整组六行', async () => {
  const input = await openRename(LINE_TYPE_COLORS[0]!)
  await act(async () => setInput(input, '主色行名'))
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
  await save()
  expect(forwardSubmits()).toHaveLength(1)
  expect(forwardSubmits()[0]).toMatchObject({ command: 'line-type-names', originInstance: String(useLineageStore.getState().sessionGeneration) })
  expect(undoStackDepth()).toBe(0) // B8 pushHistory 被替代
  expect(useLineageStore.getState().queue).toHaveLength(0) // 常规写队列零入项
  const after = dbNamesMeta(FOLDER)
  expect(after![0]).toBe('主色行名')
  expect(storeLineTypeNames()).toEqual(after) // 回显=服务器归一值
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'line-type-names' }] })
})

it('输入法序 A（blur 先于 compositionend）：blur 拒绝零写；compositionend 补提交恰一次', async () => {
  const input = await openRename(LINE_TYPE_COLORS[1]!)
  await composeType(input, '乙色组词')
  await act(async () => { input.focus(); input.blur() }) // 组词中失焦（jsdom 原生 blur=activeElement 让位+focusout）
  expect(forwardSubmits()).toHaveLength(0) // 组词中失焦不提交
  expect(undoStackDepth()).toBe(0)
  await act(async () => { input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '乙色组词' })) }) // 序 B 补提交（失焦后到达）
  await save()
  expect(forwardSubmits()).toHaveLength(1)
  expect(forwardSubmits()[0]).toMatchObject({ command: 'line-type-names' })
  expect(dbNamesMeta(FOLDER)![1]).toBe('乙色组词')
})

it('输入法序 B（compositionend→Enter→blur）：Enter 恰一次；紧随 blur 不二写', async () => {
  const input = await openRename(LINE_TYPE_COLORS[2]!)
  await composeType(input, '丙色组词')
  await act(async () => { input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '丙色组词' })) }) // 聚焦态确认=不提交（Enter/blur 路自负）
  expect(forwardSubmits()).toHaveLength(0)
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
  await save()
  expect(forwardSubmits()).toHaveLength(1)
  expect(dbNamesMeta(FOLDER)![2]).toBe('丙色组词')
  await act(async () => { input.blur() }) // 提交后 input 已收口（编辑态随 Enter 释放）——blur 无第二提交路径
  await save()
  expect(forwardSubmits()).toHaveLength(1) // 不二写
  expect(requestIds()).toHaveLength(1)
})

it('Esc/空名/未改/锁期零写；点工具色=视图态零项零 SQL', async () => {
  const base = requestIds().length
  const escInput = await openRename(LINE_TYPE_COLORS[3]!)
  await act(async () => {
    setInput(escInput, '草稿名')
    escInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
  expect(host.querySelector('[data-testid="lineage-linetype-name-input"]')).toBeNull() // Esc=收口不写
  const sameInput = await openRename(LINE_TYPE_COLORS[0]!)
  await act(async () => {
    setInput(sameInput, defaultLineTypeNames()[0]!) // 未改=「待命名」原值
    sameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  expect(forwardSubmits()).toHaveLength(0) // 未改零写
  useLineageViewStore.setState({ paletteFor: 'solid' })
  await act(async () => { useLineageStore.setState({ flushing: true }) }) // 锁期（同会话 saving）——先落锁再点击
  await act(async () => {
    host.querySelector<HTMLSpanElement>(`.linetype-row[data-color="${LINE_TYPE_COLORS[4]}"] .linetype-name`)!.click() // 锁期不得进入改名
  })
  expect(host.querySelector('[data-testid="lineage-linetype-name-input"]')).toBeNull()
  await act(async () => { useLineageStore.setState({ flushing: false }) })
  await act(async () => { useLineageViewStore.getState().pickLineColor('solid', LINE_TYPE_COLORS[5]!) }) // 工具选色
  expect(useLineageViewStore.getState().currentLineColor.solid).toBe(LINE_TYPE_COLORS[5])
  expect(forwardSubmits()).toHaveLength(0)
  expect(requestIds().length).toBe(base) // 零请求号（零 SQL/零 W1）
  expect(undoStackDepth()).toBe(0)
  expect(useLineageStore.getState().queue).toHaveLength(0)
})

it('既有边线形/颜色：恰一条 edge-style 单元；W8 键盘双向 DB 与 UI 同步', async () => {
  const drawn = useLineageStore.getState().drawEdge('n-a', 'n-b', { dashed: false, color: '#c07a2a', label: '样式边', fromAnchor: { side: 'left', slot: 0 }, toAnchor: { side: 'right', slot: 1 } })
  await save()
  const edgeId = drawn.ok ? drawn.id : ''
  useLineageStore.getState().applyEdgeLineStyle(edgeId, true, '#c2447f')
  await save()
  expect(forwardSubmits().at(-1)).toMatchObject({ command: 'edge-style' })
  expect(undoStackDepth()).toBe(0)
  expect(dbEdge(edgeId)).toMatchObject({ dashed: true, color: '#c2447f', label: '样式边' }) // label/via 等其他字段不动
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbEdge(edgeId)).toMatchObject({ dashed: false, color: '#c07a2a' })
  expect(storeEdges().find((e) => e.id === edgeId)).toMatchObject({ dashed: false, color: '#c07a2a' }) // 回显同步 UI
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbEdge(edgeId)).toMatchObject({ dashed: true, color: '#c2447f' })
  expect(reverseSubmits().map((r) => r.direction)).toEqual(['undo', 'redo'])
})

it('色行名 W8 键盘双向：整组六行对翻（undo 恢复/redo 再写）', async () => {
  const input = await openRename(LINE_TYPE_COLORS[0]!)
  await act(async () => {
    setInput(input, '键盘名')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  await save()
  expect(dbNamesMeta(FOLDER)![0]).toBe('键盘名')
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbNamesMeta(FOLDER)).toEqual(defaultLineTypeNames())
  expect(storeLineTypeNames()).toEqual(defaultLineTypeNames()) // 回显同步 UI
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbNamesMeta(FOLDER)![0]).toBe('键盘名')
})

it('迟到旧夹回执：切图后释放——新活动夹字节不动；原夹会话应用；换图 W8 键盘拒绝', async () => {
  holdMain()
  const input = await openRename(LINE_TYPE_COLORS[0]!)
  await act(async () => {
    setInput(input, '迟到名')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  await vi.waitFor(() => expect(requestIds()).toHaveLength(1)) // 已派发（回执被扣）
  expect(dbNamesMeta(FOLDER)).toBeNull()
  showOther() // 切图：活动夹=乙夹
  const before = storeLineTypeNames()
  releaseMain()
  await vi.waitFor(() => expect(entryData(FOLDER).lineTypeNames[0]).toBe('迟到名')) // 原夹会话照常应用
  expect(storeLineTypeNames()).toEqual(before) // 新活动夹 store 字节不动
  expect(dbNamesMeta(FOLDER_B)).toBeNull() // 乙夹零写
  expect(await runKeyboard('undo')).toBe(false) // 换图后 W8 键盘对本图顶=归属拒绝零写
  expect(storeLineTypeNames()).toEqual(before)
  expect(snap().future).toHaveLength(0)
})

it('B2 扩面：drain ok 但前序 CONFLICT 丢弃（conflictTouched/needsReload）未和解零提交（line-type-names）', async () => {
  // 前序 B8 写（无语境笔记动作=既有暂存链）在执行体 drain 内被 CONFLICT 拒绝丢弃
  // →drain 返回 ok:true+conflictTouched:true，needsReload 置位——排空不放行
  api.lineage.upsertFloatingNote.mockRejectedValueOnce(new ApiClientError('CONFLICT', '条件写冲突', 'conditional-write-conflict'))
  useLineageStore.getState().addFloatingNote(10, 10, '冲突牺牲品') // 无语境=B8 入暂存
  expect(useLineageStore.getState().queue).toHaveLength(1)
  const input = await openRename(LINE_TYPE_COLORS[0]!)
  await act(async () => setInput(input, '扩面行名'))
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
  await save() // 串行于行名执行体链任务之后——终态判据
  expect(forwardSubmits()).toHaveLength(0) // 未和解零提交（红：现状直接 submit line-type-names）
  expect(snap()).toMatchObject({ version: 0, past: [] }) // 零移栈
  expect(useLineageStore.getState().needsReload).toBe(true) // 待重读位未被吞
  expect(useLineageStore.getState().lastWriteError).not.toBeNull() // 明确拒绝面
  expect(dbNamesMeta(FOLDER)).toBeNull() // meta 行零写（整组六行未落）
  expect(dbNoteRows().some((n) => n.content === '冲突牺牲品')).toBe(false) // 牺牲品零 B8 落库（CONFLICT 拒绝未成行）
})
