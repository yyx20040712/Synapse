// @vitest-environment jsdom
/**
 * W9⑥ 悬浮笔记隔离合约（矩阵⑥行·R 件；夹具=w9-edge-scope-fixture 复用——同
 * 图域真库/真协调器/隔离桥桩装配单源＋[W9⑥] 笔记行种子/实读口/投影植入）。
 * 真实宿主 LineageFloatingNotes（右键菜单→创建即编辑态 textarea→blur）驱动，
 * 逐项核 w9-impl-plan §4 提交⑥：
 * 1) 创建（含空正文实体）→恰一条 floating-note-add＋B8 零入项＋SQLite 行；P2
 *    成功复焦（同动作引用→真实写回 id→链终态 focus）与主动移焦取消；
 * 2) 编辑→idle 到期仍保框提交（keepOpen）→blur 同值零重复；
 * 3) 中文合成中无部分写（组词期 idle 到期不提交）；compositionend 后到期提交
 *    终值；合成期 blur 提交定案值恰一次；
 * 4) 坐标拖动/删除/空稿 blur 回收各自 W1 往返＋W8 键盘双向（SQLite 行同步）；
 * 5) 来源区分（§3.1 第四条）：纯 refresh 零业务项；活草稿卸载残稿按原代结算
 *    恰一次；非空内存缺行残稿经恢复重放只排原队列（不入用户历史、W1 零）；
 * 6) 切图扣住回执：原 owner 会话只回显一次、新活动夹字节不动、换图 W8 键盘拒。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  api, setupEdgeScope, teardownEdgeScope, dbNote, dbNoteRows, entryData, snap, requestIds, storeNotes,
  undoStackDepth, holdMain, releaseMain, forwardSubmits, reverseSubmits, runKeyboard, show, showOther,
  seedNote, FOLDER, FOLDER_B
} from './w9-edge-scope-fixture'
import { ApiClientError } from '../../../src/renderer/api/client'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { noteDraftSnapshot, setNoteDraftSnapshot, fireLineageNoteIdleCommit } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { settleNoteDraftResidual } from '../../../src/renderer/features/lineage/lineage-note-draft-settle'
import { rebuildLineageEntry } from './lineage-entry-rebuild'
import { subscribeNoteCreateFact, type NoteCreateFact } from '../../../src/renderer/features/lineage/note-create-write-receipt'
import { runWithNoteWriteSource } from '../../../src/renderer/features/lineage/lineage-note-draft-identity'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLDivElement
let contentRef: { current: HTMLDivElement | null }

beforeEach(async () => {
  await setupEdgeScope()
  show()
  host = document.createElement('div')
  host.className = 'tl-content'
  document.body.appendChild(host)
  contentRef = { current: host }
  root = createRoot(host)
  await act(async () => {
    root.render(<LineageFloatingNotes contentRef={contentRef} />)
    useLineageViewStore.setState({ mode: 'edit', tool: 'select' })
  })
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  host.remove()
  teardownEdgeScope()
})

const save = (): Promise<void> => useLineageStore.getState().save()
/** 读图投影重植（act 包裹——组件订阅面同帧重渲染） */
const redraw = async (): Promise<void> => { await act(async () => { show() }) }

/** 右键空白→创建菜单→新建（真实交互路径；菜单 portal=document.body）；返回创建出的
 *  textarea。jsdom 焦点 quirk：创建即编辑态的 focus effect/P2 consume 在真实浏览器
 *  聚焦 textarea，jsdom 下 activeElement 停留 body——显式 focus 对齐真实焦点态
 *  （断言面=W1/B8/DB 行为，非 jsdom 焦点机制） */
const createViaMenu = async (): Promise<HTMLTextAreaElement> => {
  await act(async () => {
    host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 200 }))
  })
  await act(async () => {
    document.querySelector('[data-testid="note-anchor-menu"]')!.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click()
  })
  const ta = host.querySelector<HTMLTextAreaElement>('.tl-note-input')!
  expect(ta).toBeDefined()
  await act(async () => { ta.focus() })
  return ta
}

