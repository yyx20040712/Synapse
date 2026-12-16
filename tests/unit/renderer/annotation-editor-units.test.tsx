// @vitest-environment jsdom
/**
 * [B4-A R1 §3] 文本单元语义——AnnotationEditor 组件测试（always-active；
 * 自 annotation-editor-ux.test.tsx 分立——该件近 max-lines 500）。
 *
 * 锁设计稿 §3「阅读器文本单元语义全表」的输入/收口事件列（批注 comment 面；
 * 总评面同控制器的镜像用例在 reader-notes-history.test.tsx）：
 * - 连续输入合并：窗口内后续键只更新 after——空闲提交恰一个单元（一步 undo 回
 *   到单元 before，不逐键成步）；
 * - 操作层代际失效：bumpTextGeneration 后编辑器采用恢复值、旧文本栈不可撤；
 * - 注册表条目生命周期：有历史的 target 驻留跨视图、无历史的随卸载出表。
 * 计时常量经 @shared/constants IDLE_FLUSH_MS 单源。
 * [W12-E2 01 批中性拆件] 共享夹具（常量/钩子体/渲染与交互助手）迁驻
 * annotation-editor-units-world；blur/flush-then-undo/非输入回显块迁
 * annotation-editor-units-blur-echo.test.ts（断言逐字未改）。
 */
