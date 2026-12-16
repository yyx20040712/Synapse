// @vitest-environment jsdom
/**
 * [W12-E2 01 批中性拆件] reader-notes-history 的 [B4-A 回炉 R5] 六格与
 * persistRaw 快照格——原 reader-notes-history.test.ts describe 尾段整体迁驻。
 * 共享夹具见 reader-notes-history-world.ts（须先于被测模块 import 世界件）。
 * [W12-E2 02b 迁移] 正向写唯一路由=topic：写序观察=混合单数组（正向=桥 submit
 * 包装 push contentMd、反向=notesSave 桩 push contentMd）；「DB」=世界桥库真实行
 * （worldRepos.notes.findByPaper——正向/反向同库）；notesSave 桩只承载局部逆写
 * （undo/redo strict notes.save），其落库经真实 worldNotes service（expected 全行
 * 指纹裁决，桩不伪造成功）。「预写先行、重排、旧回执不盖新值」等合同锚不变。
 */
import { act } from 'react'
import {
  body,
  idle,
  mountLoaded,
  notesSave,
  press,
  redo,
  setupWorld,
  settle,
  teardownWorld,
  toastSpy,
  typeInto,
  undo,
  worldNotes,
  worldRepos
} from './reader-notes-history-world'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { enqueueTabTask } from '../../../src/renderer/shared/tab-write-lane'
import { tabFlushError } from '../../../src/renderer/features/reader/state/reader-close-tab'

beforeEach(() => {
  setupWorld()
})

afterEach(() => {
  teardownWorld()
})

/** [02b] 正向写（paper-note-save）观察包装：contentMd push 入混合写序数组 */
function collectForward(order: string[]): void {
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    const unit = (req.request as { unit?: { command?: string; forward?: { contentMd?: string } } }).unit
    if (unit?.command === 'paper-note-save') order.push(unit.forward?.contentMd ?? '')
    return real(req)
  }
}

/** 反向写桩（委托真实 worldNotes service——expected 全行指纹裁决；db=真实库现行）。
 *  [02b 修正] order.push=派发即记（ spy calls 同语义——挂起/失败笔也计数；
 *  迁移中态曾误记为完成时点，格1/2 的写序断言因此缺笔）；hold 门=resolve 后
 *  续行走真实写（回执=真实落库行）、reject 即写失败不落库。 */
function stubReverse(
  order: string[],
  options: {
    hold?: (arg: { contentMd: string }) => Promise<unknown> | undefined
    fail?: (arg: { contentMd: string }) => boolean
  } = {}
): { dbValue(): string | undefined } {
  notesSave.mockImplementation(async (arg: { contentMd: string; expected?: unknown }) => {
    order.push(arg.contentMd)
    await options.hold?.(arg)
    if (options.fail?.(arg) === true) {
      return { ok: false as const, error: { code: 'E', message: '写盘失败' } }
    }
    const data = await worldNotes.save(arg as Parameters<typeof worldNotes.save>[0])
    return { ok: true as const, data }
  })
  return { dbValue: () => worldRepos.notes.findByPaper('p-1')?.contentMd }
}