const typeText = async (ta: HTMLTextAreaElement, value: string): Promise<void> => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** 组词序（JS 合成事件=Chromium 事件序）：compositionstart→input[片段] */
const composeType = async (ta: HTMLTextAreaElement, fragment: string): Promise<void> => {
  await act(async () => {
    ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, fragment)
    ta.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))
  })
}

it('创建（空正文实体）→恰一条 add 单元＋SQLite 行；P2 成功复焦，主动移焦取消不复活', async () => {
  const facts: NoteCreateFact[] = []
  const unsubscribe = subscribeNoteCreateFact((f) => facts.push(f))
  const ta = await createViaMenu()
  const noteId = storeNotes().at(-1)!.id
  expect(forwardSubmits()).toHaveLength(1) // 接纳段已派发（乐观显示编辑在场）
  expect(forwardSubmits()[0]).toMatchObject({ command: 'floating-note-add' })
  expect(undoStackDepth()).toBe(0) // B8 pushHistory 被替代
  expect(useLineageStore.getState().queue).toHaveLength(0)
  await typeText(ta, '首条笔记')
  await act(async () => { ta.blur() })
  await save()
  unsubscribe()
  expect(dbNote(noteId)).toMatchObject({ id: noteId, folderId: FOLDER, content: '首条笔记' })
  expect(storeNotes().find((n) => n.id === noteId)).toMatchObject({ content: '首条笔记' }) // 回显=服务器行
  // 隔离链事实（NOTE_CHAIN_BASE 命名空间——B8 链的 chain-settled 广播不冒领）
  const noteFacts = facts.filter((f) => f.action !== null || f.chainId >= 10_000_000)
  expect(noteFacts.map((f) => f.type)).toEqual(['drain-start', 'success', 'chain-settled']) // 同动作引用→真实写回 id→链终态
  expect(noteFacts.find((f) => f.type === 'success')!.savedId).toBe(noteId)
  expect(noteFacts.find((f) => f.type === 'chain-settled')!.settled).toBe('clean')
  // 主动移焦：复焦许可已被消费（blur 提交=合法第二单元 add+edit；无第二次创建）
  await act(async () => { host.focus() })
  await save()
  expect(forwardSubmits().map((f) => f.command)).toEqual(['floating-note-add', 'floating-note-edit'])
  expect(forwardSubmits().filter((f) => f.command === 'floating-note-add')).toHaveLength(1) // 迟到交互不当第二次创建
})

it('编辑→idle 到期仍保框提交；blur 同值零重复；同值 blur 不派发', async () => {
  seedNote('fn-x', '原稿')
  await redraw()
  const note = host.querySelector<HTMLElement>('.tl-note[data-note-id="fn-x"]')!
  await act(async () => { note.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })) })
  const ta = host.querySelector<HTMLTextAreaElement>('.tl-note-input')!
  await typeText(ta, '改后正文')
  await act(async () => { expect(fireLineageNoteIdleCommit()).toBe(true) }) // idle 到期：提交但不关编辑器（提交与关闭解耦）
  await act(async () => { await useLineageStore.getState().save() })
  expect(forwardSubmits()).toHaveLength(1)
  expect(forwardSubmits()[0]).toMatchObject({ command: 'floating-note-edit' })
  expect(host.querySelector('.tl-note-input')).not.toBeNull() // idle 提交仍保框（不关编辑器）
  expect(dbNote('fn-x')).toMatchObject({ content: '改后正文' })
  await act(async () => { ta.blur() }) // 同值 blur：零重复
  await save()
  expect(forwardSubmits()).toHaveLength(1)
  expect(requestIds()).toHaveLength(1)
})

