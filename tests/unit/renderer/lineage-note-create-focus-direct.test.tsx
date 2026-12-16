// @vitest-environment jsdom
/**
 * [F-NOTEFOCUS-01 回炉 r1-F4] useNoteCreateFocus 直驱受控消费格——判别力恢复：
 * 事实链集成格（lineage-note-create-focus.test.tsx）在桥世界调度下无法断言焦点
 * 呈现（consume 先于 React 重挂——该文件头注申报），聚焦判别只剩「事实链＋编辑器
 * 在座」的弱面。本件绕开桥世界：直接驱动 hook、手工发布事实（note-create-write-
 * receipt 总线）、**先挂重挂节点再交付 chain-settled**——恢复 activeElement 复焦
 * 判别与 C1 focusin 取消判别的直接断言（focus 恰一次/零补交付/零夺焦）。
 * always-active 裸 describe（K3）。
 */
import { useEffect, useRef } from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WriteAction } from '../../../src/shared/models/lineage-edit'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useNoteCreateFocus, type NoteCreateFocusCtl } from '../../../src/renderer/features/lineage/use-note-create-focus'
import { publishNoteCreateFact } from '../../../src/renderer/features/lineage/note-create-write-receipt'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null
let ctl: NoteCreateFocusCtl | null = null
let layer: HTMLDivElement | null = null

/** 直驱挂载：hook 许可 + 可注入重挂节点的层元素（consume 的 layerRef 查询域） */
function Harness(props: { bind(c: NoteCreateFocusCtl, layerEl: HTMLDivElement): void }): JSX.Element {
  const layerRef = useRef<HTMLDivElement | null>(null)
  const instance = useNoteCreateFocus(layerRef)
  useEffect(() => { props.bind(instance, layerRef.current!) })
  return <div ref={layerRef} />
}

const CHAIN = 10_000_001
const FOLDER = 'f-direct'
const actOf = (id: string): WriteAction => ({ kind: 'upsert-floating-note', input: { id, folderId: FOLDER, x: 1, y: 1, content: '' }, isNew: true })
const seedRow = (id: string): void => {
  useLineageStore.setState((s) => ({ floatingNotes: [...s.floatingNotes, { id, folderId: FOLDER, x: 1, y: 1, content: '', createdAt: 't', updatedAt: 't' }] }))
}
/** 重挂节点就位（模拟 React 回挂——textarea 挂进许可层的 .tl-note 容器） */
function mountNode(id: string): HTMLTextAreaElement {
  const ta = document.createElement('textarea')
  const note = document.createElement('div')
  note.className = 'tl-note'
  note.setAttribute('data-note-id', id)
  note.appendChild(ta)
  layer!.appendChild(note)
  ctl!.editorRef(ta)
  return ta
}
const armedStage = (): string | null => ctl!.armedSnapshot()?.stage ?? null

beforeEach(async () => {
  setQuitClosing(false)
  useLineageStore.setState({ folderId: FOLDER, sessionGeneration: 1, floatingNotes: [] })
  useLineageViewStore.setState({ mode: 'edit', tool: 'select' })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<Harness bind={(c, layerEl) => { ctl = c; layer = layerEl }} />)
  })
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  ctl = null
  layer = null
  setQuitClosing(false)
})

