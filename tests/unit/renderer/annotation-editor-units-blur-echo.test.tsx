// @vitest-environment jsdom
/**
 * [W12-E2 01 批中性拆件] AnnotationEditor blur/flush-then-undo/非输入回显块——
 * 原 annotation-editor-units.test.ts describe 整体迁驻（断言逐字未改）。共享
 * 夹具见 annotation-editor-units-world.ts；拆件目的：原件为存量行锁件
 * （scripts/test-len-locks.json），为 02 批改写腾行数余量。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeAnnotation } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import type { TextHistoryCommandContext } from '../../../src/renderer/shared/history/text-history-command-context'
import type { TextTargetKey } from '../../../src/renderer/features/reader/state/reader-text-history'
import {
  clickRedo,
  clickUndo,
  deferred,
  idle,
  recordOrdinaryEcho,
  redoBtn,
  renderEditor,
  settle,
  setupWorld,
  teardownWorld,
  TARGET,
  textarea,
  typeInto,
  undoBtn
} from './annotation-editor-units-world'

beforeEach(() => {
  setupWorld()
})

afterEach(() => {
  teardownWorld()
})

describe('B4-A R1 §3 文本单元语义 —— blur / flush-then-undo / 非输入回显', () => {
  it('blur：同步关闭当前单元后立即落库（不等 1.5s）；重复 blur 不双提交', async () => {
    const { onAutosave, onHistoryWrite, reader } = renderEditor()
    const ta = textarea()
    typeInto(ta, 'x')
    expect(onAutosave).not.toHaveBeenCalled()
    act(() => {
      ta.blur()
    })
    await settle()
    // 零计时推进即派发（关闭单元→立即 flush）
    expect(onAutosave).toHaveBeenCalledTimes(1)
    if (reader) {
      expect(onAutosave.mock.calls[0]?.[2]).toMatchObject({ historyScope: expect.any(Object), unitIds: [{ unitId: expect.any(String), afterText: 'x' }] })
    } else {
      expect(onAutosave).toHaveBeenCalledWith('x')
    }
    // 单元已提交：一步 undo 可回初值
    await clickUndo()
    expect(ta.value).toBe('')
    expect(onHistoryWrite).toHaveBeenCalledTimes(1)
    // 再次 blur：无新单元、值已落库——零写零提交
    act(() => {
      ta.blur()
    })
    await settle()
    await idle()
    expect(onAutosave).toHaveBeenCalledTimes(1)
  })

  it('flush-then-undo：在途写未落定前零反向写；落定后调用序=在途值→反向值', async () => {
    const d1 = deferred<boolean>()
    const onAutosave = vi.fn(async (comment: string, key: TextTargetKey, context?: TextHistoryCommandContext) => {
      const ok = await d1.promise
      if (ok) recordOrdinaryEcho(comment, key, context)
      return ok
    })
    const { onHistoryWrite, reader } = renderEditor({ annotation: makeAnnotation('orig'), onAutosave })
    const ta = textarea()
    typeInto(ta, 'x')
    await idle()
    expect(onAutosave).toHaveBeenCalledTimes(1)
    act(() => {
      undoBtn().click()
    })
    await settle()
    // drain 未完成：值不动、反向写零发
    expect(ta.value).toBe('x')
    expect(onHistoryWrite).not.toHaveBeenCalled()
    await act(async () => {
      d1.resolve(true)
      await settle()
    })
    expect(ta.value).toBe('orig')
    expect(onAutosave).toHaveBeenCalledTimes(1)
    if (reader) {
      expect(onHistoryWrite.mock.calls[0]?.[2]).toMatchObject({ historyScope: expect.any(Object) })
    } else {
      expect(onHistoryWrite).toHaveBeenCalledWith('orig', TARGET, undefined)
    }
  })

  it('反向写在途窗内新输入：显示值保留，打开单元基线改指反向值（§2.5 #16b）', async () => {
    const d = deferred<boolean>()
    const onHistoryWrite = vi.fn((_comment: string) => d.promise)
    renderEditor({ annotation: makeAnnotation('orig'), onHistoryWriteRaw: onHistoryWrite })
    const ta = textarea()
    typeInto(ta, 'x')
    await idle()
    act(() => {
      undoBtn().click()
    })
    await settle()
    // 反向写挂起窗内用户继续输入
    typeInto(ta, 'y')
    await act(async () => {
      d.resolve(true)
      await settle()
    })
    // 显示值不被回执覆盖；新值未落库（dirty）
    expect(ta.value).toBe('y')
    // 新单元基线=反向值 orig：本单元一步 undo 回 orig（不是已被撤销的 x）
    act(() => {
      ta.blur()
    })
    await settle()
    await clickUndo()
    expect(ta.value).toBe('orig')
  })

  it('文本反向写失败：两栈不动（undo 仍可点、redo 不出现）、值不变；恢复后重试成功', async () => {
    let fail = false
    const onHistoryWrite = vi.fn(() => Promise.resolve(!fail))
    const { reader } = renderEditor({ onHistoryWriteRaw: onHistoryWrite })
    const ta = textarea()
    for (const v of ['a', 'ab']) {
      typeInto(ta, v)
      await idle()
    }
    await clickUndo()
    expect(ta.value).toBe('a')
    fail = true // 下一发反向写失败
    await clickUndo()
    // 失败：值不动；past 顶仍在（undo 可点）；future 不新增（redo 仍只指向 'ab'）
    if (reader) {
      expect((onHistoryWrite.mock.calls.at(-1) as unknown[] | undefined)?.[2]).toMatchObject({ historyScope: expect.any(Object) })
    } else {
      expect(onHistoryWrite).toHaveBeenLastCalledWith('', TARGET, undefined)
    }
    expect(ta.value).toBe('a')
    expect(undoBtn().disabled).toBe(false)
    expect(redoBtn().disabled).toBe(false)
    fail = false
    await clickUndo()
    expect(ta.value).toBe('')
    expect(undoBtn().disabled).toBe(true)
    // 失败轮未在 future 留下重复项：重做两步回到 'ab' 后 redo 耗尽
    await clickRedo()
    expect(ta.value).toBe('a')
    await clickRedo()
    expect(ta.value).toBe('ab')
    expect(redoBtn().disabled).toBe(true)
  })

  it('非输入回显/idle-flush 不开新历史单元、不清 redo', async () => {
    const { onAutosave } = renderEditor()
    const ta = textarea()
    typeInto(ta, 'a')
    await idle()
    await clickUndo()
    expect(ta.value).toBe('')
    expect(redoBtn().disabled).toBe(false)
    // 多轮空闲（idle-flush 信号）与落库回显：redo 仍在场
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3 * IDLE_FLUSH_MS)
    })
    expect(onAutosave).toHaveBeenCalledTimes(1)
    expect(redoBtn().disabled).toBe(false)
    await clickRedo()
    expect(ta.value).toBe('a')
  })

  it('canRedo 投影：存在未提交新输入时 false；future 的真正销毁时点=该单元提交', async () => {
    renderEditor()
    const ta = textarea()
    typeInto(ta, 'a')
    await idle()
    await clickUndo()
    expect(redoBtn().disabled).toBe(false)
    // 新输入打开单元：redo 投影立即 false
    typeInto(ta, 'b')
    expect(redoBtn().disabled).toBe(true)
    // 提交前 undo：先关闭当前单元（提交——旧分支 future 'a' 销毁）再撤该单元，
    // 一步回单元 before；此刻可重做的是新单元（'b'），不是已被新输入取代的 'a'
    await clickUndo()
    expect(ta.value).toBe('')
    expect(redoBtn().disabled).toBe(false)
    await clickRedo()
    expect(ta.value).toBe('b')
  })

  it('canUndo 投影：栈空但有未提交有效输入时可点——一步撤回当前输入段', async () => {
    renderEditor()
    const ta = textarea()
    expect(undoBtn().disabled).toBe(true)
    typeInto(ta, 'a')
    expect(undoBtn().disabled).toBe(false)
    await clickUndo()
    expect(ta.value).toBe('')
    expect(undoBtn().disabled).toBe(true)
  })
})
