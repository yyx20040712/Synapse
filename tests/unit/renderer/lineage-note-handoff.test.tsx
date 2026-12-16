// @vitest-environment jsdom
/**
 * [G1] 真组件甲→乙交接：甲的定案正文先沿原图写链结算；只有成功且用户
 * 仍保留本次交接意图时才打开乙。失败保持甲稿只读可复制，禁止借交接绕过
 * 同图失败门；外部主动移焦使迟到成功不得再打开乙或夺回焦点。
 * [Task 4 T2] 磁盘恢复副本、owner 与 release 路径随恢复域退役；失败文字与
 * 界内稿件归属改以运行期真实写链、回滚、显式重试/放弃与真实 SQLite 验证，
 * 保留 idle/blur 已接纳未送达、迟到回执、续写（含空串）、回滚、本人重试与次数。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  api, bypassSql, FOLDER, graphPayload,
  dbNote,
  failNextSubmit,
  forwardSubmits,
  holdMain,
  releaseMain,
  seedNote,
  setupEdgeScope,
  show,
  snap,
  teardownEdgeScope
} from './w9-edge-scope-fixture'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { LineageWriteErrorAlert } from '../../../src/renderer/features/lineage/LineageWriteErrorAlert'
import { fireLineageNoteIdleCommit, noteDraftSnapshot, setNoteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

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
    root.render(<><LineageFloatingNotes contentRef={{ current: host }} /><LineageWriteErrorAlert /></>)
    useLineageViewStore.setState({ mode: 'edit', tool: 'select' })
  })
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  host.remove()
  setNoteDraftSnapshot(null)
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
const settle = async (turns = 12): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < turns; i++) await Promise.resolve()
  })
}

describe('在途续写的放弃边界', () => {
  it.each([false, true])('只允许放弃本人看见并确认的正文；重读期间稿件再次变化=%s', async (changed) => {
    await press('note-a')
    await type('note-a', '甲稿')
    holdMain()
    act(() => { expect(fireLineageNoteIdleCommit()).toBe(true) })
    await vi.waitFor(() => expect(forwardSubmits()).toHaveLength(1))
    await type('note-a', '甲稿续写')
    bypassSql('PRAGMA query_only=ON')
    try {
      await act(async () => {
        releaseMain()
        expect(await useLineageStore.getState().awaitForwardWrite()).toBe(false)
      })
    } finally {
      bypassSql('PRAGMA query_only=OFF')
    }
    expect(noteDraftSnapshot()?.text).toBe('甲稿续写')
    expect(dbNote('note-a')?.content).toBe('甲旧')
    const review = host.querySelector<HTMLButtonElement>('[data-testid="lineage-review-write"]')!
    await act(async () => review.click())
    const shown = document.querySelector<HTMLTextAreaElement>('[aria-label="未保存正文"]')!
    expect(shown.value).toBe('甲稿续写')
    const confirm = Array.from(document.querySelectorAll('button')).find((btn) => btn.textContent === '放弃并重新读取')!
    api.lineage.graph.mockImplementationOnce(async () => {
      if (changed) setNoteDraftSnapshot({ noteId: 'note-a', text: '更新的正文' })
      return { ok: true as const, data: graphPayload() }
    })
    await act(async () => { confirm.click(); await useLineageStore.getState().awaitForwardWrite() })
    expect(forwardSubmits()).toHaveLength(1)
    expect(dbNote('note-a')?.content).toBe('甲旧')
    if (changed) {
      expect(noteDraftSnapshot()?.text).toBe('更新的正文')
      expect(useLineageStore.getState().forwardWrite?.kind).toBe('conflict')
      expect(host.querySelector('[data-testid="lineage-review-write"]')).not.toBeNull()
    } else {
      expect(noteDraftSnapshot()).toBeNull()
      expect(useLineageStore.getState().forwardWrite).toBeNull()
      expect(note('note-a').textContent).toContain('甲旧')
      await press('note-b')
      expect(textarea('note-b')?.value).toBe('乙旧')
    }
  })
})

describe('失败文字与界内稿件归属（运行期写链与真库）', () => {
  const state = useLineageStore.getState

  async function rollBack(release: () => void): Promise<void> {
    bypassSql('PRAGMA query_only=ON')
    try {
      await act(async () => {
        release()
        await state().awaitForwardWrite()
      })
    } finally {
      bypassSql('PRAGMA query_only=OFF')
    }
    expect(state().forwardWrite?.kind).toBe('rollback')
    expect(dbNote('note-a')?.content).toBe('甲旧')
  }

  it.each(['clean', 'discard'] as const)('%s：真实回滚后只处置本人稿——真库、只读正文与快照一致', async (reason) => {
    await press('note-a')
    await type('note-a', '甲稿')
    await rollBack(() => textarea('note-a')!.blur())
    expect(noteDraftSnapshot(), '回滚保留本人稿').toEqual({ noteId: 'note-a', text: '甲稿' })
    expect(forwardSubmits(), '回滚只发过首笔').toHaveLength(1)
    await act(async () => {
      if (reason === 'discard') {
        api.lineage.graph.mockResolvedValueOnce({ ok: true, data: graphPayload() })
        await state().discardForwardWrite(state().forwardWrite!)
      } else {
        state().retrySave()
        await state().awaitForwardWrite()
      }
    })
    await settle()
    const expected = reason === 'discard' ? '甲旧' : '甲稿'
    expect(dbNote('note-a')?.content).toBe(expected)
    expect(note('note-a').textContent).toBe(expected)
    expect(noteDraftSnapshot()).toBeNull()
    expect(state().forwardWrite).toBeNull()
    expect(forwardSubmits(), '放弃重读不再提交；本人重试恰新增一笔').toHaveLength(reason === 'discard' ? 1 : 2)
  })

  it.each(['idle', 'blur'])('%s 已接纳但尚未到达主进程：真库零写、意图保本笔正文，放行后落库恰一次', async (entry) => {
    await press('note-a')
    await type('note-a', '甲稿')
    holdMain()
    try {
      await act(async () => {
        if (entry === 'idle') expect(fireLineageNoteIdleCommit()).toBe(true)
        else textarea('note-a')!.blur()
      })
      await vi.waitFor(() => expect(forwardSubmits()).toHaveLength(1))
      expect(state().forwardWrite?.kind).toBe('pending')
      expect(dbNote('note-a')?.content, '已接纳未送达：真库未被提前写入').toBe('甲旧')
      expect(state().floatingNotes.find((n) => n.id === 'note-a')?.content, '已接纳稿乐观在场').toBe('甲稿')
      expect((forwardSubmits()[0]!.forward as { content: string }).content, '冻结载荷保留本笔正文').toBe('甲稿')
    } finally {
      releaseMain()
    }
    await act(async () => { await state().awaitForwardWrite() })
    await settle()
    expect(dbNote('note-a')?.content).toBe('甲稿')
    expect(note('note-a').textContent).toBe('甲稿')
    expect(noteDraftSnapshot()).toBeNull()
    expect(forwardSubmits()).toHaveLength(1)
  })

  it.each(['drain', 'release'] as const)('在途续写（%s）：等待/迟到回执旧成功不清新稿，后续提交各恰一次', async (mode) => {
    await press('note-a')
    await type('note-a', '甲稿')
    holdMain()
    try {
      await act(async () => { expect(fireLineageNoteIdleCommit()).toBe(true) })
      await vi.waitFor(() => expect(forwardSubmits()).toHaveLength(1))
      expect(state().forwardWrite?.kind).toBe('pending')
      if (mode === 'release') {
        await type('note-a', '甲稿后续')
        expect(noteDraftSnapshot(), '在途续写独立存在').toEqual({ noteId: 'note-a', text: '甲稿后续' })
      }
    } finally {
      releaseMain()
    }
    await act(async () => { await state().awaitForwardWrite() })
    await settle()
    expect(dbNote('note-a')?.content).toBe('甲稿')
    if (mode === 'release') {
      expect(noteDraftSnapshot(), '旧成功不清在途续写稿').toEqual({ noteId: 'note-a', text: '甲稿后续' })
      expect(textarea('note-a')?.value).toBe('甲稿后续')
    } else {
      expect(noteDraftSnapshot()).toBeNull()
      await type('note-a', '甲稿后续')
      expect(noteDraftSnapshot(), '新输入独立成稿').toEqual({ noteId: 'note-a', text: '甲稿后续' })
    }
    await act(async () => {
      textarea('note-a')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      await state().awaitForwardWrite()
    })
    await settle()
    expect(forwardSubmits().map((c) => (c.forward as { content: string }).content)).toEqual(['甲稿', '甲稿后续'])
    expect(dbNote('note-a')?.content).toBe('甲稿后续')
    expect(dbNote('note-a')?.folderId).toBe(FOLDER)
    expect(note('note-a').textContent).toBe('甲稿后续')
    expect(noteDraftSnapshot()).toBeNull()
  })

  it.each(['甲稿续写', ''])('甲重试成功，仍保留提交期间续写的稿件和可编辑正文「%s」', async (later) => {
    await press('note-a')
    await type('note-a', '甲稿')
    holdMain()
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      releaseMain()
    }
    try {
      await act(async () => { expect(fireLineageNoteIdleCommit()).toBe(true) })
      await vi.waitFor(() => expect(forwardSubmits()).toHaveLength(1))
      await type('note-a', later)
      expect(noteDraftSnapshot(), '续写（含空串）独立驻稿').toEqual({ noteId: 'note-a', text: later })
      expect(dbNote('note-a')?.content, '首笔在途未抵主进程').toBe('甲旧')
      await rollBack(release)
    } finally {
      release()
    }
    expect(noteDraftSnapshot(), '回滚失败稿关联不覆盖续写稿').toEqual({ noteId: 'note-a', text: later })
    await act(async () => {
      state().retrySave()
      await state().awaitForwardWrite()
    })
    await settle()
    expect(dbNote('note-a')?.content).toBe('甲稿')
    expect(noteDraftSnapshot()?.text).toBe(later)
    expect(textarea('note-a')?.value).toBe(later)
    expect(forwardSubmits()).toHaveLength(2)
    expect(state().forwardWrite).toBeNull()
  })
})

describe('甲→乙写链交接', () => {
  it('甲写入失败：保甲原实字只读展示，不打开乙、不补焦、不再提交', async () => {
    await press('note-a')
    await type('note-a', '甲未定案')
    failNextSubmit()
    const external = document.createElement('button')
    document.body.appendChild(external)
    await act(async () => { external.focus() }) // blur 先收口甲；随后按下乙只登记交接意图
    await press('note-b')
    await vi.waitFor(() => expect(useLineageStore.getState().lastWriteError).toBe('Error: transport down'))
    expect(dbNote('note-a')).toMatchObject({ content: '甲旧' })
    expect(note('note-a').querySelector('.tl-note-text')!.textContent).toBe('甲未定案')
    expect(textarea('note-a')).toBeNull()
    expect(textarea('note-b')).toBeNull()
    expect(forwardSubmits().map((s) => s.command)).toEqual(['floating-note-edit'])
    expect(document.activeElement).not.toBe(textarea('note-b'))
    external.remove()
  })

  it('等待甲成功期间用户移焦外控件：迟到成功不打开乙、不复活旧焦点', async () => {
    await press('note-a')
    await type('note-a', '甲新')
    holdMain()
    await press('note-b')
    await vi.waitFor(() => expect(forwardSubmits()).toHaveLength(1))
    const external = document.createElement('button')
    document.body.appendChild(external)
    await act(async () => { external.focus() })
    await act(async () => { releaseMain(); await useLineageStore.getState().awaitForwardWrite() })
    await vi.waitFor(() => expect(dbNote('note-a')).toMatchObject({ content: '甲新' }))
    await act(async () => { await Promise.resolve() })
    expect(textarea('note-b')).toBeNull()
    expect(document.activeElement).toBe(external)
    expect(forwardSubmits()).toHaveLength(1)
    external.remove()
  })

  it('正控：甲成功且交接意图仍在，只打开乙并保留甲一步撤销', async () => {
    await press('note-a')
    await type('note-a', '甲新')
    holdMain()
    await press('note-b')
    await vi.waitFor(() => expect(forwardSubmits()).toHaveLength(1))
    await act(async () => { releaseMain(); await useLineageStore.getState().awaitForwardWrite() })
    await vi.waitFor(() => expect(textarea('note-b') !== null).toBe(true))
    expect(textarea('note-b')!.value).toBe('乙旧')
    expect(textarea('note-a')).toBeNull()
    expect(dbNote('note-a')).toMatchObject({ content: '甲新' })
    expect(snap().past).toHaveLength(1)
  })
})
