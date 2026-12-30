// @vitest-environment jsdom
/**
 * [F-NOTEFOCUS-01] 创建意图的身份与宿主边界单测（P2 提交② NOTEFOCUS——计划 §4 B 组）。
 * 实际 store/view/quit 入口驱动；React 卸载驱动父销毁格。红证：移除对应守卫
 * （或把同步失效改成只核最终态）的定点变异分别红（cp 备份法；同类别组合变异在注释
 * 说明）。B3 另含 reader 通知仍到、只退订笔记订阅的对照（command-freeze-events 多订阅
 * 改造不覆盖 reader 监听）。[Task 4 T2] 恢复冻结半格随恢复域退役；退出冻结与移焦取消
 * 仍不可复活，退出/解冻不复活原请求。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// [W12-E2 02c-tail batch6] 创建/删除写点=课题链正向（isolatedNote 唯一路由）——B1-B4
// 同用 w9-edge-scope-fixture 桥世界（嵌套 describe 挂 setup/teardown；note-create-focus
// 同配方：holdMain 武装＋事实链/真库观察点）。创建未获成功回执不开放正文，冻结/退场
// 格也须先让真实创建提交到达 main，再以真回执核对取消后不复焦。
// **hoist mock 先于全部 import**：w9 夹具注册真 isolation-build；raw 世界格零影响
// （桥不在场=谓词恒 false）。
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { runQuitInternal, setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import { subscribeReaderCommandState } from '../../../src/renderer/features/reader/state/reader-command-state'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import {
  noteElOf,
  storeState,
  trackFocusin,
  typeInto
} from '../../utils/lineage-p2-note-world'
import {
  dbNote,
  FOLDER,
  FOLDER_B,
  forwardSubmits,
  holdMain,
  releaseMain,
  seedNote,
  setupEdgeScope,
  show,
  teardownEdgeScope
} from './w9-edge-scope-fixture'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { runWithNoteWriteSource } from '../../../src/renderer/features/lineage/lineage-note-draft-identity'
import { subscribeNoteCreateFact, type NoteCreateFact } from '../../../src/renderer/features/lineage/note-create-write-receipt'
import type { Root } from 'react-dom/client'

afterEach(() => {
  setQuitClosing(false)
})

// ── [W12-E2 02c-tail batch6] 创建/删除写点迁移格（课题链世界——嵌套桥夹具）──
// 观察面换轨（申报 1 同族——jsdom 复焦焦点呈现不可达）：consume 在结算微任务先于
// React 重挂运行——许可交付以事实链（drain-start→success→chain-settled＋savedId）
// 承载，编辑器在场=回挂在座；「错回显改 id」面随真桥退役（协调器回执恒携真实
// saved.id——无法经真桥制造 id 错配回执）＝**登记转实现审核**（核对 C3 savedId
// 判废面的单测覆盖归属），本格不伪造。
let bridgeRoot: Root | null = null
let bridgeHost: HTMLDivElement | null = null

describe('创建意图的身份与宿主边界（课题链世界——[batch6] 迁桥）', () => {
  const taOfB = (id: string): HTMLTextAreaElement | null =>
    bridgeHost?.querySelector<HTMLTextAreaElement>(`.tl-note[data-note-id="${id}"] textarea`) ?? null
  const addSubmitCount = (): number => forwardSubmits().filter((s) => s.command === 'floating-note-add').length
  /** 菜单创建（用户语境入课题链——接纳段乐观投影在册） */
  const createB = async (): Promise<string> => {
    await act(async () => {
      bridgeHost!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 600 }))
    })
    const item = [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent === '新建悬浮笔记')
    if (item === undefined) throw new Error('创建菜单项不存在')
    await act(async () => {
      item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    const id = storeState().floatingNotes.at(-1)!.id
    expect(id).toBeTruthy()
    return id
  }
  /** 已武装创建窗：holdMain 扣创建提交回执（链让位窗保持——taOf null+flushing） */
  const armedB = async (): Promise<string> => {
    const n0 = forwardSubmits().length
    holdMain()
    const id = await createB()
    expect(forwardSubmits().length).toBe(n0 + 1) // 扣住的是本创建的原提交（格间累计计数）
    expect(forwardSubmits().at(-1)).toMatchObject({ command: 'floating-note-add', forward: { noteId: id } })
    await vi.waitFor(() => expect(taOfB(id)).toBeNull()) // saving 让位窗
    expect(storeState().flushing).toBe(true)
    return id
  }
  const drain = async (turns = 24): Promise<void> => {
    await act(async () => {
      for (let i = 0; i < turns; i++) await Promise.resolve()
    })
  }
  /** 放行被扣的原请求；真库行与渲染结算都到达后才核对焦点边界 */
  const settleB = async (id: string): Promise<void> => {
    releaseMain()
    await vi.waitFor(() => expect(dbNote(id)).not.toBeNull())
    await drain()
  }
  const renderBridge = async (): Promise<void> => {
    const contentRef = { current: bridgeHost }
    bridgeRoot = (await import('react-dom/client')).createRoot(bridgeHost!)
    await act(async () => {
      bridgeRoot!.render(<LineageFloatingNotes contentRef={contentRef} />)
      useLineageViewStore.setState({ tool: 'select' })
    })
  }
  const unmountBridge = async (): Promise<void> => {
    await act(async () => { bridgeRoot?.unmount() })
    bridgeRoot = null
  }
  /** 同一真库世界重挂宿主；已结算笔记保留，新建仍按自身原 id 追踪 */
  const remountBridge = async (): Promise<void> => {
    await unmountBridge()
    show()
    await renderBridge()
  }

  beforeEach(async () => {
    await setupEdgeScope()
    show()
    bridgeHost = document.createElement('div')
    bridgeHost.className = 'tl-content'
    document.body.appendChild(bridgeHost)
    await renderBridge()
  })

  afterEach(async () => {
    await unmountBridge()
    bridgeHost?.remove()
    bridgeHost = null
    teardownEdgeScope()
  })

  it('B3 退出冻结即取消，内部豁免和解冻不复活', async () => {
    const trace = trackFocusin()
    // 格 a：quit 用户持续冻结上升沿（内部豁免域置位同样通知）——解冻不复活
    {
      const id = await armedB()
      await act(async () => {
        runQuitInternal(() => setQuitClosing(true)) // 内部收口域置位——广播仍达（C4 上升沿）
      })
      await settleB(id)
      expect(taOfB(id)).not.toBeNull() // 真回执后笔记照常回挂
      expect(document.activeElement).not.toBe(taOfB(id)) // 冻结期取消：不抢焦
      await act(async () => {
        setQuitClosing(false)
        await storeState().save() // 解冻后的新结算——不复活
      })
      expect(document.activeElement).not.toBe(taOfB(id))
    }
    trace.stop()
  })

  it('B3 对照：reader 通知仍到、只退订笔记订阅', async () => {
    let readerCalls = 0
    const unsubReader = subscribeReaderCommandState('paper-b3', () => {
      readerCalls += 1
    })
    expect(readerCalls).toBe(1) // 订阅即失效一次（reader 合同——不回退）
    const id = await armedB() // 笔记订阅随武装登记
    await act(async () => {
      setQuitClosing(true)
    })
    expect(readerCalls).toBe(2) // 上升沿：reader 通知仍到（笔记订阅并存）
    await settleB(id) // 真回执后笔记消费/退订（teardown）
    await act(async () => {
      setQuitClosing(false)
    })
    expect(readerCalls).toBe(3) // 下降沿：reader 监听未被笔记退订注销（多订阅合约）
    expect(taOfB(id)).not.toBeNull()
    expect(document.activeElement).not.toBe(taOfB(id))
    unsubReader()
    await act(async () => {
      setQuitClosing(true)
    })
    expect(readerCalls).toBe(3) // reader 自身退订后不再通知
    await act(async () => {
      setQuitClosing(false)
    })
  })

  it('B4 只有子编辑器的创建 saving 让位可保留，父卸载或焦点主动外移不保留自动复焦许可', async () => {
    // 格 a1：父卸载（W 相位——drain 在途、holdMain 扣住原创建）
    {
      const id = await armedB()
      await unmountBridge()
      await settleB(id)
      expect(document.querySelector('.tl-note')).toBeNull() // 父销毁零残留（hook 随卸载清许可）
    }
    // 格 a2：父卸载（A 相位——本笔创建已成功、后续编辑未决）。真桥在途闸禁止先扣前件
    // 再接纳创建，故按真实可达次序先让创建落库，再扣住旧笔记编辑；原业务断言不变。
    await remountBridge()
    {
      seedNote('fn-0', '基线')
      await act(async () => { show() })
      const id = await createB()
      await act(async () => {
        await expect(storeState().awaitForwardWrite()).resolves.toBe(true)
      })
      await vi.waitFor(() => {
        expect(dbNote(id)).not.toBeNull() // 本笔创建真实成功
        expect(storeState().forwardWrite).toBeNull() // 创建链已终局，后续编辑可真实入链
        expect(storeState().flushing).toBe(false)
        expect(storeState().saveStatus).toBe('clean')
      })
      await drain()
      expect(taOfB(id)).not.toBeNull()
      holdMain()
      await act(async () => {
        runWithNoteWriteSource({ source: 'user' }, () => {
          storeState().updateFloatingNote('fn-0', { content: '前件' })
        })
      })
      await vi.waitFor(() => expect(forwardSubmits().at(-1)).toMatchObject({
        command: 'floating-note-edit', forward: { noteId: 'fn-0' }
      })) // 后件真实到达 main 且按原笔记 id 扣住
      await unmountBridge()
      releaseMain()
      await vi.waitFor(() => expect(dbNote('fn-0')).toMatchObject({ content: '前件' }))
      await drain()
      expect(document.querySelector('.tl-note')).toBeNull() // A 相位父卸载同样不可保留
    }
    // 格 b：离开笔记再回到 body，回执到达时外部控件已不持焦，仍不得自动夺焦。
    await remountBridge()
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    try {
      const id = await armedB()
      await act(async () => { outside.focus() })
      expect(document.activeElement === outside).toBe(true)
      expect(taOfB(id) === null).toBe(true)
      await act(async () => { outside.blur() })
      await settleB(id)
      expect(taOfB(id) !== null).toBe(true)
      expect(document.activeElement === taOfB(id)).toBe(false)
    } finally {
      outside.remove()
    }
  })

  it('B1 删除、同 id 重开不复活旧请求（错回显改 id 面随真桥退役——登记转实现审核）', async () => {
    const facts: NoteCreateFact[] = []
    const unsub = subscribeNoteCreateFact((f) => facts.push(f))
    // 格 a：右键删除（真实删除菜单）——行消失沿（C3）与编辑 id 失效边界（C5）各自清 K。
    // [前提适配·申报 5 族] 空稿右键=commitActiveEdit 先回收（remove 在先）且回收的
    // saving 窗随 S1① 关菜单（「删除菜单已开」窗不可观察）——预置正文并 blur 收口
    // （收口 edit 结算、行保持）后再右键：无在途写窗=菜单可观察
    const id = await createB()
    await drain()
    expect(taOfB(id)).not.toBeNull() // 创建结算：编辑器回挂在座
    await act(async () => {
      typeInto(taOfB(id)!, '删除正文')
    })
    await act(async () => {
      taOfB(id)!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) // 收口=会话关闭（正文 edit 意图结算——jsdom 无默认焦点链，React onBlur 委托源=focusout）
    })
    await drain()
    expect(dbNote(id)).toMatchObject({ content: '删除正文' }) // 正文落库（行保持）
    await act(async () => {
      noteElOf(id)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 150, clientY: 150 }))
    })
    await act(async () => {
      const item = [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent === '删除笔记')
      if (item === undefined) throw new Error('删除菜单项不存在')
      item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    await drain()
    expect(storeState().floatingNotes.some((n) => n.id === id)).toBe(false) // 行消失沿
    expect(dbNote(id)).toBeNull() // 删除真写落库
    expect(storeState().queue).toHaveLength(0)
    expect(storeState().saveStatus).toBe('clean')
    expect(taOfB(id)).toBeNull() // 收口：会话已关（编辑器不再在场）
    expect(document.activeElement).not.toBeInstanceOf(HTMLTextAreaElement) // 删除沿清 K：结算不重开
    // 格 b（错回显改 id）：真桥回执恒携真实 saved.id——id 错配不可达，登记转实现审核
    // 格 c：结算后同 id 重开——重复结算在 Ø 为 no-op，重开+新结算不补交付
    const creationSuccesses = (): number =>
      facts.filter((f) => f.type === 'success' && f.action !== null && (f.action as { isNew?: boolean }).isNew === true).length
    const beforeC = creationSuccesses() // 格 a 创建交付已计入——本格按增量断言
    const id2 = await armedB()
    releaseMain()
    await vi.waitFor(() => expect(dbNote(id2)).not.toBeNull()) // 首结算真落库
    expect(creationSuccesses()).toBe(beforeC + 1) // 首结算唯一创建交付段（资格正证）
    await act(async () => {
      typeInto(taOfB(id2)!, '重开稿')
      taOfB(id2)!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) // 收口（正文 edit 意图结算）
    })
    await drain()
    await act(async () => {
      const row = noteElOf(id2)
      if (row === null) throw new Error('重开前提失效：行不在场') // 收口结算异步窗防竞态
      row.querySelector('.tl-note-text')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 })) // 同 id 重开
    })
    await act(async () => {
      void storeState().save() // 新结算（K 已 Ø）
    })
    await drain()
    expect(creationSuccesses()).toBe(beforeC + 1) // 旧请求不复活（零补交付）
    expect(addSubmitCount()).toBe(2) // 零第二次创建提交（格 a 创建 1＋本格创建 1）
    unsub()
  })

  it('B2 切图返回、同图 discardSession 与在途窗各自处理迟到回执（课题链世界）', async () => {
    // 格 a：切图 A→B→A——folderId 沿判废，迟到回执只回填行不还焦
    {
      const id = await armedB()
      await act(async () => {
        storeState().setFolder(FOLDER_B) // 直调不过门（申报 3 先例）——离场 flushFirst 派发，门闩仍扣原请求
      })
      await drain()
      await act(async () => {
        storeState().setFolder(FOLDER)
      })
      await drain()
      expect(noteElOf(id)).not.toBeNull() // 笔记行随 A 会话回投（乐观行驻留）
      releaseMain()
      await vi.waitFor(() => expect(dbNote(id)).not.toBeNull()) // 迟到回执只回填行（真落库）
      await vi.waitFor(() => expect(document.querySelector('.tl-note textarea')).toBeNull()) // 会话按切图收口关闭（既有语义）＝不还焦承载（行离场复位——异步窗）
      expect(addSubmitCount()).toBe(1)
    }
    // 格 b（同图 discardSession 新代际）/格 c（新序号取代旧请求）两 facet 随统一历史退役＝登记申报：
    // b：discardSession 图态保留（floatingNotes 显式沿承）＋扣住写照常落库（写不丢）——
    // 「迟到回执零回显」判废=回显代际门（isolation 套件覆盖）；c：在途写=交互闸关
    // （INV-149——「在途窗接纳创建」不可达，F7 换轨申报同族，交付面归 use-topic 套件承载）。
  })
})
