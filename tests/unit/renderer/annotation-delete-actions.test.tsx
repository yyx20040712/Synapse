// @vitest-environment jsdom
/** [F-FOLDERFLOW-01] V08f：真实弹层按钮、篇写链、课题历史和 SQLite。 */
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Annotation } from '../../../src/shared/models/annotation'
import { AnnotationPopups, type PopupTarget } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import { annotationWriteGen, isAnnotationWriteLive, saveAnnotationDraft } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { peekTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import { blockLane } from '../../utils/reader-note-raw-gates'
import { coordinator, generation, repos } from '../../utils/w4-isolation-fixture'
import { beginReceiptWorld, type ReceiptWorld } from './reader-comment-receipt-world'
import { RECT } from './reader-save-detached-world'

const paperId = 'annotation-delete'
let w: ReceiptWorld
let row: Annotation
let root: Root | null
let host: HTMLDivElement

function Popups(): JSX.Element {
  const [menu, setMenu] = useState<PopupTarget | null>({ annotation: row, rect: RECT })
  const [editing, setEditing] = useState<PopupTarget | null>(null)
  const [busy, setBusy] = useState(false)
  return <AnnotationPopups menu={menu} editing={editing} busy={busy} setMenu={setMenu}
    setEditing={setEditing} setBusy={setBusy} onChanged={() => undefined} />
}

function mountMenu(): void {
  root = createRoot(host)
  act(() => { root!.render(<Popups />) })
}

function button(label: string): HTMLButtonElement {
  const target = [...document.querySelectorAll('button')].find((el) =>
    el.closest('[data-testid="annotation-menu"], [data-testid="annotation-editor"]') !== null &&
    (el.getAttribute('aria-label') ?? el.textContent) === label)
  if (target === undefined || target.disabled) throw new Error(`找不到可用的${label}按钮`)
  return target
}

function warning(): string | undefined {
  return document.getElementById(button('删除').getAttribute('aria-describedby') ?? '')?.textContent ?? undefined
}

beforeEach(() => {
  w = beginReceiptWorld()
  row = w.insertAnnotation(paperId, '已提交的批注')
  w.seedTabs([{ paperId, annotations: [row], instanceId: 'original' }], paperId)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = null
  vi.spyOn(window, 'confirm').mockReturnValue(false)
})

afterEach(async () => {
  act(() => { root?.unmount() })
  host.remove()
  vi.restoreAllMocks()
  await w.dispose()
})

it.each(['菜单', '编辑器'])('%s：同篇写尚未出链时重复点删除，不询问、只取一号且只删一次', async (entry) => {
  mountMenu()
  if (entry === '编辑器') act(() => { button('添加笔记').click() })
  const remove = vi.spyOn(repos.annotations, 'delete')
  const target = button('删除')
  const release = await blockLane(paperId)
  let nextId: number | undefined
  try {
    act(() => { target.click() })
    await w.drain()
    act(() => { target.click() })
    await w.drain()
    nextId = peekTopicHistorySession()?.nextRequestId
    expect(w.log.submits).toHaveLength(0)
    expect(w.rowComment(row.id)).toBe('已提交的批注')
  } finally {
    release()
    await w.drain()
  }
  expect(window.confirm).not.toHaveBeenCalled()
  expect(nextId).toBe(2)
  expect(w.log.submits.map(r => [r.requestId, r.command])).toEqual([[1, 'annotation-delete']])
  expect(remove.mock.calls).toEqual([[row.id]])
  expect(w.rowComment(row.id)).toBeNull()
  expect(w.storeComment(paperId, row.id)).toBeNull()
  expect(coordinator.getSnapshot(generation).past.map(unit => unit.command)).toEqual(['annotation-delete'])
  expect(host.childElementCount).toBe(0)
})

it('菜单取消：关闭菜单，零占号、零提交、零写、零墓碑，保留批注及草稿', async () => {
  saveAnnotationDraft(row.id, '未落库草稿', true)
  const gen = annotationWriteGen(row.id)
  mountMenu()
  act(() => { button('取消').click() })
  await w.drain()
  expect(host.childElementCount).toBe(0)
  // [W11-R B2] 先取号再取消也不允许，不能只看提交数。
  expect(peekTopicHistorySession()?.nextRequestId ?? 1).toBe(1)
  expect(w.log.submits).toHaveLength(0)
  expect(w.log.cancels).toHaveLength(0)
  expect(w.rowComment(row.id)).toBe('已提交的批注')
  expect(useReaderStore.getState().tabs[paperId]?.annotations.map(a => a.id)).toEqual([row.id])
  expect(w.storeComment(paperId, row.id)).toBe('已提交的批注')
  expect(w.draft(row.id)).toEqual({ comment: '未落库草稿', failed: true })
  expect(isAnnotationWriteLive(row.id, gen)).toBe(true)
  expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
  expect(coordinator.getSnapshot(generation).future).toHaveLength(0)
  expect(window.confirm).not.toHaveBeenCalled()
})

it('编辑器在点击前说明未保存批注的处置；提示不补写，保存成功后移除', async () => {
  w.edit(row)
  expect(warning()).toBeUndefined()
  w.type('改后批注')
  expect(warning()).toBe('删除会放弃未保存的批注')
  expect(w.sqlWrites(row.id)).toBe(0)
  await w.idle()
  expect(w.rowComment(row.id)).toBe('改后批注')
  expect(warning()).toBeUndefined()
})

it('离体失败草稿在菜单中也有删除提示，不代为保存', () => {
  saveAnnotationDraft(row.id, '尚未写入', true)
  mountMenu()
  expect(warning()).toBe('删除会放弃未保存的批注')
  expect(w.draft(row.id)).toEqual({ comment: '尚未写入', failed: true })
  expect(w.log.submits).toHaveLength(0)
})