describe('[B4-A 回炉 R5] reader-notes-history 窗内交错与回执时序（01 拆件迁驻）', () => {

  it('[B4-A 回炉 R5] history 在途窗内的新输入不被反向值覆盖：写序=在途值→反向值→新值，离场后 DB 终值=新值', async () => {
    const order: string[] = []
    collectForward(order)
    let releaseReverse!: (v: unknown) => void
    const reverse = new Promise((r) => {
      releaseReverse = r
    })
    const w = stubReverse(order, {
      hold: (arg) => (arg.contentMd === '' ? reverse : undefined)
    })
    await mountLoaded()
    typeInto('a')
    await idle()
    expect(w.dbValue()).toBe('a')

    // 旧 lane 任务阻塞写链（history 命令起步时已在链）
    let releaseBlocker!: () => void
    void enqueueTabTask('p-1', () => new Promise<void>((r) => { releaseBlocker = r }))
    press({ key: 'z', ctrlKey: true })
    await act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve()
    })
    // 在途窗：输入 y 并 blur（新值的普通写入链）
    typeInto('y')
    await act(async () => {
      body().focus()
      body().blur()
      await Promise.resolve()
    })
    releaseBlocker()
    await settle()
    // 反向写已派发未回执：显示值仍是新输入，不被反向值覆盖
    expect(order).toEqual(['a', ''])
    expect(body().value).toBe('y')

    // 切目标：active tab 换篇（总评面板卸载 → closeout+dispose），回执未到
    act(() => {
      useReaderStore.setState({ activeId: 'p-2' })
    })
    releaseReverse(undefined)
    await settle()
    await idle()
    await settle()
    expect(order).toEqual(['a', '', 'y'])
    expect(w.dbValue()).toBe('y')
    expect(useNotesStore.getState().noteByPaper['p-1']?.contentMd).toBe('y')
    expect(useNotesStore.getState().noteByPaper['p-1']?.pending).toBe(false)
  })

  it('[B4-A 回炉 R5] 反向写失败（无待写草稿）：反向值不本地应用、不置不可重试的错误态、toast 可见', async () => {
    const order: string[] = []
    collectForward(order)
    let failedOnce = false
    const w = stubReverse(order, {
      fail: () => {
        // 首笔反向写失败（正向已落库后）；重试放行
        if (!failedOnce && order.length >= 1) {
          failedOnce = true
          return true
        }
        return false
      }
    })
    await mountLoaded()
    typeInto('总评')
    await idle()
    expect(w.dbValue()).toBe('总评')
    await undo()
    // 失败两栈不动：值不变、仍可 undo、redo 不出现
    expect(body().value).toBe('总评')
    expect(useNotesStore.getState().noteByPaper['p-1']?.contentMd).toBe('总评')
    // 无待写草稿：不置 saveFailed——查态单源判无 IO 错误（定稿/关闭的重试有物可写才成立）
    expect(useNotesStore.getState().noteByPaper['p-1']?.saveFailed).toBe(false)
    expect(tabFlushError('p-1')).toBeNull()
    expect(toastSpy).toHaveBeenCalledWith('笔记保存失败，撤销/重做未生效', 'error')
    await redo()
    expect(body().value).toBe('总评')
    // 恢复后重试：同一步 undo 成功
    await undo()
    expect(body().value).toBe('')
    // 局部逆写两笔（首笔失败+重试成功）；正向写经 topic（order 首笔=桥）
    expect(order).toEqual(['总评', '', ''])
    expect(w.dbValue()).toBe('')
    expect(useNotesStore.getState().noteByPaper['p-1']?.pending).toBe(false)
  })

  it('[B4-A 回炉 R5] 窗内新输入未 blur：反向写后 store 保未保存标记，新值由控制器空闲计时落库', async () => {
    const order: string[] = []
    collectForward(order)
    const w = stubReverse(order)
    await mountLoaded()
    typeInto('a')
    await idle()
    expect(w.dbValue()).toBe('a')
    let releaseBlocker!: () => void
    void enqueueTabTask('p-1', () => new Promise<void>((r) => { releaseBlocker = r }))
    press({ key: 'z', ctrlKey: true })
    await act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve()
    })
    typeInto('y') // 未 blur：新值只由空闲计时落库
    releaseBlocker()
    await settle()
    // 反向写已落库；新值未写——store 仍标未保存（承接后续落库）
    expect(order).toEqual(['a', ''])
    expect(w.dbValue()).toBe('')
    expect(body().value).toBe('y')
    expect(useNotesStore.getState().noteByPaper['p-1']?.pending).toBe(true)
    await idle()
    expect(order).toEqual(['a', '', 'y'])
    expect(w.dbValue()).toBe('y')
    expect(useNotesStore.getState().noteByPaper['p-1']?.pending).toBe(false)
  })

  it('[B4-A 回炉 R5] 回执晚于切 tab 离场（无新输入）：离场后仍采纳已落库反向值——返回该篇不回写旧草稿', async () => {
    const order: string[] = []
    collectForward(order)
    const w = stubReverse(order)
    await mountLoaded()
    typeInto('a')
    await idle()
    expect(w.dbValue()).toBe('a')
    let releaseBlocker!: () => void
    void enqueueTabTask('p-1', () => new Promise<void>((r) => { releaseBlocker = r }))
    press({ key: 'z', ctrlKey: true })
    await act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve()
    })
    // 回执未到即切目标离场
    act(() => {
      useReaderStore.setState({ activeId: 'p-2' })
    })
    releaseBlocker()
    await settle()
    await idle()
    await settle()
    expect(w.dbValue()).toBe('')
    expect(useNotesStore.getState().noteByPaper['p-1']).toMatchObject({ contentMd: '', pending: false })
    // 返回该篇：load 不走合并补存（旧草稿未被标未保存）——不回写覆盖反向值
    act(() => {
      useReaderStore.setState({ activeId: 'p-1' })
    })
    await settle()
    await idle()
    await settle()
    expect(body().value).toBe('')
    expect(order).toEqual(['a', ''])
    expect(w.dbValue()).toBe('')
  })

  it('[B4-A 回炉 R5] 反向写在途窗内新输入且反向写失败：新输入保未保存标记+错误态（重试有物可写），落库后清除', async () => {
    const order: string[] = []
    collectForward(order)
    let rejectReverse!: (e: unknown) => void
    const w = stubReverse(order, {
      hold: (arg) => {
        // 反向写（库值仍为 a 时的空串写）挂起后失败；其余即落
        if (arg.contentMd === '' && w.dbValue() === 'a') {
          return new Promise((_resolve, reject) => {
            rejectReverse = reject
          })
        }
        return undefined
      }
    })
    await mountLoaded()
    typeInto('a')
    await idle()
    expect(w.dbValue()).toBe('a')
    press({ key: 'z', ctrlKey: true })
    await settle() // 反向写在途
    typeInto('y') // 在途窗内新输入（未 blur）
    rejectReverse(new Error('写盘失败'))
    await settle()
    expect(body().value).toBe('y')
    expect(useNotesStore.getState().noteByPaper['p-1']).toMatchObject({
      contentMd: 'y',
      pending: true,
      saveFailed: true
    })
    expect(tabFlushError('p-1')).toBe('笔记保存失败')
    // 新输入由控制器空闲计时落库；成功写清除错误态
    await idle()
    expect(w.dbValue()).toBe('y')
    expect(useNotesStore.getState().noteByPaper['p-1']).toMatchObject({ pending: false, saveFailed: false })
  })

  it('persistRaw 只写命令起步快照；等待期新输入保 pending 不参与本次回执比较', async () => {
    // [02b] 预写起步快照走 topic 正向（挂起在桥）；undo 反向=strict notes.save——
    // 混合收集器保持原时序单数组断言（contentMd 与 expected 基线逐笔对照）
    const payloads: Array<{ contentMd?: string; expectedContent?: string | null }> = []
    let releasePrewrite!: (value: unknown) => void
    const prewrite = new Promise((resolve) => { releasePrewrite = resolve })
    const bridge = window.apiHistoryIsolation!
    const real = bridge.submit.bind(bridge)
    bridge.submit = async (req) => {
      const unit = (req.request as { unit?: { command?: string; forward?: { contentMd?: string; expectedRow?: { contentMd?: string } | null } } }).unit
      if (unit?.command === 'paper-note-save') {
        payloads.push({
          contentMd: unit.forward?.contentMd,
          expectedContent: unit.forward?.expectedRow?.contentMd ?? null
        })
        if (unit.forward?.contentMd === 'B') await prewrite
      }
      return real(req)
    }
    // [02b] 反向写回执=真实库行（桩不伪造成功——伪造 id/时戳会使后继 C 写的
    // expected 指纹对假行 conditional-write-conflict）
    notesSave.mockImplementation(async (request: { contentMd: string; expected?: { row?: { contentMd?: string } | null } }) => {
      payloads.push({
        contentMd: request.contentMd,
        expectedContent: request.expected?.row?.contentMd ?? null
      })
      const data = await worldNotes.save(request as Parameters<typeof worldNotes.save>[0])
      return { ok: true as const, data }
    })
    await mountLoaded()
    typeInto('A')
    await idle()
    typeInto('B')
    press({ key: 'z', ctrlKey: true })
    await act(async () => {
      for (let index = 0; index < 8; index++) await Promise.resolve()
    })
    typeInto('C')
    releasePrewrite(undefined)
    await settle()
    expect(body().value).toBe('C')
    expect(useNotesStore.getState().noteByPaper['p-1']).toMatchObject({ contentMd: 'C', pending: true })
    await idle()
    // 写序=A（正向）→B（起步快照预写，扣住）→A（undo 反向）→C（窗内新值空闲落库）
    expect(payloads.map((request) => request.contentMd)).toEqual(['A', 'B', 'A', 'C'])
    if (true) {
      // 预期行基线逐笔：A 缺行 null；B 预写起步凭据=A；undo 反向凭据=B；C 窗内新值基线=A
      expect(payloads.map((request) => request.expectedContent)).toEqual([
        null,
        'A',
        'B',
        'A'
      ])
    }
    expect(payloads.at(-1)?.contentMd).toBe('C')
    expect(useNotesStore.getState().noteByPaper['p-1']).toMatchObject({ contentMd: 'C', pending: false })
  })
})