it('中文合成：组词中 idle 到期零部分写；compositionend 后到期提交终值；合成期 blur 提交定案值', async () => {
  seedNote('fn-ime', '甲')
  await redraw()
  const note = host.querySelector<HTMLElement>('.tl-note[data-note-id="fn-ime"]')!
  await act(async () => { note.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })) })
  const ta = host.querySelector<HTMLTextAreaElement>('.tl-note-input')!
  await composeType(ta, '甲组词')
  await act(async () => { expect(fireLineageNoteIdleCommit()).toBe(false) }) // 组词中 idle 到期：不提交（片段不入单元/快照）
  await save()
  expect(forwardSubmits()).toHaveLength(0)
  expect(dbNote('fn-ime')).toMatchObject({ content: '甲' })
  await act(async () => { ta.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '甲组词终' })) })
  await typeText(ta, '甲组词终')
  await act(async () => { expect(fireLineageNoteIdleCommit()).toBe(true) }) // compositionend 后到期：终值一次
  await act(async () => { await useLineageStore.getState().save() })
  expect(forwardSubmits()).toHaveLength(1)
  expect(dbNote('fn-ime')).toMatchObject({ content: '甲组词终' })
  // 合成期 blur：提交 draft 实际值（快照对齐），恰一次
  await composeType(ta, '乙组')
  await act(async () => { ta.blur() })
  await save()
  expect(forwardSubmits()).toHaveLength(2)
  expect(dbNote('fn-ime')).toMatchObject({ content: '乙组' })
  expect(requestIds()).toHaveLength(2)
})

it('空稿 blur 回收=remove 往返；拖动改坐标；W8 键盘双向 SQLite 同步', async () => {
  seedNote('fn-d', '待删')
  await redraw()
  // 空稿回收：创建（空正文）后直接 blur
  const ta = await createViaMenu()
  const createdId = storeNotes().at(-1)!.id
  await act(async () => { ta.blur() })
  await save()
  expect(forwardSubmits().map((f) => f.command)).toEqual(['floating-note-add', 'floating-note-remove'])
  expect(dbNote(createdId)).toBeNull()
  expect(storeNotes().some((n) => n.id === createdId)).toBe(false)
  // 坐标拖动：live!==start 才提交（同值 up 零写）；前驱 remove 在途→冻结排队等前驱
  const note = host.querySelector<HTMLElement>('.tl-note[data-note-id="fn-d"]')!
  expect(dbNote('fn-d')).toMatchObject({ x: 30, y: 40 })
  // 拖柄落点=use-note-drag 同径（用户语境包裹——无语境直调落回 B8 为既有设计）
  await act(async () => {
    runWithNoteWriteSource({ source: 'user' }, () => useLineageStore.getState().updateFloatingNote('fn-d', { x: 70, y: 80 }))
  })
  await vi.waitFor(() => expect(forwardSubmits().at(-1)).toMatchObject({ command: 'floating-note-edit' }))
  await save()
  expect(dbNote('fn-d')).toMatchObject({ x: 70, y: 80, content: '待删' })
  // W8 键盘双向：undo 恢复坐标、redo 再写；菜单删除=remove 单元
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbNote('fn-d')).toMatchObject({ x: 30, y: 40 })
  expect(storeNotes().find((n) => n.id === 'fn-d')).toMatchObject({ x: 30, y: 40 })
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbNote('fn-d')).toMatchObject({ x: 70, y: 80 })
  expect(reverseSubmits().map((r) => r.direction)).toEqual(['undo', 'redo'])
  await act(async () => {
    note.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }))
  })
  await act(async () => {
    document.querySelector('[data-testid="note-anchor-menu"]')!.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click()
  })
  await save()
  expect(dbNote('fn-d')).toBeNull() // 菜单删除往返（undo 可恢复）
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbNote('fn-d')).toMatchObject({ id: 'fn-d', content: '待删', x: 70, y: 80 }) // 恢复同 id
})

