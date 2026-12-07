// @vitest-environment jsdom
/**
 * [F-NOTEFOCUS-01] 创建意图的身份与宿主边界单测（P2 提交② NOTEFOCUS——计划 §4 B 组）。
 * 实际 store/view/recovery/quit 入口驱动；React 卸载驱动父销毁格。红证：移除对应守卫
 * （或把同步失效改成只核最终态）的定点变异分别红（cp 备份法；同类别组合变异在注释
 * 说明）。B3 另含 reader 通知仍到、只退订笔记订阅的对照（command-freeze-events 多订阅
 * 改造不覆盖 reader 监听）。
 */
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { runQuitInternal, setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import {
  initRecoveryScheduler,
  patchRecoveryUi,
  resetRecoveryScheduler
} from '../../../src/renderer/features/lineage/recoveryScheduler'
import { subscribeReaderCommandState } from '../../../src/renderer/features/reader/state/reader-command-state'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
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
  typeInto,
  type MountedNotes
} from '../../utils/lineage-p2-note-world'

let mounted: MountedNotes | null = null
afterEach(async () => {
  await mounted?.unmount()
  mounted = null
  setQuitClosing(false)
  resetRecoveryScheduler()
})

/** 卸载旧挂载后重挂（防多宿主残留——格间换夹具共用） */
async function remount(notes: Parameters<typeof mountFloatingNotes>[0]): Promise<MountedNotes> {
  await mounted?.unmount()
  mounted = await mountFloatingNotes(notes)
  return mounted
}

/** 已武装的创建窗（同 F 组口径）：菜单创建→按创建 id 扣回执→save() 入链→卸载窗 */
async function armedCreation(): Promise<{ gate: ReturnType<typeof gateUpsertNoteOnce>; flush: Promise<void>; id: string }> {
  const id = await createViaMenu(mounted!.contentEl)
  if (id === null) throw new Error('创建未接纳')
  const gate = gateUpsertNoteOnce(id)
  let flush: Promise<void> = Promise.resolve()
  await act(async () => {
    flush = storeState().save()
  })
  return { gate, flush, id }
}

/** 放行回执并等结算窗（非 act 原样放行——重挂微任务先于 settle） */
async function settleWith(gate: ReturnType<typeof gateUpsertNoteOnce>, flush: Promise<void>, over?: { id: string }): Promise<void> {
  await releaseSettleWindow(async () => {
    gate.release(over)
    await flush
  })
}

