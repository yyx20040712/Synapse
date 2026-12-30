// @vitest-environment jsdom
/**
 * [E1 D10/V08m] 批注原生撤销后普通续写：单元世界核交稿与局部撤销（真实提交另用
 * 回执世界核实库行与课题链账——不以回调次数替代实库核实）。组词片段不成步；
 * historyUndo 还原组词前值后普通续写按 R05 交稿；已结束后迟到重复 end 不重排
 * 续写计时；真实库中同值取消零提交零物理写、续写恰一笔对应原身份落库。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// 回执世界经 topic-history-transport 直连 window.apiHistoryIsolation——vitest 无
// electron-vite 注入，两个既有消费件同款 mock（reader-comment-receipt 同旋钮）
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { clickUndo, idle, renderEditor, setupWorld, teardownWorld, textarea } from './annotation-editor-units-world'
import { beginReceiptWorld, type ReceiptWorld } from './reader-comment-receipt-world'
import { makeAnnotation } from '../../utils/factories'
import { end, nativeInput, start } from '../../utils/note-input-events'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

const BASE = '已落库批注'

describe('E1 批注原生撤销（单元世界）', () => {
  beforeEach(() => { setupWorld() })
  afterEach(() => { teardownWorld() })

  it('组词片段不成步；原生撤销后普通续写按 R05 交稿；局部撤销只退续写', async () => {
    const { onAutosave } = renderEditor({ annotation: makeAnnotation(BASE) })
    const el = textarea()
    expect(el.value).toBe(BASE)
    start(el)
    nativeInput(el, BASE + 'shui', 'insertCompositionText', true)
    await idle()
    expect(onAutosave.mock.calls.length).toBe(0)
    nativeInput(el, BASE, 'historyUndo', false) // 不派发 compositionend
    nativeInput(el, BASE + 'q', 'insertText', false)
    expect(el.value).toBe(BASE + 'q') // 主红点前提：原框已显示续写值
    await idle()
    expect(onAutosave.mock.calls.map(c => c[0])).toEqual([BASE + 'q'])
    await clickUndo()
    expect(textarea().value).toBe(BASE)
  })

  it('已结束后迟到重复 end 不重排续写计时：续写按自身节拍交稿', async () => {
    const { onAutosave } = renderEditor({ annotation: makeAnnotation(BASE) })
    const el = textarea()
    start(el)
    nativeInput(el, BASE + 'shui', 'insertCompositionText', true)
    nativeInput(el, BASE, 'historyUndo', false)
    nativeInput(el, BASE + 'q', 'insertText', false)
    expect(el.value).toBe(BASE + 'q') // 主红点前提：原框已显示续写值
    await act(async () => { await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS - 1) })
    expect(onAutosave.mock.calls.length).toBe(0)
    end(el) // 迟到重复 end——不得重排续写计时
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(onAutosave.mock.calls.map(c => c[0])).toEqual([BASE + 'q'])
    await clickUndo()
    expect(textarea().value).toBe(BASE)
  })
})

describe('E1 批注原生撤销（真实提交）', () => {
  let world: ReceiptWorld

  beforeEach(() => { world = beginReceiptWorld() })
  afterEach(async () => { await world.dispose() })

  /** 课题链正向批注保存提交（reverse/finalize 等 signpost 不混入） */
  const commentSaves = (w: ReceiptWorld): Array<{ annotationId: string; comment: string }> =>
    w.log.submits
      .filter(s => s.command === 'annotation-comment-save')
      .map(s => ({ annotationId: s.annotationId, comment: s.comment }))

  it('同值取消零提交零物理写；续写恰一笔对应原身份落库', async () => {
    const anno = world.insertAnnotation('p-native-anno', BASE)
    world.seedTabs([{ paperId: 'p-native-anno', annotations: [anno], instanceId: 'inst-native-anno' }], 'p-native-anno')
    world.edit(anno)
    const el = document.querySelector('textarea[aria-label="批注内容"]') as HTMLTextAreaElement
    start(el)
    nativeInput(el, BASE + 'shui', 'insertCompositionText', true)
    await world.idle()
    nativeInput(el, BASE, 'historyUndo', false)
    await world.idle()
    expect(commentSaves(world)).toEqual([])
    expect(world.sqlWrites(anno.id)).toBe(0)
    expect(world.rowComment(anno.id)).toBe(BASE)
    nativeInput(el, BASE + 'q', 'insertText', false)
    await world.idle()
    expect(world.rowComment(anno.id)).toBe(BASE + 'q')
    expect(commentSaves(world)).toEqual([{ annotationId: anno.id, comment: BASE + 'q' }])
    expect(world.sqlWrites(anno.id)).toBe(1)
  })
})
