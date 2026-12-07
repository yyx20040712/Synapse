// @vitest-environment jsdom
/**
 * [F-NOTECLICK-01] 既有笔记正文首按手势单测（P2 提交① NOTECLICK——计划 §4 C 组）。
 * 真实组件送两拍：pointerdown 落正文开编辑→紧随壳体 mousedown。jsdom 不执行
 * 浏览器默认聚焦——判别=对可取消 mousedown 的 defaultPrevented 与真实 store
 * 队列/原文，不伪称 jsdom 执行了默认移焦。红判据：C1 对未修组件
 * defaultPrevented=false 红；放大 mousedown 拦截（去 target/按钮/笔记判据）
 * 或吞 blur（closeEdit 跳过提交）的定点变异须分别杀死 C2/C3（cp 备份法）。
 * 世界件=tests/utils/lineage-p2-note-world.tsx（本票先建部分）。
 */
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  blurTa,
  makeNote,
  mdown,
  mountFloatingNotes,
  noteElOf,
  pdown,
  pup,
  storeState,
  taOf,
  textElOf,
  typeInto,
  type MountedNotes
} from '../../utils/lineage-p2-note-world'

let mounted: MountedNotes | null = null

afterEach(async () => {
  await mounted?.unmount()
  mounted = null
})

describe('既有笔记的正文首按', () => {
  it('C1 开编辑的正文首按只取消同次壳体 mousedown 默认动作', async () => {
    mounted = await mountFloatingNotes([makeNote({ id: 'fn-1', content: '正文一' })])
    const note = noteElOf('fn-1')!
    const text = textElOf(note)
    // 两拍第一拍：pointerdown 落正文、冒泡到容器（组件容器处理器据此开编辑）
    let seenTarget: EventTarget | null = null
    note.addEventListener('pointerdown', (e) => {
      seenTarget = e.target
    })
    await act(async () => {
      pdown(text)
    })
    expect(seenTarget).toBe(text)
    expect(taOf('fn-1')).not.toBeNull() // 开的是原 id：textarea 在同 data-note-id 容器内
    expect(taOf('fn-1')!.selectionStart).toBe(taOf('fn-1')!.value.length) // 首按 caret=内容末尾（续写语义）
    // 两拍第二拍：紧随壳体 mousedown（真实形态 target=壳体——正文已被 textarea 替换）
    let cancelled = false
    await act(async () => {
      cancelled = !mdown(note)
    })
    expect(cancelled).toBe(true) // 只取消同次壳体默认移焦（未修组件此处红）
    expect(taOf('fn-1')).not.toBeNull() // 首按开的编辑器不被 mousedown 收口
    // 同次之后手势已消费：后续 mousedown 保留默认
    await act(async () => {
      cancelled = !mdown(note)
    })
    expect(cancelled).toBe(false)
  })

  it.each([
    ['已开 textarea 的按下放行原生 caret/选区', 'ta'],
    ['拖柄按下不消费旧首按', 'grip'],
    ['右键不消费', 'right'],
    ['另一笔记的壳体按下不消费', 'other']
  ] as const)('C2 已开 textarea、拖柄、右键和另一笔记不消费旧首按：%s', async (_grid, kind) => {
    mounted = await mountFloatingNotes([
      makeNote({ id: 'fn-1', content: '甲' }),
      makeNote({ id: 'fn-2', content: '乙', x: 400 })
    ])
    const note1 = noteElOf('fn-1')!
    await act(async () => {
      pdown(textElOf(note1)) // 接纳 fn-1 首按并开编辑（待消费手势在册）
    })
    expect(taOf('fn-1')).not.toBeNull()
    let cancelled = true
    if (kind === 'ta') {
      const ta = taOf('fn-1')!
      await act(async () => {
        pdown(ta) // 已开编辑态的按下：textarea pointerdown 止于自身（S4 隔离），不接纳新首按
      })
      await act(async () => {
        cancelled = !mdown(ta) // mousedown 实际 target=textarea——放行原生聚焦/caret
      })
      expect(taOf('fn-1')).not.toBeNull()
    } else if (kind === 'grip') {
      const grip = note1.querySelector('.tl-note-grip')!
      await act(async () => {
        cancelled = !mdown(grip) // 接纳态下 mousedown target=柄：不在消费域（锁 grip 判据）
      })
      expect(cancelled).toBe(false)
      await act(async () => {
        pdown(grip) // 拖柄按下：stopPropagation 不开编辑，且使旧首按失效
      })
      await act(async () => {
        cancelled = !mdown(grip)
      })
      expect(taOf('fn-1')).toBeNull() // 拖柄打断收口的原语义保持（原调用面不动）
    } else if (kind === 'right') {
      await act(async () => {
        cancelled = !mdown(note1, 2) // 右键 mousedown 不在消费域（仅主键）
      })
    } else {
      await act(async () => {
        cancelled = !mdown(noteElOf('fn-2')!) // 他笔记壳体：noteId 不匹配
      })
      expect(taOf('fn-2')).toBeNull() // 他笔记未因此开编辑
    }
    expect(cancelled).toBe(false) // 分格保留默认动作（拦截范围放大即红）
  })

  it.each([
    ['真 blur 对改稿只提交一次', 'update'],
    ['空稿照常回收', 'remove']
  ] as const)('C3 %s', async (_grid, kind) => {
    const id = kind === 'update' ? 'fn-1' : 'fn-2'
    mounted = await mountFloatingNotes([makeNote({ id, content: kind === 'update' ? '原稿' : '待回收' })])
    await act(async () => {
      pdown(textElOf(noteElOf(id)!)) // 首按开编辑
    })
    const ta = taOf(id)!
    await act(async () => {
      typeInto(ta, kind === 'update' ? '原稿改' : '') // 改稿 / 清空
    })
    await act(async () => {
      blurTa(ta) // 真实 blur 收口
    })
    const queue = storeState().queue
    if (kind === 'update') {
      expect(queue).toHaveLength(1) // 恰一次提交（吞 blur 或重复提交即红）
      expect(queue[0]).toMatchObject({ kind: 'upsert-floating-note', input: { id, content: '原稿改' } })
    } else {
      expect(queue).toHaveLength(1) // 空稿回收仍走原 blur 路径
      expect(queue[0]).toMatchObject({ kind: 'remove-floating-note', id })
    }
    expect(taOf(id)).toBeNull() // 会话收口：编辑器卸载（不保留待 blur 态）
    if (kind === 'update') {
      // 主键松手清残留：对壳体的后续 mousedown 保留默认（回收格笔记已删、无壳可派发）
      let cancelled = true
      await act(async () => {
        pup(noteElOf(id)!)
        cancelled = !mdown(noteElOf(id)!)
      })
      expect(cancelled).toBe(false)
    } else {
      expect(noteElOf(id)).toBeNull() // 空稿回收：笔记离图（原文不再渲染）
    }
  })
})
