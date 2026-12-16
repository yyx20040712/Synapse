// @vitest-environment jsdom
/**
 * [F-NOTECLICK-01] 既有笔记正文首按手势单测（P2 提交① NOTECLICK——计划 §4 C 组）。
 * 真实组件送两拍：pointerdown 落正文开编辑→紧随壳体 mousedown。jsdom 不执行
 * 浏览器默认聚焦——判别=对可取消 mousedown 的 defaultPrevented 与真实提交面，
 * 不伪称 jsdom 执行了默认移焦。红判据：C1 对未修组件 defaultPrevented=false 红；
 * 放大 mousedown 拦截（去 target/按钮/笔记判据）或吞 blur（closeEdit 跳过提交）
 * 的定点变异须分别杀死 C2/C3（cp 备份法）。
 * 世界件=tests/utils/lineage-p2-note-world.tsx（C1/C2 纯手势格——零写面，保留）。
 * [W12-E2 02c-tail] C3 blur 收口格：blur 提交=用户语境→课题链（02c 翻转后唯一
 * 路由，B8 队列零入项）——迁 w9-edge-scope-fixture 桥世界，观察点改桥 submit
 * 记录/真实 DB 行（语义不变：恰一次提交/空稿回收/会话收口）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  blurTa,
  makeNote,
  mdown,
  mountFloatingNotes,
  noteElOf,
  pdown,
  pup,
  taOf,
  textElOf,
  typeInto,
  type MountedNotes
} from '../../utils/lineage-p2-note-world'
import {
  dbNote,
  forwardSubmits,
  seedNote,
  setupEdgeScope,
  show,
  teardownEdgeScope
} from './w9-edge-scope-fixture'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'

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

  // [W12-E2 02c-tail] C3 桥世界（blur 收口=用户语境入课题链——观察点迁桥 submit
  // 记录/真实 DB 行；两拍手势路径与 C1/C2 同源）
  describe('C3 blur 收口（课题链世界）', () => {
    let root: Root
    let host: HTMLDivElement

    beforeEach(async () => {
      await setupEdgeScope()
      show()
      host = document.createElement('div')
      host.className = 'tl-content'
      document.body.appendChild(host)
      const contentRef = { current: host }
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

    /** 桥世界首按开编辑（seedNote→读图投影重植→两拍第一拍） */
    async function openViaPress(id: string): Promise<HTMLTextAreaElement> {
      seedNote(id, '原稿')
      await act(async () => { show() })
      const note = host.querySelector<HTMLElement>(`.tl-note[data-note-id="${id}"]`)!
      await act(async () => {
        pdown(note.querySelector('.tl-note-text')!) // 首按开编辑
      })
      const ta = host.querySelector<HTMLTextAreaElement>(`.tl-note[data-note-id="${id}"] textarea`)!
      expect(ta).not.toBeNull()
      return ta
    }

    it.each([
      ['真 blur 对改稿只提交一次', 'update'],
      ['空稿照常回收', 'remove']
    ] as const)('C3 %s', async (_grid, kind) => {
      const id = kind === 'update' ? 'fn-1' : 'fn-2'
      const ta = await openViaPress(id)
      await act(async () => {
        typeInto(ta, kind === 'update' ? '原稿改' : '') // 改稿 / 清空
      })
      await act(async () => {
        blurTa(ta) // 真实 blur 收口（用户语境→课题链）
      })
      await vi.waitFor(() => expect(forwardSubmits()).toHaveLength(1)) // 恰一次提交（吞 blur 或重复提交即红）
      if (kind === 'update') {
        expect(forwardSubmits()[0]).toMatchObject({ command: 'floating-note-edit' })
        await vi.waitFor(() => expect(dbNote(id)).toMatchObject({ content: '原稿改' })) // 真实落库
        expect(host.querySelector<HTMLElement>(`.tl-note[data-note-id="${id}"]`)!.querySelector('.tl-note-text')!.textContent).toBe('原稿改') // 渲染真实文本
      } else {
        expect(forwardSubmits()[0]).toMatchObject({ command: 'floating-note-remove' })
        await vi.waitFor(() => expect(dbNote(id)).toBeNull()) // 空稿回收：真库行删
      }
      expect(taOf(id)).toBeNull() // 会话收口：编辑器卸载（不保留待 blur 态）
      if (kind === 'update') {
        // 主键松手清残留：对壳体的后续 mousedown 保留默认
        let cancelled = true
        const note = host.querySelector<HTMLElement>(`.tl-note[data-note-id="${id}"]`)!
        await act(async () => {
          pup(note)
          cancelled = !mdown(note)
        })
        expect(cancelled).toBe(false)
      } else {
        expect(host.querySelector(`.tl-note[data-note-id="${id}"]`)).toBeNull() // 空稿回收：笔记离图（原文不再渲染）
      }
    })
  })
})
