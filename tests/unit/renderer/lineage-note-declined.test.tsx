// @vitest-environment jsdom
/** [G1] 本地写未接纳不得被 fire 当成已交接；逆向未知占槽也须阻止新交互。 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  forwardSubmits,
  seedNote,
  setupEdgeScope,
  show,
  teardownEdgeScope
} from './w9-edge-scope-fixture'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import {
  fireLineageNoteCommit,
  noteDraftSnapshot,
  registerNoteDraftFlush,
  setNoteDraftSnapshot
} from '../../../src/renderer/features/lineage/lineage-note-draft'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLDivElement

beforeEach(async () => {
  await setupEdgeScope()
  seedNote('note-a', '甲旧')
  seedNote('note-b', '乙旧', 300, 40)
  await act(async () => { show() })
  host = document.createElement('div')
  host.className = 'tl-content'
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root.render(<LineageFloatingNotes contentRef={{ current: host }} />)
    useLineageViewStore.setState({ mode: 'edit', tool: 'select' })
  })
})

afterEach(async () => {
  useLineageStore.setState({ reverseUnknown: false } as never)
  await act(async () => { root.unmount() })
  setNoteDraftSnapshot(null)
  host.remove()
  teardownEdgeScope()
})

const note = (id: string): HTMLElement => host.querySelector<HTMLElement>(`.tl-note[data-note-id="${id}"]`)!
const textarea = (id: string): HTMLTextAreaElement | null => note(id).querySelector('textarea')
const press = async (id: string): Promise<void> => {
  await act(async () => {
    note(id).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
  })
}
const type = async (id: string, value: string): Promise<void> => {
  const ta = textarea(id)!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('写未接纳的显式交接结果', () => {
  it('真实变更被拒：commitRef=false 经 flushHandle 保 D，不清编辑稿', async () => {
    await press('note-a')
    await type('note-a', '甲未接纳')
    expect(noteDraftSnapshot()).toEqual({ noteId: 'note-a', text: '甲未接纳' })
    await act(async () => {
      useLineageStore.setState({
        forwardWrite: { kind: 'unknown', action: 'structure', noteId: null, message: '占槽' }
      })
      fireLineageNoteCommit()
    })
    expect(forwardSubmits()).toEqual([])
    expect(noteDraftSnapshot()).toEqual({ noteId: 'note-a', text: '甲未接纳' })
  })

  it('reverseUnknown 占槽且 forwardWrite=null：不开乙、不收口甲，已有稿保住', async () => {
    await press('note-a')
    await type('note-a', '甲待核')
    await act(async () => {
      useLineageStore.setState({ forwardWrite: null, reverseUnknown: true } as never)
    })
    await press('note-b')
    await act(async () => { fireLineageNoteCommit() })
    expect(textarea('note-b')).toBeNull()
    expect(noteDraftSnapshot()).toEqual({ noteId: 'note-a', text: '甲待核' })
    expect(forwardSubmits()).toEqual([])
  })

  it('正控：普通同值收口仍关闭编辑器、零写并清 D', async () => {
    await press('note-a')
    expect(noteDraftSnapshot()).toBeNull()
    await act(async () => { fireLineageNoteCommit() })
    expect(textarea('note-a')).toBeNull()
    expect(noteDraftSnapshot()).toBeNull()
    expect(forwardSubmits()).toEqual([])
  })

  it('正控：旧测试手工 void flush 正常返回仍按已交接清理', () => {
    setNoteDraftSnapshot({ noteId: 'note-a', text: '手工残稿' })
    registerNoteDraftFlush(() => { /* 旧测试 void 句柄：没有显式拒绝 */ })
    fireLineageNoteCommit()
    expect(noteDraftSnapshot()).toBeNull()
  })
})
