// @vitest-environment jsdom
/**
 * [B4-A R1 §3/§4.2] 总评（paper-note）文本受控历史 —— ReaderNotesPanel 组件测试
 * （always-active；§12.2 notes.store 行「总评文本历史、保存后 undo、idle
 * 不清 redo」与 ReaderNotesPanel 行「接共享文本控制器」的组件级合约）。
 *
 * 总评只有文本值层（不伪造 annotation 操作项）；与批注 comment 共用同一文本
 * 控制器（单元边界/1.5s/深度 10 同一套），草稿镜像写回 notes.store，落库经
 * notes.store.persistNow（写体入 per-tab lane）。锁：
 * - 输入→空闲提交→undo→redo（textarea 真实值；反向写经 notes.save）；
 * - 显式保存（ctrl+s）后：redo 清、undo 仍有效；
 * - idle-flush/落库回显不清 redo；
 * - 空格边界与批注面同语义；
 * - flush-then-undo：反向写排在在途写之后（per-tab lane——调用序=在途值→反向值）；
 * - 离场（切 tab）先关闭单元并 fire flush（不等空闲计时）；
 * - 控制器值即 notes.store 草稿镜像（pending 镜像随之置位）。
 * [W12-E2 01 批中性拆件] 共享夹具迁驻 reader-notes-history-world；[B4-A 回炉
 * R5] 六格与 persistRaw 快照格迁 reader-notes-history-r5-flight.test.ts（断言
 * 逐字未改）。原件行锁（scripts/test-len-locks.json）为 02 批改写腾余量。
 * [W12-E2 02b 迁移] 正向写唯一路由=topic：正向写观察=桥 submit 载荷（paper-note-save
 * 扁平 contentMd＋expectedRow），notesSave 桩只承载局部逆写（undo/redo strict
 * notes.save）；「真实 main 守卫」格改世界桥库直连（正向/反向同库）。
 */
import { act } from 'react'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import {
  body,
  idle,
  mount,
  mountLoaded,
  notesGet,
  notesSave,
  press,
  redo,
  setupWorld,
  settle,
  teardownWorld,
  typeInto,
  undo,
  worldNotes,
  worldRepos,
  WORLD_WS
} from './reader-notes-history-world'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { ReaderNotesPanel } from '../../../src/renderer/features/reader/panels/ReaderNotesPanel'

beforeEach(() => {
  setupWorld()
})

afterEach(() => {
  teardownWorld()
})

/** [02b] 正向写（paper-note-save）载荷观察：桥 submit 包装收集 contentMd */
function collectForwardSubmits(): Array<{ paperId?: string; contentMd?: string; expectedRowContent?: string | null }> {
  const collected: Array<{ paperId?: string; contentMd?: string; expectedRowContent?: string | null }> = []
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    const unit = (req.request as { unit?: { command?: string; forward?: { paperId?: string; contentMd?: string; expectedRow?: { contentMd?: string } | null } } }).unit
    if (unit?.command === 'paper-note-save') {
      collected.push({
        paperId: unit.forward?.paperId,
        contentMd: unit.forward?.contentMd,
        expectedRowContent: unit.forward?.expectedRow?.contentMd ?? null
      })
    }
    return real(req)
  }
  return collected
}

/** F-WINNOTE-01：撤销后的下一笔正向写会核对真实库行，逆写不能只返回模拟成功。 */
function useWorldNoteWrites(): void {
  const service = worldNotes
  notesSave.mockImplementation(async (request: Parameters<typeof service.save>[0]) => {
    try {
      return { ok: true as const, data: await service.save(request) }
    } catch (error) {
      const failure = error as { code?: string; reason?: string; message?: string }
      return {
        ok: false as const,
        error: { code: failure.code ?? 'DB_ERROR', reason: failure.reason, message: failure.message ?? '写失败' }
      }
    }
  })
}

