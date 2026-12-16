// @vitest-environment jsdom
/**
 * [回炉 W-B2b·第 4 项 / 设计稿 §8.1 步骤 1、§12.2 quit-gate 行「内部 flush 放行」；io-phase-inventory §11.4]
 * lineage-note-draft-settle —— 未收口草稿残留出口的直接单测（契约面；各收口路径的接线面见
 * lineage-note-draft-leave-residue.test.tsx）。
 *
 * 契约：resolve=true 时正文已成编辑单元**并已落库**（不依赖调用方其后的 flush——退出握手 ④、
 * 课题切换 allIoClean、恢复落定步 anyUnsettled 读到的是结果）；写链在途时排在其后；正文已等于
 * 笔记现值时只清快照零写；落库失败时 error+写保留（返回 true 仅表示已成单元，是否落库由调用方查态）。
 * [W12-E2 02c-tail] 世界迁移：残留出口=内部 settle 写路径→'residual' 语境→课题链（02c 翻转后
 * 唯一路由，B8 笔记 IPC 零入项）——迁 w9-edge-scope-fixture 桥世界。观察点换轨（语义不变）：
 * B8 upsert IPC→桥 submit 记录＋dbNote 实读；编辑单元账面 undoStack→snap().past。C4 的
 * 「写保留在会话队列」face 随 B8 队列退役（残留拒绝零保留面）——ioDirty 合约冲突如实申报
 * （与 leave-residue B1b 同一裁决项）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import type { LineageNode } from '../../../src/shared/models/lineage'

import {
  api,
  dbNote,
  FOLDER,
  forwardSubmits,
  rejectNextSubmit,
  seedFrameNode,
  seedFramePaper,
  seedNote,
  setupEdgeScope,
  show,
  snap,
  teardownEdgeScope
} from './w9-edge-scope-fixture'

makeApiStub({ notes: { get: vi.fn(), save: vi.fn() } })

import { settleNoteDraftResidual } from '../../../src/renderer/features/lineage/lineage-note-draft-settle'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { noteDraftSnapshot, releaseFailedNoteDraft, retainFailedNoteDraft, setNoteDraftSnapshot, unregisterNoteDraftFlush } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { noteDraftIdentity } from '../../../src/renderer/features/lineage/lineage-note-draft-identity'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

const MAIN = FOLDER

function node(id: string): LineageNode {
  return { id, paperId: `paper-${id}`, title: `节点${id}`, year: 2022, x: 1, y: 1, month: 9, slot: 0, folderId: MAIN, createdAt: 't', updatedAt: 't' }
}
const noteSubmits = (): Array<[string | undefined, string | undefined, string]> =>
  forwardSubmits()
    .filter((c) => c.command === 'floating-note-edit' || c.command === 'floating-note-add')
    .map((c) => {
      const f = c.forward as { noteId: string; folderId: string; content: string }
      return [f.noteId, f.folderId, f.content]
    })
const settle = async (turns = 40): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < turns; i++) await Promise.resolve()
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  await setupEdgeScope()
  seedFramePaper('pA') // 一文献一节点守卫
  seedFrameNode('A', 'pA', '节点A', 0)
  seedNote('fn-e', '旧稿', 100, 100)
  api.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) => ({ ok: true as const, data: { ...node(String(req.id)), ...req, updatedAt: 'server' } }))
  unregisterNoteDraftFlush()
  setNoteDraftSnapshot(null)
  show()
  useLineageViewStore.setState({ mode: 'edit', tool: 'select' })
})

afterEach(() => {
  setNoteDraftSnapshot(null)
  teardownEdgeScope()
})

describe('settleNoteDraftResidual 契约', () => {
  it('C1 resolve=true 时写已提交并落库：无保留队列、相位 clean、笔记现值=正文（不依赖调用方其后的 flush）', async () => {
    setNoteDraftSnapshot({ noteId: 'fn-e', text: '残留正文' })
    await expect(settleNoteDraftResidual()).resolves.toBe(true)
    expect(noteSubmits()).toEqual([['fn-e', MAIN, '残留正文']])
    expect(dbNote('fn-e')).toMatchObject({ content: '残留正文' }) // 真实落库
    expect(noteDraftSnapshot()).toBeNull()
    expect(lineageRegistry.entry(MAIN)!.data.queue).toEqual([])
    await settle() // 航段结算→IO 收口的微任务级联（落库已发生，相位随后归位）
    expect(lineageRegistry.entry(MAIN)!.data.saveStatus).toBe('clean')
    expect(lineageRegistry.entry(MAIN)!.data.floatingNotes[0]!.content).toBe('残留正文')
    expect(snap().past).toHaveLength(1) // 与编辑器提交同域：一课题链单元
    await settle()
    expect(noteSubmits()).toHaveLength(1) // 不重复发写
  })

  it('C2 正文已等于笔记现值：只清快照，零写', async () => {
    seedNote('fn-e', '已是正文', 100, 100)
    await act(async () => { show() })
    setNoteDraftSnapshot({ noteId: 'fn-e', text: '已是正文' })
    await expect(settleNoteDraftResidual()).resolves.toBe(true)
    expect(noteDraftSnapshot()).toBeNull()
    expect(noteSubmits()).toEqual([])
  })

  it('C3 写链在途：settle 排在在途写之后，resolve 时两者都已落库', async () => {
    let release: ((v: { ok: true; data: LineageNode }) => void) | null = null
    api.lineage.patchNode.mockImplementationOnce(() => new Promise((r) => { release = r }))
    useLineageStore.getState().moveNode('A', 3, 4)
    void useLineageStore.getState().save() // 在途写（挂起）
    setNoteDraftSnapshot({ noteId: 'fn-e', text: '残留正文' })
    let resolved = false
    const exiting = settleNoteDraftResidual().then((v) => {
      resolved = true
      return v
    })
    await settle()
    expect(resolved, '在途写未落定：出口不 resolve').toBe(false)
    expect(forwardSubmits()).toEqual([])
    expect(noteDraftSnapshot()).toBeNull() // 快照已交接（不再对再水化可见）
    release!({ ok: true, data: { ...node('A'), x: 3, y: 4, updatedAt: 'server' } })
    await expect(exiting).resolves.toBe(true)
    await settle()
    // 顺序面：patchNode（在途写）已派发在先、残留提交在后（桥记录只有残留一笔）
    expect(api.lineage.patchNode).toHaveBeenCalledTimes(1)
    expect(noteSubmits()).toEqual([['fn-e', MAIN, '残留正文']])
    expect(dbNote('fn-e')).toMatchObject({ content: '残留正文' })
    expect(lineageRegistry.entry(MAIN)!.data.saveStatus).toBe('clean')
  })

  // [E2 回炉 r1-F2 裁决落地] 旧合约「落库失败→error+写保留在会话队列」在课题链拒绝
  // 语义下失守（拒绝零队列保留面，ioUnsettled=Q∨F 直判）——审核 r1 定谳为丢稿阻断：
  // settle 须等待本次意图真实终态，终局拒绝/结果未知时回驻快照并返回 false（quit
  // 查态经 noteDraftPending=true 降级确认，不谎报 clean）；error 相位如实+乐观行
  // 保留+真库零写不变。
  it('C4 落库失败（终局拒绝）：error 相位如实+乐观保留+真库零写，快照回驻返回 false', async () => {
    rejectNextSubmit('写失败')
    setNoteDraftSnapshot({ noteId: 'fn-e', text: '残留正文' })
    await expect(settleNoteDraftResidual()).resolves.toBe(false) // 本次意图未落库
    await settle()
    expect(noteDraftSnapshot(), '原快照回驻（正文待重试）').toEqual({ noteId: 'fn-e', text: '残留正文' })
    expect(noteDraftIdentity()).toMatchObject({ source: 'user', workspaceId: 'default', folderId: MAIN, noteId: 'fn-e' })
    expect(lineageRegistry.entry(MAIN)!.data.saveStatus).toBe('error')
    expect(dbNote('fn-e')).toMatchObject({ content: '旧稿' }) // 真库零写（不谎报已落）
    expect(lineageRegistry.entry(MAIN)!.data.floatingNotes[0]!.content).toBe('残留正文') // 乐观行保留
    expect(noteSubmits()).toHaveLength(1) // 失败提交恰一（不静默重试）
    await expect(settleNoteDraftResidual(), '失败稿再次 settle 不得按乐观等值假成功').resolves.toBe(false)
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '残留正文' })
    expect(noteSubmits()).toHaveLength(1) // 再次出口零写，仍须显式重试
    expect(dbNote('fn-e')).toMatchObject({ content: '旧稿' })
    const failed = { noteId: 'fn-e', text: '残留正文' }
    const captured = noteDraftIdentity()!
    setNoteDraftSnapshot({ noteId: 'fn-e', text: '较新 idle 稿' })
    retainFailedNoteDraft(failed, captured) // 迟到失败不得覆盖自身 idle 的较新 D
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '较新 idle 稿' })
    await expect(settleNoteDraftResidual(), '同目标较新稿也不得绕过失败门').resolves.toBe(false)
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '较新 idle 稿' })
    releaseFailedNoteDraft(failed, { ...captured, revision: captured.revision + 1 }, false)
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '较新 idle 稿' })
    releaseFailedNoteDraft(failed, captured, false) // 旧稿成功只释放旧关联，不清较新正文
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '较新 idle 稿' })
    setNoteDraftSnapshot(null)
    retainFailedNoteDraft(failed, captured)
    useLineageStore.setState({ floatingNotes: [] })
    await expect(settleNoteDraftResidual(), '死 id 不得吞掉仍持有的失败稿').resolves.toBe(false)
    expect(noteDraftSnapshot()).toEqual(failed)
    releaseFailedNoteDraft(failed, captured, true) // 确认本人稿放弃才清
    expect(noteDraftSnapshot()).toBeNull()
  })
})