describe('创建意图的身份与宿主边界', () => {
  it('B1 删除、回显改 id、同 id 重开不复活旧请求', async () => {
    mounted = await mountFloatingNotes([])
    const trace = trackFocusin()
    // 格 a：右键删除（真实删除菜单）——行消失沿（C3）与编辑 id 失效边界（C5）各自清 K
    {
      const id = await createViaMenu(mounted.contentEl)
      if (id === null) throw new Error('创建未接纳')
      await act(async () => {
        noteElOf(id)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 150, clientY: 150 }))
      })
      await act(async () => {
        const item = [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent === '删除笔记')
        if (item === undefined) throw new Error('删除菜单项不存在')
        item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      })
      expect(storeState().floatingNotes.some((n) => n.id === id)).toBe(false) // 行消失沿（C3 判废源）
      await act(async () => {
        await storeState().save()
      })
      expect(storeState().queue).toHaveLength(0)
      expect(storeState().saveStatus).toBe('clean')
      expect(taOf(id)).toBeNull() // 收口：会话已关（编辑器不再在场）
      expect(document.activeElement).not.toBeInstanceOf(HTMLTextAreaElement) // 删除沿清 K：结算不重开
    }
    // 格 b：回显 id 异于请求——success 事实带真实 saved.id，K 沿上判废
    await remount([])
    {
      const { gate, flush, id } = await armedCreation()
      await settleWith(gate, flush, { id: 'fn-echo-other' })
      expect(taOf(id)).not.toBeNull() // 原行仍在（乐观行未被动）
      expect(document.activeElement).not.toBe(taOf(id)) // 错回显：不复焦（变异=丢 savedId 核对此处红）
    }
    // 格 c：结算复焦后同 id 重开——重复结算在 Ø 为 no-op，重开+新结算不补焦
    await remount([])
    {
      const { gate, flush, id } = await armedCreation()
      await settleWith(gate, flush)
      const ta = taOf(id)!
      expect(document.activeElement).toBe(ta) // 先有合法复焦（资格正证）
      await act(async () => {
        typeInto(taOf(id)!, '重开稿')
        taOf(id)!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) // 收口（K 已 Ø——blur 无关）
      })
      await act(async () => {
        const el = noteElOf(id)!.querySelector('.tl-note-text')!
        el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 })) // 同 id 重开
      })
      const ta2 = taOf(id)!
      expect(document.activeElement).toBe(ta2) // beginEdit 初次聚焦保持（既有合约）
      const after = trace.targets.filter((t) => t === ta2).length
      await act(async () => {
        await storeState().save() // 新结算（K 已 Ø）
      })
      expect(trace.targets.filter((t) => t === ta2).length).toBe(after) // 旧请求不复活（变异=消费不清 K+按 noteId 匹配此处红）
    }
    trace.stop()
  })

  it('B2 切图返回、同图 registry.replace 与新序号各自拒绝迟到回执', async () => {
    mounted = await mountFloatingNotes([])
    const trace = trackFocusin()
    // 格 a：切图 A→B→A——folderId 沿判废，回 A 不还旧焦点
    {
      const { gate, flush, id } = await armedCreation()
      await act(async () => {
        storeState().setFolder('other-f') // 离场 flushFirst 派发——门闩仍扣住原请求
      })
      await act(async () => {
        storeState().setFolder('__main__')
      })
      expect(noteElOf(id)).not.toBeNull() // 笔记行随 A 会话回投
      await settleWith(gate, flush)
      expect(noteElOf(id)).not.toBeNull() // 迟到回执只回填行
      expect(document.querySelector('.tl-note textarea')).toBeNull() // 会话按切图收口关闭（既有语义）
      expect(document.activeElement).not.toBeInstanceOf(HTMLTextAreaElement) // 迟到回执不还焦（变异=只核最终 render 等值此处红）
    }
    // 格 b：同图 discardSession（registry.replace 新代际）——sessionGeneration 沿判废
    await remount([])
    {
      const { gate, flush, id } = await armedCreation()
      await act(async () => {
        storeState().discardSession('__main__')
      })
      await settleWith(gate, flush)
      expect(document.activeElement).not.toBe(taOf(id)) // 新代际拒绝迟到回执
    }
    // 格 c：新序号取代旧请求——复焦落在第二个创建（旧 K 被替换）
    await remount([])
    {
      const id1 = await createViaMenu(mounted.contentEl)
      if (id1 === null) throw new Error('创建未接纳')
      const gate1 = gateUpsertNoteOnce(id1)
      const id2 = await createViaMenu(mounted.contentEl) // 新创建接纳=替换同一条 K（新序号）
      if (id2 === null) throw new Error('第二次创建未接纳')
      let flush: Promise<void> = Promise.resolve()
      await act(async () => {
        flush = storeState().save()
      })
      await settleWith(gate1, flush)
      const ta2 = taOf(id2)!
      expect(document.activeElement).toBe(ta2) // 复焦=新序号的目标（变异=arm 不替换旧 K 此处红）
      expect(trace.targets.filter((t) => t === ta2)).toHaveLength(1)
    }
    trace.stop()
  })

  it('B3 退出或恢复冻结即取消，内部豁免和解冻不复活', async () => {
    mounted = await mountFloatingNotes([])
    const trace = trackFocusin()
    // 格 a：quit 用户持续冻结上升沿（内部豁免域置位同样通知）——解冻不复活
    {
      const { gate, flush, id } = await armedCreation()
      await act(async () => {
        runQuitInternal(() => setQuitClosing(true)) // 内部收口域置位——广播仍达（C4 上升沿）
      })
      await settleWith(gate, flush)
      expect(taOf(id)).not.toBeNull() // 笔记照常回挂
      expect(document.activeElement).not.toBe(taOf(id)) // 冻结期取消：不抢焦
      await act(async () => {
        setQuitClosing(false)
        await storeState().save() // 解冻后的新结算——不复活
      })
      expect(document.activeElement).not.toBe(taOf(id))
    }
    // 格 b：恢复冻结上升沿（真实恢复状态入口）——解冻不复活
    await remount([])
    {
      const { gate, flush, id } = await armedCreation()
      await act(async () => {
        initRecoveryScheduler({
          workspaceId: () => '', // 装配即冻结（清单加载窗）——blocked 恒真直至开门决策
          snapshot: () => null,
          loadPayload: () => undefined,
          onRestored: () => undefined,
          openLineageView: () => undefined,
          discardLoadedSession: () => undefined
        })
        patchRecoveryUi({}) // emit——订阅沿判废（rising edge）
      })
      await act(async () => {
        resetRecoveryScheduler() // 解冻（不复活）
      })
      await settleWith(gate, flush)
      expect(document.activeElement).not.toBe(taOf(id))
    }
    trace.stop()
  })

  it('B3 对照：reader 通知仍到、只退订笔记订阅', async () => {
    await remount([])
    let readerCalls = 0
    const unsubReader = subscribeReaderCommandState('paper-b3', () => {
      readerCalls += 1
    })
    expect(readerCalls).toBe(1) // 订阅即失效一次（reader 合同——不回退）
    const { gate, flush, id } = await armedCreation() // 笔记订阅随武装登记
    await act(async () => {
      setQuitClosing(true)
    })
    expect(readerCalls).toBe(2) // 上升沿：reader 通知仍到（笔记订阅并存）
    await settleWith(gate, flush) // 笔记消费/退订（teardown）
    await act(async () => {
      setQuitClosing(false)
    })
    expect(readerCalls).toBe(3) // 下降沿：reader 监听未被笔记退订注销（多订阅合约）
    expect(taOf(id)).not.toBeNull()
    expect(document.activeElement).not.toBe(taOf(id))
    unsubReader()
    await act(async () => {
      setQuitClosing(true)
    })
    expect(readerCalls).toBe(3) // reader 自身退订后不再通知
    await act(async () => {
      setQuitClosing(false)
    })
  })

  it('B4 只有子编辑器的创建 saving 让位可保留，父卸载与模式工具退场不可', async () => {
    mounted = await mountFloatingNotes([])
    // 格 a1：父卸载（W 相位——drain 在途、门闩扣住创建）
    {
      const { gate, flush } = await armedCreation()
      await mounted!.unmount()
      mounted = null
      await settleWith(gate, flush)
      expect(document.querySelector('.tl-note')).toBeNull() // 父销毁零残留（hook 随卸载清许可）
    }
    // 格 a2：父卸载（A 相位——本笔已成功、后件未决）
    mounted = await mountFloatingNotes([makeNote({ id: 'fn-0', content: '基线' })])
    {
      await act(async () => {
        storeState().updateFloatingNote('fn-0', { content: '前件' })
      })
      const id = await createViaMenu(mounted.contentEl)
      if (id === null) throw new Error('创建未接纳')
      const gate = gateUpsertNoteOnce('fn-0') // 门闩扣后件——创建先透传（A 相位成立）
      let flush: Promise<void> = Promise.resolve()
      await act(async () => {
        flush = storeState().save()
      })
      await mounted!.unmount()
      mounted = null
      await settleWith(gate, flush)
      console.log('DBG B4a2 leftover=', document.querySelector('.tl-note')?.outerHTML?.slice(0, 150))
      expect(document.querySelector('.tl-note')).toBeNull() // A 相位父卸载同样不可保留
    }
    // 格 b：模式退场（browse）——view 沿判废，恢复模式后编辑器在场但不持焦
    mounted = await mountFloatingNotes([])
    {
      const { gate, flush, id } = await armedCreation()
      await act(async () => {
        useLineageViewStore.setState({ mode: 'browse' }) // C5 模式退场（同步沿）
      })
      expect(taOf(id)).toBeNull() // browse 隐藏编辑器（既有行为）
      await act(async () => {
        useLineageViewStore.setState({ mode: 'edit' }) // 回 edit——会话未关（既有行为）
      })
      await settleWith(gate, flush)
      expect(taOf(id)).not.toBeNull() // 编辑器回挂
      expect(document.activeElement).not.toBe(taOf(id)) // 退场沿已取消：不复活（变异=只核最终态此处红）
    }
  })
})