it('来源区分：纯 refresh 零业务项；活草稿卸载残稿按原代结算恰一次；非空内存缺行残稿经恢复重放只排原队列（无入栈）', async () => {
  seedNote('fn-s', '起点')
  await redraw()
  // ① 纯 refresh：读图投影重植——零 W1/零 B8
  await redraw()
  expect(forwardSubmits()).toHaveLength(0)
  expect(undoStackDepth()).toBe(0)
  expect(useLineageStore.getState().queue).toHaveLength(0)
  // ② 活草稿卸载：收口提交因落库在途被跳过（flushing 窗 fire no-op——既有合约
  // closeOutDeclined）→卸载清理保留快照→残稿交接按捕获原代结算恰一次
  const note = host.querySelector<HTMLElement>('.tl-note[data-note-id="fn-s"]')!
  await act(async () => { note.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })) })
  const ta = host.querySelector<HTMLTextAreaElement>('.tl-note-input')!
  await typeText(ta, '卸载残留正文')
  const generationAtEdit = useLineageStore.getState().sessionGeneration
  // flushing 窗收口被跳过（fire no-op——closeOutDeclined 置位，卸载清理保留快照）：
  // 夹具对 fireLineageNoteCommit 的计数桩不承载该行为——此处用原模块函数（同
  // quit-flush ②.5 的真实收口入口）
  const actualPath = '../../../src/renderer/features/lineage/lineage-note-draft'
  const actualDraft = (await vi.importActual(actualPath)) as { fireLineageNoteCommit(): void }
  await act(async () => {
    useLineageStore.setState({ flushing: true })
    actualDraft.fireLineageNoteCommit() // flushing 窗：no-op——closeOutDeclined 置位
  })
  await act(async () => { root.unmount() }) // 卸载（React 不派发 blur）——快照驻注册族
  await act(async () => { useLineageStore.setState({ flushing: false }) })
  const settled = await settleNoteDraftResidual()
  expect(settled).toBe(true)
  expect(forwardSubmits()).toHaveLength(1)
  expect(forwardSubmits()[0]).toMatchObject({ command: 'floating-note-edit', originInstance: String(generationAtEdit) }) // 原意图身份
  expect(dbNote('fn-s')).toMatchObject({ content: '卸载残留正文' })
  expect(undoStackDepth()).toBe(0) // 残稿不经 B8 recorder
  // ③ 非空内存缺行残稿（原笔记不在当前图）：重挂经 restoreCtl.createNewNote→
  // 恢复重放——只排原队列（无入栈；recorder 零接纳），W1 相对 ② 零增量；落库由
  // 队列正道承担（同 ID/folder B/正文「恢复稿」）
  await act(async () => {
    showOther()
    setNoteDraftSnapshot({ noteId: 'fn-s', text: '恢复稿' })
  })
  host = document.createElement('div')
  host.className = 'tl-content'
  document.body.appendChild(host)
  contentRef = { current: host }
  root = createRoot(host) // ② 已 unmount——③ 用新宿主/新 root 重挂（React root 不可复用）
  await act(async () => {
    root.render(<LineageFloatingNotes contentRef={contentRef} />)
    useLineageViewStore.setState({ mode: 'edit', tool: 'select' })
  })
  await vi.waitFor(() => expect(useLineageStore.getState().queue).toHaveLength(1)) // 原队列恰一（时间锚——防提前断言）
  const replayId = storeNotes().at(-1)!.id // 乐观笔记随接纳在场
  expect(storeNotes().at(-1)).toMatchObject({ content: '恢复稿' })
  expect(undoStackDepth()).toBe(0) // 恢复重放零入栈（recorder 零）
  expect(forwardSubmits()).toHaveLength(1) // topic 相对 :238 无增量（仍为 ② 的一条）
  await act(async () => { useLineageStore.getState().save() })
  expect(dbNote(replayId)).toMatchObject({ content: '恢复稿', folderId: FOLDER_B })
  expect(useLineageStore.getState().queue).toHaveLength(0) // 队列排空落库
})