describe('useNoteCreateFocus 直驱受控消费（回炉 r1-F4 判别力）', () => {
  it('G1 重挂节点就位后交付 chain-settled：focus 恰一次（activeElement 判别）+K 清零补交付', async () => {
    const action = actOf('fn-d1') // 事实按动作引用身份过滤——同引用复用
    seedRow('fn-d1')
    await act(async () => { ctl!.acceptCreation('fn-d1', action) })
    expect(armedStage()).toBe('Q')
    await act(async () => { publishNoteCreateFact({ type: 'drain-start', action, chainId: CHAIN }) })
    expect(armedStage()).toBe('W')
    await act(async () => { publishNoteCreateFact({ type: 'success', action, chainId: CHAIN, savedId: 'fn-d1' }) })
    expect(armedStage()).toBe('A')
    expect(document.activeElement).not.toBeInstanceOf(HTMLTextAreaElement) // 交付前未复焦（行回填≠可聚焦）
    const ta = mountNode('fn-d1')
    await act(async () => { publishNoteCreateFact({ type: 'chain-settled', action: null, chainId: CHAIN, settled: 'clean' }) })
    expect(document.activeElement, '复焦真实发生（node.focus 恰一次）').toBe(ta)
    expect(armedStage(), '消费回 Ø').toBeNull()
    // 零补交付：焦点移到外控件后再发同链结算——K 已清，不夺焦
    const external = document.createElement('button')
    document.body.appendChild(external)
    await act(async () => { external.focus() })
    await act(async () => { publishNoteCreateFact({ type: 'chain-settled', action: null, chainId: CHAIN, settled: 'clean' }) })
    expect(document.activeElement, '后续 chain-settled 零补交付（零复焦）').toBe(external)
    external.remove()
  })

  it('G2 交付窗 C1 focusin 判别：外控件得焦取消许可，交付零复焦', async () => {
    const action = actOf('fn-d2')
    seedRow('fn-d2')
    await act(async () => { ctl!.acceptCreation('fn-d2', action) })
    await act(async () => { publishNoteCreateFact({ type: 'drain-start', action, chainId: CHAIN }) })
    const external = document.createElement('button')
    document.body.appendChild(external)
    await act(async () => {
      external.focus()
      external.dispatchEvent(new FocusEvent('focusin', { bubbles: true })) // C1 卸载窗：外移证明
    })
    expect(armedStage(), '主动移焦=许可取消').toBeNull()
    const ta = mountNode('fn-d2')
    await act(async () => {
      publishNoteCreateFact({ type: 'success', action, chainId: CHAIN, savedId: 'fn-d2' })
      publishNoteCreateFact({ type: 'chain-settled', action: null, chainId: CHAIN, settled: 'clean' })
    })
    expect(document.activeElement, '取消不可逆：交付零复焦').toBe(external)
    expect(ta.isConnected).toBe(true) // 节点在座但未被夺焦
    external.remove()
  })

  it('G3 结算时 activeElement 已外移：consume 判别不抢焦（K 清）', async () => {
    const action = actOf('fn-d3')
    seedRow('fn-d3')
    await act(async () => { ctl!.acceptCreation('fn-d3', action) })
    await act(async () => { publishNoteCreateFact({ type: 'drain-start', action, chainId: CHAIN }) })
    await act(async () => { publishNoteCreateFact({ type: 'success', action, chainId: CHAIN, savedId: 'fn-d3' }) })
    const ta = mountNode('fn-d3')
    const external = document.createElement('button')
    document.body.appendChild(external)
    await act(async () => { external.focus() }) // 结算前已外移（consume 的 C1 判据）
    await act(async () => { publishNoteCreateFact({ type: 'chain-settled', action: null, chainId: CHAIN, settled: 'clean' }) })
    expect(document.activeElement, '外移在先=不抢焦').toBe(external)
    expect(ta.isConnected, '节点在座但未被夺焦').toBe(true)
    expect(armedStage()).toBeNull()
    external.remove()
  })

  it('G4 异 savedId：C3 取消+零复焦+后续 chain-settled 零补交付', async () => {
    const action = actOf('fn-d4')
    seedRow('fn-d4')
    await act(async () => { ctl!.acceptCreation('fn-d4', action) })
    await act(async () => { publishNoteCreateFact({ type: 'drain-start', action, chainId: CHAIN }) })
    expect(armedStage()).toBe('W')
    await act(async () => { publishNoteCreateFact({ type: 'success', action, chainId: CHAIN, savedId: 'fn-echo-other' }) })
    expect(armedStage(), '回显 id 异于请求=取消（C3 savedId 守卫）').toBeNull()
    const ta = mountNode('fn-d4')
    await act(async () => { publishNoteCreateFact({ type: 'chain-settled', action: null, chainId: CHAIN, settled: 'clean' }) })
    expect(document.activeElement, '取消后交付零复焦').not.toBe(ta)
    // 后续 chain-settled 零补交付：再发同链整组事实（armed 已空=过滤面承接）
    await act(async () => {
      publishNoteCreateFact({ type: 'success', action, chainId: CHAIN, savedId: 'fn-d4' })
      publishNoteCreateFact({ type: 'chain-settled', action: null, chainId: CHAIN, settled: 'clean' })
    })
    expect(armedStage()).toBeNull()
    expect(document.activeElement, '零补交付（不复活许可）').not.toBe(ta)
    expect(document.activeElement).toBe(document.body)
  })
})