describe('B4-A R1 总评文本历史 —— ReaderNotesPanel（共享文本控制器）', () => {
  it('输入→空闲提交→undo→redo：textarea 真实值回退/复原，正向写经 topic、反向写经 notes.save', async () => {
    const submits = collectForwardSubmits()
    await mountLoaded()
    typeInto('总评')
    await idle()
    expect(submits).toEqual([{ paperId: 'p-1', contentMd: '总评', expectedRowContent: null }])
    expect(notesSave).not.toHaveBeenCalled() // 正向写零旧口
    await undo()
    expect(body().value).toBe('')
    await redo()
    expect(body().value).toBe('总评')
    // 反向写与重做各落库一发（strict notes.save 承载局部逆写；正向零新增）
    expect(notesSave.mock.calls.map((c) => c[0]?.contentMd)).toEqual(['', '总评'])
    expect(submits).toEqual([{ paperId: 'p-1', contentMd: '总评', expectedRowContent: null }])
  })

  it('真实 main 守卫：初始缺行输入→undo 留空 Note 行→redo 成功', async () => {
    // [02b] 世界桥库直连：正向写（topic）与反向写（strict notes.save 直连真实 service）落同一 worldDb
    const repos = worldRepos
    const service = worldNotes
    notesGet.mockImplementation(async (request: { paperId: string }) => ({ ok: true as const, data: await service.get(request) }))
    useWorldNoteWrites()
    const submits = collectForwardSubmits()

    await mountLoaded()
    typeInto('原始正文')
    await idle()
    const original = repos.notes.findByPaper('p-1')!
    expect(original.contentMd).toBe('原始正文')
    if (true) {
      // 正向写载荷：缺行基线 expectedRow=null
      expect(submits[0]).toMatchObject({ contentMd: '原始正文', expectedRowContent: null })
    }

    await undo()
    const undone = repos.notes.findByPaper('p-1')!
    expect(body().value).toBe('')
    expect(undone.id).toBe(original.id)
    expect(undone.contentMd).toBe('')
    if (true) {
      // 反向写 strict expected：整行核账（original）
      expect(notesSave.mock.calls[0]?.[0]).toMatchObject({
        contentMd: '',
        expected: { workspaceId: WORLD_WS, paperId: 'p-1', row: original }
      })
    }

    await redo()
    const redone = repos.notes.findByPaper('p-1')!
    expect(body().value).toBe('原始正文')
    expect(redone.id).toBe(original.id)
    expect(redone.contentMd).toBe('原始正文')
    if (true) {
      expect(notesSave.mock.calls[1]?.[0]).toMatchObject({
        contentMd: '原始正文',
        expected: { workspaceId: WORLD_WS, paperId: 'p-1', row: undone }
      })
    }
  })

  it('显式保存（ctrl+s）后：redo 清、undo 仍有效（保存后可撤销已落库修改）', async () => {
    useWorldNoteWrites()
    await mountLoaded()
    typeInto('甲')
    await idle()
    const first = worldRepos.notes.findByPaper('p-1')!
    expect(first.contentMd).toBe('甲')
    await undo()
    expect(body().value).toBe('')
    expect(worldRepos.notes.findByPaper('p-1')).toMatchObject({ id: first.id, contentMd: '' })
    const saved = press({ key: 's', ctrlKey: true })
    expect(saved.defaultPrevented).toBe(true)
    await settle()
    // 定稿清 redo：重做不再可用（值不动）
    await redo()
    expect(body().value).toBe('')
    // 定稿后的新输入：undo 仍有效
    typeInto('乙')
    await idle()
    expect(worldRepos.notes.findByPaper('p-1')).toMatchObject({ id: first.id, contentMd: '乙' })
    await undo()
    expect(body().value).toBe('')
    expect(worldRepos.notes.findByPaper('p-1')).toMatchObject({ id: first.id, contentMd: '' })
  })

  it('idle-flush/落库回显不清 redo：undo 后多轮空闲仍可重做', async () => {
    await mountLoaded()
    typeInto('a')
    await idle()
    await undo()
    expect(body().value).toBe('')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3 * IDLE_FLUSH_MS)
    })
    await redo()
    expect(body().value).toBe('a')
  })

  it('空格边界与批注面同语义：空格并入当前单元后关闭——undo 逐步经「a 」回「」', async () => {
    await mountLoaded()
    typeInto('a')
    typeInto('a ')
    typeInto('a b')
    await idle()
    await undo()
    expect(body().value).toBe('a ')
    await undo()
    expect(body().value).toBe('')
  })

  it('控制器值即 notes.store 草稿镜像：输入即写回（pending 置位），落库后清', async () => {
    await mountLoaded()
    typeInto('镜像')
    expect(useNotesStore.getState().noteByPaper['p-1']?.contentMd).toBe('镜像')
    expect(useNotesStore.getState().noteByPaper['p-1']?.pending).toBe(true)
    await idle()
    expect(useNotesStore.getState().noteByPaper['p-1']?.pending).toBe(false)
  })

  it('flush-then-undo：反向写排在在途写之后（per-tab lane）——调用序=在途值→反向值', async () => {
    // [02b] 预置真实权威行（expected 核账对真实库——api.notes.get 返回同一行）
    const seeded = worldRepos.notes.upsert({ paperId: 'p-1', contentMd: '原文' })
    notesGet.mockResolvedValue({ ok: true, data: { ...seeded } })
    mount(<ReaderNotesPanel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(body().value).toBe('原文')
    // [02b] 在途正向写=topic：挂起第一笔 paper-note-save（回执未到窗）
    let release!: (value: void | PromiseLike<void>) => void
    const submits: string[] = []
    const bridge = window.apiHistoryIsolation!
    const real = bridge.submit.bind(bridge)
    bridge.submit = async (req) => {
      const unit = (req.request as { unit?: { command?: string; forward?: { contentMd?: string } } }).unit
      if (unit?.command === 'paper-note-save') {
        submits.push(unit.forward?.contentMd ?? '')
        if (submits.length === 1) {
          await new Promise<void>((r) => { release = r })
        }
      }
      return real(req)
    }
    typeInto('改后')
    await idle()
    expect(submits).toEqual(['改后'])
    await undo()
    // 在途写未落定：零反向写、值不动
    expect(notesSave).not.toHaveBeenCalled()
    expect(body().value).toBe('改后')
    await act(async () => {
      release(undefined)
      await settle()
    })
    // 写序=在途值（topic 正向落库）→反向值（strict notes.save）
    expect(submits).toEqual(['改后'])
    await vi.waitFor(() => expect(notesSave.mock.calls.map((c) => c[0]?.contentMd)).toEqual(['原文']))
    expect(body().value).toBe('原文')
  })

  it('离场（切 tab）先关闭单元并 fire flush：窗内值不等空闲计时即落库', async () => {
    const submits = collectForwardSubmits()
    await mountLoaded()
    notesGet.mockResolvedValue({ ok: true, data: null })
    typeInto('离开前')
    expect(submits).toEqual([])
    act(() => {
      useReaderStore.setState({ activeId: 'p-2' })
    })
    // [02b] topic 正向链（start→submit→回执→回显）跨多个微任务批次
    await vi.waitFor(() => expect(submits).toEqual([{ paperId: 'p-1', contentMd: '离开前', expectedRowContent: null }]))
  })

  it('IME 组词整段一步（总评同控制器）：组词期片段不成步，end 后一步回退整段', async () => {
    await mountLoaded()
    act(() => {
      body().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    })
    typeInto('我是')
    typeInto('我是奶龙')
    // 组词期一步 undo 不打断（片段不成步——值不动）
    await undo()
    expect(body().value).toBe('我是奶龙')
    act(() => {
      body().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    })
    await undo()
    expect(body().value).toBe('')
  })
})
