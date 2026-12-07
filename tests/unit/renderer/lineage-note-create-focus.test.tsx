// @vitest-environment jsdom
/**
 * [F-NOTEFOCUS-01] 创建复焦的一次性消费单测（P2 提交② NOTEFOCUS——计划 §4 F 组）。
 * 创建走真实菜单动作、写链走真实 lane save()（chain flush→drain→executor）、回执经
 * transport 单次门闩扣放；世界件=tests/utils/lineage-p2-note-world（提交②扩展）。
 * 红绿纪律：F1 先对未改组件取真实失焦红（旧树 saving 让位后无人复焦）；F2–F5 各以
 * 对应守卫的定点变异取红（cp 备份→变异→核红→cp 还原→diff 空→同用例转绿；
 * 禁 git checkout）。取消判别落点见 use-note-create-focus 头注（B6 §5.1 定案）。
 */
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createViaMenu,
  gateUpsertNoteOnce,
  makeNote,
  mountFloatingNotes,
  noteElOf,
  releaseSettleWindow,
  storeState,
  taOf,
  trackFocusin,
  type MountedNotes,
  type UpsertGate
} from '../../utils/lineage-p2-note-world'

let mounted: MountedNotes | null = null
afterEach(async () => {
  await mounted?.unmount()
  mounted = null
})

/** 已武装的创建窗：菜单创建→按创建 id 扣回执→save() 入链→saving 卸载窗（textarea
 *  让位、会话仍在）。返回门闩、链尾承诺、创建 id 与卸载前 textarea 对象（重挂身份
 *  比对用）；队前无关写经门闩按 id 透传（F4 无关写格共用） */
async function armedCreation(): Promise<{
  gate: UpsertGate
  flush: Promise<void>
  id: string
  taBefore: HTMLTextAreaElement
}> {
  const id = await createViaMenu(mounted!.contentEl)
  if (id === null) throw new Error('创建未接纳')
  const taBefore = taOf(id)!
  expect(document.activeElement).toBe(taBefore) // 创建即编辑态聚焦（既有合约——资格正证）
  const gate = gateUpsertNoteOnce(id)
  let flush: Promise<void> = Promise.resolve()
  await act(async () => {
    flush = storeState().save()
  })
  expect(gate.id()).toBe(id) // 门闩扣住的是同 id 的原创建请求
  expect(taOf(id)).toBeNull() // 预期 saving 卸载（C2 窗——textarea 让位）
  expect(storeState().flushing).toBe(true)
  return { gate, flush, id, taBefore }
}