import { act } from 'react'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { makeAnnotation } from '../../utils/factories'
import {
  bumpTextGeneration,
  textTargetSize
} from '../../../src/renderer/features/reader/state/reader-text-history'
import { currentReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
import { readerTextHistoryRegistry, readerTextHistoryScope } from '../../../src/renderer/features/reader/state/reader-text-shared-history'
import {
  clickRedo,
  clickUndo,
  idle,
  redoBtn,
  renderEditor,
  setupWorld,
  teardownWorld,
  TARGET,
  textarea,
  typeInto,
  undoBtn,
  unmountEditorHost,
  remountEditorHost,
  EMPTY_TARGET
} from './annotation-editor-units-world'

beforeEach(() => {
  setupWorld()
})

afterEach(() => {
  teardownWorld()
})

describe('B4-A R1 §3 文本单元语义 —— 连续输入/空格/回车/粘贴的单元边界', () => {
  it('连续输入合并：5 次键入→空闲提交恰一个单元（undo 一步回初值，不逐键成步）', async () => {
    const { onHistoryWrite, reader } = renderEditor()
    const ta = textarea()
    for (const v of ['n', 'ni', 'nia', 'nial', 'nialong']) {
      typeInto(ta, v)
    }
    await idle()
    expect(onHistoryWrite).toHaveBeenCalledTimes(0)
    await clickUndo()
    // 一个单元=一步：直接回到单元 before（''），不经中间键值
    expect(ta.value).toBe('')
    expect(onHistoryWrite).toHaveBeenCalledTimes(1)
    if (reader) {
      expect(onHistoryWrite.mock.calls[0]?.[2]).toMatchObject({ historyScope: expect.any(Object), unitIds: [{ unitId: expect.any(String), afterText: 'nialong' }] })
    } else {
      expect(onHistoryWrite).toHaveBeenCalledWith('', TARGET, undefined)
    }
    expect(undoBtn().disabled).toBe(true)
  })

  it('空格：并入当前单元后立即关闭——下一字符开新单元；undo 逐步经「a 」回「」', async () => {
    const { onHistoryWrite } = renderEditor()
    const ta = textarea()
    typeInto(ta, 'a')
    typeInto(ta, 'a ')
    typeInto(ta, 'a b')
    // 空格键后单元即闭合（不等空闲）：第二个单元已开
    await clickUndo()
    expect(ta.value).toBe('a ')
    await clickUndo()
    expect(ta.value).toBe('')
    expect(onHistoryWrite).toHaveBeenCalledTimes(2)
    expect(undoBtn().disabled).toBe(true)
  })

  it('空格不额外产生空白单元：输入后又回退到 before 的单元闭合不产历史项', async () => {
    renderEditor()
    const ta = textarea()
    typeInto(ta, 'a')
    typeInto(ta, '') // 回退到 before：打开单元零差
    typeInto(ta, ' ')
    await idle()
    // 唯一历史项=「''→' '」（零差单元不产项——空格并入的是它自己开的单元）
    await clickUndo()
    expect(ta.value).toBe('')
    expect(undoBtn().disabled).toBe(true)
  })

  it('回车：换行并入当前单元后关闭（多行 textarea 保持换行）；undo 逐步经「a\\n」回「」', async () => {
    renderEditor()
    const ta = textarea()
    typeInto(ta, 'a')
    typeInto(ta, 'a\n')
    typeInto(ta, 'a\nb')
    await clickUndo()
    expect(ta.value).toBe('a\n')
    await clickUndo()
    expect(ta.value).toBe('')
    expect(undoBtn().disabled).toBe(true)
  })

  it('粘贴独立单元：先关闭已有单元，粘贴内容单独成一步——undo 逐步经过两值且不拆逐字符', async () => {
    const { onHistoryWrite } = renderEditor()
    const ta = textarea()
    typeInto(ta, 'ab')
    act(() => {
      ta.dispatchEvent(new Event('paste', { bubbles: true }))
    })
    typeInto(ta, 'abXYZ')
    await idle()
    expect(onHistoryWrite).toHaveBeenCalledTimes(0)
    // 第一步回到粘贴前值（粘贴单元），第二步回到键入前值（旧单元）——两值都保留
    await clickUndo()
    expect(ta.value).toBe('ab')
    await clickUndo()
    expect(ta.value).toBe('')
    expect(onHistoryWrite).toHaveBeenCalledTimes(2)
    await clickRedo()
    expect(ta.value).toBe('ab')
    await clickRedo()
    expect(ta.value).toBe('abXYZ')
  })

  it('粘贴后未变更的打标不误判下一次真实键入（空粘贴后普通输入仍并入/开单元）', async () => {
    renderEditor()
    const ta = textarea()
    act(() => {
      ta.dispatchEvent(new Event('paste', { bubbles: true }))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    typeInto(ta, 'a')
    typeInto(ta, 'ab')
    await idle()
    await clickUndo()
    // 普通连续键入合并为一个单元（若被误判为粘贴：'a' 先独立闭合→首步回 'a'）
    expect(ta.value).toBe('')
  })
})

describe('B4-A R1 §3 操作层代际失效 —— 文本 target 的 contentGeneration', () => {
  it('操作层恢复旧文后：编辑器采用恢复值，旧文本 past/future 失效（undo/redo 禁用）', async () => {
    renderEditor()
    const ta = textarea()
    typeInto(ta, 'a')
    await idle()
    typeInto(ta, 'ab')
    await idle()
    await clickUndo()
    expect(redoBtn().disabled).toBe(false)
    // 操作层 undo 成功恢复 annotation（携带已落库值）→代际递增
    act(() => {
      bumpTextGeneration(TARGET, '恢复值')
    })
    expect(ta.value).toBe('恢复值')
    expect(undoBtn().disabled).toBe(true)
    expect(redoBtn().disabled).toBe(true)
    // 定稿后的新输入开启新分支
    typeInto(ta, '恢复值2')
    await idle()
    await clickUndo()
    expect(ta.value).toBe('恢复值')
    expect(undoBtn().disabled).toBe(true)
  })

  it('代际失效丢弃在途打开单元（旧分支的未提交输入不成历史项）', async () => {
    renderEditor()
    const ta = textarea()
    typeInto(ta, 'a')
    await idle()
    // 未提交的新输入（打开单元）期间操作层恢复旧文
    typeInto(ta, 'abc')
    act(() => {
      bumpTextGeneration(TARGET, '恢复值')
    })
    expect(ta.value).toBe('恢复值')
    expect(undoBtn().disabled).toBe(true)
    // 定稿后的新输入开启新分支；旧分支 'abc' 不得在其后被提交成项——否则此处可再撤
    typeInto(ta, '恢复值X')
    await idle()
    await clickUndo()
    expect(ta.value).toBe('恢复值')
    expect(undoBtn().disabled).toBe(true)
  })

  it('注册表条目生命周期：有历史的 target 驻留跨视图；无历史的订阅随卸载出表', async () => {
    const reader = currentReaderHistoryBackend() !== 'off'
    renderEditor()
    typeInto(textarea(), 'a')
    await idle()
    if (reader) {
      expect(readerTextHistoryRegistry.lookup(readerTextHistoryScope(TARGET))).toBeDefined()
    } else {
      expect(textTargetSize()).toBe(1)
    }
    unmountEditorHost()
    // 历史驻留注册表（跨视图驻留——不随组件卸载焚毁）
    if (reader) {
      expect(readerTextHistoryRegistry.lookup(readerTextHistoryScope(TARGET))).toBeDefined()
    } else {
      expect(textTargetSize()).toBe(1)
    }
    remountEditorHost()
    renderEditor({ annotation: { ...makeAnnotation(), id: 'anno-empty' } })
    if (reader) {
      expect(readerTextHistoryScope(EMPTY_TARGET)).toBeDefined()
    } else {
      expect(textTargetSize()).toBe(2)
    }
    unmountEditorHost()
    // 从未提交的 target：末位订阅者退订即出表
    if (reader) {
      expect(() => readerTextHistoryScope(EMPTY_TARGET)).toThrow()
      expect(readerTextHistoryRegistry.lookup(readerTextHistoryScope(TARGET))).toBeDefined()
    } else {
      expect(textTargetSize()).toBe(1)
    }
  })
})
