// @vitest-environment jsdom
/**
 * 无磁盘恢复服务（夹具不装配 recovery 域）时的悬浮笔记续写特征：真实 LineageFloatingNotes＋
 * 真实课题链协调器＋SQLite。
 *
 * 用户路径：打开笔记键入「甲」→停顿到期提交（回执在途）→在途窗内续写或清空→离开脉络页
 * （收口提交因落库在途被跳过）→回页→回执到达→失败时显式重试→重开后继续编辑→停顿提交或失焦回收。
 * 矩阵=回执结局（迟到成功／真实回滚／提交后丢回执）× 在途续写（续写「甲乙」／清空）× 回页时机
 * （回执前／回执后）。
 *
 * 验证内容：
 * - 在途：首笔回执未到时正向写相位为 pending；提前回页的编辑器不开放，也不产生第二笔提交。
 * - 保稿：离页保留未交接的后稿；旧回执结算不清后稿。
 * - 失败后：编辑器不强开，保留稿只读可复制；普通保存不重发失败稿；只有显式重试发出第二笔——
 *   丢回执重交原号原件，已确认回滚换号（新 requestId、同 forward 载荷）；重试成功才重开编辑器。
 * - 重开后编辑：编辑器保留后稿，继续键入后停顿提交落库；空稿停顿不回收，失焦按既有规则回收。
 * - 历史、落库与归属：课题链历史两笔、零重做；数据库只出现确认后的内容；笔记留在原图，
 *   异图哨兵不变；全部提交同一 originInstance，首笔图域=默认工作区。
 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import {
  api,
  bypassSql,
  dbNote,
  dbNoteRows,
  FOLDER,
  FOLDER_B,
  forwardSubmits,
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
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { switchViewWithFlush } from '../../../src/renderer/app/view-flush'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const A = 'edit-a'
const SENTINEL = 'sentinel'
type Outcome = '迟到成功' | '真实回滚' | '丢回执'
type Back = '回执前' | '回执后'
const outcomes: readonly Outcome[] = ['迟到成功', '真实回滚', '丢回执']
const continuations: ReadonlyArray<{ edit: string; text: string }> = [
  { edit: '续写', text: '甲乙' },
  { edit: '清空', text: '' }
]
const backs: readonly Back[] = ['回执前', '回执后']
const cases = outcomes.flatMap((outcome) =>
  continuations.flatMap(({ edit, text }) => backs.map((back) => ({ outcome, edit, text, back })))
)

/** 手写门闩（tsconfig.web lib=ES2022，无 Promise.withResolvers） */
function latch(): { promise: Promise<void>; open: () => void } {
  let open = (): void => undefined
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

it.each(cases)('无磁盘：$outcome × $edit「$text」× $back 回页', async ({ outcome, text, back }) => {
  vi.useFakeTimers()
  await setupEdgeScope()
  const host = document.createElement('div')
  host.className = 'tl-content'
  document.body.appendChild(host)
  const root = createRoot(host)
  const state = () => useLineageStore.getState()
  const mountPage = (): void => {
    root.render(
      <>
        <LineageFloatingNotes contentRef={{ current: host }} />
        <LineageWriteErrorAlert />
      </>
    )
  }
  const editor = (): HTMLTextAreaElement | null =>
    host.querySelector<HTMLTextAreaElement>(`.tl-note[data-note-id="${A}"] textarea`)
  const readonlyText = (): HTMLElement | null =>
    host.querySelector<HTMLElement>(`.tl-note[data-note-id="${A}"] .tl-note-text`)
  const forwardKind = (): string | null => state().forwardWrite?.kind ?? null
  const type = async (value: string): Promise<void> => {
    const textarea = editor()
    if (textarea === null) throw new Error('原稿当前不可输入')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, value)
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  let onPage = true
  const leavePage = async (): Promise<void> => {
    await act(async () => {
      switchViewWithFlush('lineage', 'library', () => {
        root.render(null)
        lineagePageUnmounted()
        onPage = false
      })
    })
  }
  const returnToPage = async (): Promise<void> => {
    await act(async () => {
      switchViewWithFlush('library', 'lineage', () => {
        lineagePageMounted()
        onPage = true
        mountPage()
      })
    })
  }

  // 首笔回执的结局由桥桩单点决定（内层仍是真实课题链协调器与 SQLite）
  const gate = latch()
  const bridge = window.apiHistoryIsolation!
  const realSubmit = bridge.submit
  const packets: string[] = []
  bridge.submit = async (req) => {
    packets.push(JSON.stringify(req))
    const isFirst = packets.length === 1
    // 真实回滚：首笔在到达协调器之前扣住——放行时库已只读，落库真实失败
    if (isFirst && outcome === '真实回滚') await gate.promise
    const reply = await realSubmit(req)
    // 迟到成功／丢回执：协调器已落库，回执未交回渲染进程
    if (isFirst && outcome !== '真实回滚') {
      await gate.promise
      if (outcome === '丢回执') throw new Error('数据库提交后回执断开')
    }
    return reply
  }
  let readOnly = false
  const setReadOnly = (on: boolean): void => {
    // 两条完整静态字面量（不拼接 SQL）；只在确实置只读之后才恢复
    if (on === readOnly) return
    bypassSql(on ? 'PRAGMA query_only=ON' : 'PRAGMA query_only=OFF')
    readOnly = on
  }

  try {
    expect('recovery' in api, '前提：未装配磁盘恢复服务').toBe(false)
    seedNote(A, '旧稿')
    seedNote(SENTINEL, '异图正文', 90, 80, FOLDER_B)
    show()
    useLineageViewStore.setState({ mode: 'edit', tool: 'select', zoom: 1 })
    await act(async () => {
      mountPage()
    })
    const shell = host.querySelector(`.tl-note[data-note-id="${A}"]`)
    if (shell === null) throw new Error('笔记未渲染')
    await act(async () => {
      shell.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
    })
    await type('甲')
    await act(async () => {
      expect(fireLineageNoteIdleCommit(), '停顿到期提交首稿').toBe(true)
    })
    expect(packets).toHaveLength(1)
    expect(
      dbNote(A)?.content,
      '迟到成功与丢回执：首稿已落库；真实回滚：首笔尚未到达协调器'
    ).toBe(outcome === '真实回滚' ? '旧稿' : '甲')
    expect(forwardKind(), '首笔回执在途').toBe('pending')

    await type(text)
    await leavePage()
    expect(noteDraftSnapshot(), '离页保留未交接后稿').toEqual({ noteId: A, text })
    const folderAtLeave = dbNote(A)?.folderId

    if (back === '回执前') {
      await returnToPage()
      expect(editor() === null, '回执未到：提前回页的编辑器不开放').toBe(true)
      expect(noteDraftSnapshot(), '回执未到：后稿仍在').toEqual({ noteId: A, text })
      expect(forwardKind()).toBe('pending')
      expect(packets, '回执未到：不产生第二笔提交').toHaveLength(1)
    }

    if (outcome === '真实回滚') setReadOnly(true)
    await act(async () => {
      gate.open()
      await state().awaitForwardWrite()
    })
    setReadOnly(false)
    expect(noteDraftSnapshot(), '旧回执结算不清后稿').toEqual({ noteId: A, text })
    expect(forwardKind()).toBe(outcome === '迟到成功' ? null : outcome === '丢回执' ? 'unknown' : 'rollback')
    expect(dbNote(A)?.content, '回执到达不夹带后稿').toBe(outcome === '真实回滚' ? '旧稿' : '甲')
    if (back === '回执后') await returnToPage()

    if (outcome !== '迟到成功') {
      expect(editor() === null, '失败态不强开编辑器').toBe(true)
      expect(readonlyText()?.textContent, '失败稿只读展示').toBe(text)
      expect(readonlyText()?.style.userSelect, '失败稿可复制').toBe('text')
      await act(async () => {
        await state().save()
      })
      expect(packets, '普通保存不重发失败稿').toHaveLength(1)
      await act(async () => {
        state().retrySave()
        await state().awaitForwardWrite()
      })
      expect(snap().past, '重试落定=第一笔历史').toHaveLength(1)
      expect(dbNote(A)?.content, '重试只落首稿').toBe('甲')
      expect(noteDraftSnapshot(), '重试结算不清后稿').toEqual({ noteId: A, text })
      const [first, second] = forwardSubmits()
      expect(packets).toHaveLength(2)
      if (first === undefined || second === undefined) throw new Error('应有两笔提交记录')
      if (outcome === '丢回执') {
        expect(packets[1], '丢回执：原号原件').toBe(packets[0])
      } else {
        expect(second.requestId, '已确认回滚：换号').toBeGreaterThan(first.requestId)
        expect(second.forward, '已确认回滚：同 forward 载荷').toEqual(first.forward)
      }
    }

    expect(editor()?.value, '重开后编辑器保留本次后稿').toBe(text)
    const committed = text === '' ? null : `${text}丙`
    const sent = packets.length
    if (committed === null) {
      await act(async () => {
        expect(fireLineageNoteIdleCommit(), '空稿停顿不回收').toBe(false)
      })
      expect(packets).toHaveLength(sent)
      expect(dbNote(A)?.content, '清空尚未落库').toBe('甲')
      expect(noteDraftSnapshot()?.text).toBe('')
      const textarea = editor()
      if (textarea === null) throw new Error('空稿编辑器未打开')
      await act(async () => {
        textarea.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
        await state().awaitForwardWrite()
      })
    } else {
      await type(committed)
      expect(noteDraftSnapshot(), '重开后键入更新草稿').toEqual({ noteId: A, text: committed })
      await act(async () => {
        expect(fireLineageNoteIdleCommit(), '重开后停顿到期提交').toBe(true)
        await state().awaitForwardWrite()
      })
    }

    expect(packets).toHaveLength(sent + 1)
    expect(dbNote(A)?.content ?? null, '数据库只出现确认后的内容').toBe(committed)
    expect(state().floatingNotes.find((n) => n.id === A)?.content).toBe(committed ?? undefined)
    expect(noteDraftSnapshot(), '落定后无未收口草稿').toBeNull()
    expect(snap().past, '课题链历史两笔').toHaveLength(2)
    expect(snap().future, '零重做').toHaveLength(0)
    expect(dbNoteRows()).toHaveLength(committed === null ? 1 : 2)
    expect(folderAtLeave).toBe(FOLDER)
    if (committed !== null) expect(dbNote(A)?.folderId).toBe(FOLDER)
    expect(dbNote(SENTINEL)?.content, '异图哨兵不变').toBe('异图正文')
    expect(api.lineage.removeFloatingNote).not.toHaveBeenCalled()
    expect(api.lineage.upsertFloatingNote).not.toHaveBeenCalled()
    const [first, ...rest] = forwardSubmits()
    expect(first?.originInstance, '提交带来源实例').toBeTruthy()
    expect(rest.every((record) => record.originInstance === first?.originInstance), '全部提交同一来源实例').toBe(true)
    const firstPacket = packets[0]
    if (firstPacket === undefined) throw new Error('缺少首笔提交')
    const workspaceId = (JSON.parse(firstPacket) as { request: { unit: { forward: { workspaceId: string } } } })
      .request.unit.forward.workspaceId
    expect(workspaceId, '首笔图域=默认工作区').toBe('default')
  } finally {
    if (readOnly) setReadOnly(false)
    await act(async () => {
      gate.open()
      await state().awaitForwardWrite()
      root.unmount()
    })
    if (!onPage) lineagePageMounted()
    bridge.submit = realSubmit
    host.remove()
    setNoteDraftSnapshot(null)
    teardownEdgeScope()
    vi.useRealTimers()
  }
})