describe('创建复焦的一次性消费', () => {
  it('F1 创建写让位后只在同号结算调用栈聚焦重挂节点', async () => {
    mounted = await mountFloatingNotes([])
    const trace = trackFocusin()
    const { gate, flush, id, taBefore } = await armedCreation()
    expect(document.activeElement).not.toBeInstanceOf(HTMLTextAreaElement) // 结算前不聚焦（body）
    await releaseSettleWindow(async () => {
      gate.release()
      await flush
    })
    const taAfter = taOf(id)
    expect(taAfter).not.toBeNull() // 回挂在场（未改组件此处已有——红的是下一行）
    expect(document.activeElement).toBe(taAfter) // 结算同 tick 聚焦重挂节点（未改组件红）
    expect(taAfter).not.toBe(taBefore) // 「同一节点」=当前重挂 textarea（新对象）
    expect(trace.targets.filter((t) => t === taAfter)).toHaveLength(1) // 恰一次（不二次夺焦）
    trace.stop()
  })

  it.each([
    ['外按钮得焦', 'button'],
    ['另一笔记容器内可聚焦得焦', 'other-note'],
    ['不可聚焦目标不算移焦（结算仍复焦）', 'inert']
  ] as const)('F2 %s：relatedTarget/activeElement 判别', async (_label, kind) => {
    mounted = await mountFloatingNotes(kind === 'other-note' ? [makeNote({ id: 'fn-0', x: 400 })] : [])
    const { gate, flush, id } = await armedCreation()
    let focusedOther: HTMLElement | null = null
    const external = document.createElement('button')
    document.body.appendChild(external)
    await act(async () => {
      if (kind === 'button') {
        external.focus() // 卸载窗 focusin 到容器外可聚焦控件（C1）
      } else if (kind === 'other-note') {
        focusedOther = noteElOf('fn-0')!.querySelector('.tl-note-text')! as HTMLElement
        focusedOther.setAttribute('tabindex', '0') // 另一笔记容器内可聚焦控件（容器外）
        focusedOther.focus()
      } else {
        // 不可聚焦目标（内容层 div）——不构成外移证明（负判据：不吞普通 focusin）
        mounted!.contentEl.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      }
    })
    await releaseSettleWindow(async () => {
      gate.release()
      await flush
    })
    const ta = taOf(id)
    expect(ta).not.toBeNull() // 会话未被取消：笔记照常回挂
    if (kind === 'inert') {
      expect(document.activeElement).toBe(ta) // 非外控件：结算照常复焦
    } else {
      expect(document.activeElement).not.toBe(ta) // C1 已取消：不抢焦（漏该沿的变异此处转绿）
      expect(document.activeElement).toBe(kind === 'other-note' ? focusedOther : external) // 外控件保住焦点
    }
    external.remove()
  })

  it('F3 缺席窗外控件得焦后即使回到 body 也不抢焦', async () => {
    mounted = await mountFloatingNotes([])
    const { gate, flush, id } = await armedCreation()
    const external = document.createElement('button')
    document.body.appendChild(external)
    await act(async () => {
      external.focus() // C1 取消（外控件得焦）
    })
    await act(async () => {
      external.blur() // 焦点回 body——取消不可逆（解冻/回归不复活）
    })
    expect(document.activeElement).toBe(document.body)
    await releaseSettleWindow(async () => {
      gate.release()
      await flush
    })
    expect(taOf(id)).not.toBeNull() // 笔记回挂
    expect(document.activeElement).toBe(document.body) // 不抢焦（K 已清）
    external.remove()
  })

  it.each([
    ['纯滚动不取消（不监听 scroll）', 'scroll'],
    ['无关写先派发不改 K（本创建随后正常复焦）', 'unrelated'],
    ['预期 saving 卸载保留至结算（C2）', 'keep'],
    ['迟到旧节点 blur 不接手', 'late-blur']
  ] as const)('F4 %s', async (_label, kind) => {
    mounted = await mountFloatingNotes(kind === 'unrelated' ? [makeNote({ id: 'fn-0', content: '基线' })] : [])
    let gate: UpsertGate
    let flush: Promise<void>
    let id: string
    let taBefore: HTMLTextAreaElement
    if (kind === 'unrelated') {
      // 先入一笔无关写（他笔记 content 更新，不触碰编辑会话）——门闩按创建 id 扣
      await act(async () => {
        storeState().updateFloatingNote('fn-0', { content: '无关改' })
      })
      ;({ gate, flush, id, taBefore } = await armedCreation())
    } else {
      ;({ gate, flush, id, taBefore } = await armedCreation())
    }
    const trace = trackFocusin()
    if (kind === 'scroll') {
      await act(async () => {
        mounted!.contentEl.dispatchEvent(new Event('scroll')) // C6：滚轮/滚动位置变化不取消
      })
    }
    await releaseSettleWindow(async () => {
      gate.release()
      await flush
    })
    const ta = taOf(id)
    expect(ta).not.toBeNull()
    if (kind === 'late-blur') {
      expect(document.activeElement).toBe(ta) // 结算复焦在先
      await act(async () => {
        taBefore.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) // 迟到旧节点 blur（已脱树）
      })
      await act(async () => {
        await storeState().save() // 再一轮链结算：K 已清——无补焦
      })
      expect(document.activeElement).toBe(ta) // 焦点不被迟到事件扰动
    } else {
      expect(document.activeElement).toBe(ta) // 保 K 至结算：正常复焦
      expect(trace.targets.filter((t) => t === ta)).toHaveLength(1)
    }
    trace.stop()
  })

  it('F5 失败仍见同笔记编辑器和真实原因，重试不发焦点意图', async () => {
    mounted = await mountFloatingNotes([])
    const { gate, flush, id } = await armedCreation()
    await releaseSettleWindow(async () => {
      gate.fail('注入的系统失败')
      await flush
    })
    expect(storeState().lastWriteError).toBe('注入的系统失败') // 真实原因可见（error 相位）
    expect(storeState().queue[0]).toMatchObject({ kind: 'upsert-floating-note' }) // 队首保留（重试资格在）
    const ta = taOf(id)
    expect(ta).not.toBeNull() // 编辑器随 saving 结束回挂（失败不丢会话/正文）
    expect(document.activeElement).not.toBe(ta) // 失败不复焦
    await releaseSettleWindow(async () => {
      await storeState().save() // 用户重试原链成功（结算窗内核「重试不复活意图」）
    })
    expect(storeState().lastWriteError).toBeNull()
    expect(storeState().saveStatus).toBe('clean')
    expect(storeState().queue).toHaveLength(0)
    expect(taOf(id)).not.toBeNull()
    expect(document.activeElement).not.toBe(taOf(id)) // 重试成功后无人复焦（不复活意图）
  })
})