it('切图扣住回执：原 owner 会话只回显一次；新活动夹字节不动；换图 W8 键盘拒', async () => {
  seedNote('fn-h', '扣回执')
  await redraw()
  const note = host.querySelector<HTMLElement>('.tl-note[data-note-id="fn-h"]')!
  await act(async () => { note.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })) })
  const ta = host.querySelector<HTMLTextAreaElement>('.tl-note-input')!
  await typeText(ta, '迟到回显正文')
  holdMain() // 扣住回执：已派发未获终态
  await act(async () => { ta.blur() })
  await vi.waitFor(() => expect(requestIds()).toHaveLength(1)) // 已派发（回执被扣）
  expect(dbNote('fn-h')).toMatchObject({ content: '扣回执' })
  await act(async () => { showOther() }) // 切图：活动夹=乙夹
  const before = storeNotes()
  releaseMain()
  await vi.waitFor(() => expect(entryData(FOLDER).floatingNotes.find((n) => n.id === 'fn-h')).toMatchObject({ content: '迟到回显正文' })) // 原 owner 会话应用
  expect(storeNotes()).toEqual(before) // 新活动夹字节不动
  expect(await runKeyboard('undo')).toBe(false) // 换图后 W8 键盘对本图顶=归属拒绝零写
  expect(dbNote('fn-h')).toMatchObject({ content: '迟到回显正文' })
  expect(snap().future).toHaveLength(0)
})

/** [B1 返工红证共用] 编辑草稿→flushing 窗卸载保留快照（真实身份捕获——同②路径）；
 *  返回捕获时的快照文本。 */
async function captureResidualDraft(noteId: string, text: string): Promise<void> {
  seedNote(noteId, '起点')
  await redraw()
  const note = host.querySelector<HTMLElement>(`.tl-note[data-note-id="${noteId}"]`)!
  await act(async () => { note.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })) })
  const ta = host.querySelector<HTMLTextAreaElement>('.tl-note-input')!
  await typeText(ta, text)
  const actualPath = '../../../src/renderer/features/lineage/lineage-note-draft'
  const actualDraft = (await vi.importActual(actualPath)) as { fireLineageNoteCommit(): void }
  await act(async () => {
    useLineageStore.setState({ flushing: true })
    actualDraft.fireLineageNoteCommit() // flushing 窗收口 no-op——卸载清理保留快照
  })
  await act(async () => { root.unmount() })
  await act(async () => { useLineageStore.setState({ flushing: false }) })
}

const b8NoteIpcCalls = (): number => (api.lineage.upsertFloatingNote as ReturnType<typeof vi.fn>).mock.calls.length

it('B1 跨图同 ID：原 owner 笔记失踪后他图同 id 不得承接残稿（保快照零写、不落 B8、不改选新图）', async () => {
  const b8Before = b8NoteIpcCalls() // 夹具 api 桩为模块级——计Delta（前例恢复重放的 B8 写不计）
  await captureResidualDraft('fn-r1', '跨图残留正文')
  // 原图目标失踪（他径已把该笔记移出原会话）＋乙图恰有同 id 笔记（DB 行随移）
  const entryA = lineageRegistry.entry(FOLDER)!
  lineageRegistry.writeEntry(entryA, { floatingNotes: entryA.data.floatingNotes.filter((n) => n.id !== 'fn-r1') })
  seedNote('fn-r1', '乙图同 id 笔记', 30, 40, FOLDER_B)
  await act(async () => { showOther() })
  lineageRegistry.writeEntry(lineageRegistry.entry(FOLDER_B)!, {
    floatingNotes: [{ id: 'fn-r1', folderId: FOLDER_B, x: 30, y: 40, content: '乙图同 id 笔记', createdAt: 't', updatedAt: 't' }]
  })
  expect(entryData(FOLDER_B).floatingNotes.some((n) => n.id === 'fn-r1')).toBe(true)
  const settled = await settleNoteDraftResidual()
  expect(settled).toBe(false) // 拒绝：不写他图
  expect(noteDraftSnapshot()).toMatchObject({ noteId: 'fn-r1', text: '跨图残留正文' }) // 快照保留（再水化可见，不静默丢）
  expect(forwardSubmits()).toHaveLength(0) // 零 W1
  expect(b8NoteIpcCalls()).toBe(b8Before) // 不落 B8（不借同 id 新图写）
  expect(undoStackDepth()).toBe(0) // 零 B8 recorder 项
  expect(entryData(FOLDER_B).floatingNotes.find((n) => n.id === 'fn-r1')).toMatchObject({ content: '乙图同 id 笔记' })
  expect(dbNote('fn-r1')).toMatchObject({ folderId: FOLDER_B, content: '乙图同 id 笔记' }) // 乙夹 DB 行字节不动
})

it('B1 换代同 ID：失活重建新代后旧代残稿不得写入新代同 id 笔记（保快照零写——跨代不共用身份）', async () => {
  const b8Before = b8NoteIpcCalls()
  await captureResidualDraft('fn-r2', '换代残留正文')
  const oldGen = entryData(FOLDER).sessionGeneration
  // [T5 助手] 失活重建=真实移除旧 entry＋同名新代且恰有同 id 笔记（原 replace 随恢复域退役）
  rebuildLineageEntry(lineageRegistry, FOLDER, {
    status: 'ready', folderId: FOLDER, nodes: [], edges: [], lineTypeNames: useLineageStore.getState().lineTypeNames,
    floatingNotes: [{ id: 'fn-r2', folderId: FOLDER, x: 30, y: 40, content: '新代同 id 笔记', createdAt: 't', updatedAt: 't' }]
  })
  expect(entryData(FOLDER).sessionGeneration).toBe(oldGen + 1)
  const settled = await settleNoteDraftResidual()
  expect(settled).toBe(false)
  expect(noteDraftSnapshot()).toMatchObject({ noteId: 'fn-r2', text: '换代残留正文' }) // 快照保留
  expect(forwardSubmits()).toHaveLength(0) // 零 W1（新代同 id 不是原 owner）
  expect(b8NoteIpcCalls()).toBe(b8Before) // 不落 B8
  expect(undoStackDepth()).toBe(0)
  expect(entryData(FOLDER).floatingNotes.find((n) => n.id === 'fn-r2')).toMatchObject({ content: '新代同 id 笔记' })
  expect(dbNote('fn-r2')).toMatchObject({ content: '起点' }) // DB 行字节不动
})

it('B2 扩面：drain ok 但前序 CONFLICT 丢弃（conflictTouched/needsReload）未和解零提交（floating-note-edit）', async () => {
  seedNote('fn-g2', '门前面目')
  await redraw()
  // 前序 B8 写（无语境笔记动作=既有暂存链）在执行体 drain 内被 CONFLICT 拒绝丢弃
  // →drain 返回 ok:true+conflictTouched:true，needsReload 置位——排空不放行
  api.lineage.upsertFloatingNote.mockRejectedValueOnce(new ApiClientError('CONFLICT', '条件写冲突', 'conditional-write-conflict'))
  useLineageStore.getState().addFloatingNote(10, 10, '冲突牺牲品') // 无语境=B8 入暂存
  expect(useLineageStore.getState().queue).toHaveLength(1)
  const note = host.querySelector<HTMLElement>('.tl-note[data-note-id="fn-g2"]')!
  await act(async () => { note.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })) })
  const ta = host.querySelector<HTMLTextAreaElement>('.tl-note-input')!
  await typeText(ta, '扩面正文')
  await act(async () => { ta.blur() })
  await save() // 串行于笔记执行体链任务之后——终态判据
  expect(forwardSubmits()).toHaveLength(0) // 未和解零提交（红：现状直接 submit floating-note-edit）
  expect(dbNote('fn-g2')).toMatchObject({ content: '门前面目' }) // 库行字节不动（undo 顶也未产生）
  expect(snap()).toMatchObject({ version: 0, past: [] }) // 零移栈
  expect(useLineageStore.getState().needsReload).toBe(true) // 待重读位未被吞
  expect(useLineageStore.getState().lastWriteError).not.toBeNull() // 明确拒绝面
  expect(dbNoteRows().some((n) => n.content === '冲突牺牲品')).toBe(false) // 牺牲品零 B8 落库（CONFLICT 拒绝未成行）
})
