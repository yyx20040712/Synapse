// @vitest-environment jsdom
/**
 * [F-NOTEFOCUS-01] 创建复焦的一次性消费单测（P2 提交② NOTEFOCUS——计划 §4 F 组）。
 * [W12-E2 02c-tail] 世界迁移（计划 §4 总则「仅在去门直接打破时补真实依赖」）：
 * 菜单创建=用户语境→课题链（02c 翻转后唯一路由）——世界件=w9-edge-scope-fixture
 * （真库/真协调器/桥桩；w9-floating 同款装配）。观察点迁到提交回执后（隔离链
 * 事实 NOTE_CHAIN_BASE 命名空间/桥 submit 记录/真实 DB 行），与 w9-floating 先例
 * 同口径。[G1 INV-201 R1] 创建退出通用交接器：原 K 在同链 clean 且 F/
 * forwardWrite 已清时同步 flush 开框，随后 consume 对真实 textarea 交付一次
 * focus({preventScroll:true})；真组件格记录调用参数与调用时 store 标量。外控件
 * 得焦只把同一记录降级为仅开框，回 body 不恢复焦点资格。旧事实链与直接 hook
 * 合约保留，真库/真协调器/桥桩装配不变。
 * 红绿纪律保留：新格先以现实现取红，再由实现转绿；负格如需变异验证，按
 * cp 备份→变异→核红→cp 还原→diff 空执行（禁 git checkout）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  dbNote,
  failNextSubmit,
  forwardSubmits,
  holdMain,
  rejectNextSubmit,
  releaseMain,
  seedNote,
  setupEdgeScope,
  show,
  snap,
  teardownEdgeScope
} from './w9-edge-scope-fixture'
import { runQuitFlush } from '../../../src/renderer/app/quit-flush'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { runWithNoteWriteSource } from '../../../src/renderer/features/lineage/lineage-note-draft-identity'
import { subscribeNoteCreateFact, type NoteCreateFact } from '../../../src/renderer/features/lineage/note-create-write-receipt'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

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

const storeState = (): ReturnType<typeof useLineageStore.getState> => useLineageStore.getState()
const taOf = (id: string): HTMLTextAreaElement | null =>
  host.querySelector<HTMLTextAreaElement>(`.tl-note[data-note-id="${id}"] textarea`)
const noteRow = (id: string): boolean => storeState().floatingNotes.some((n) => n.id === id)
const addSubmitCount = (): number => forwardSubmits().filter((s) => s.command === 'floating-note-add').length
/** 隔离链事实（NOTE_CHAIN_BASE 命名空间——B8 链的 chain-settled 广播不冒领） */
const noteFacts = (facts: NoteCreateFact[]): NoteCreateFact[] =>
  facts.filter((f) => f.action !== null || f.chainId >= 10_000_000)

/** 菜单创建（真实交互路径——用户语境入课题链）；返回创建 id。
 *  不在此处断言 textarea：航段让位窗在链起步即启（hold 前置时首帧渲染已在窗内
 *  ——探针实测），编辑器在场断言按各格流程位放置（无 hold 流程结算后回挂） */
async function createViaMenu(): Promise<string> {
  await act(async () => {
    host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 600 }))
  })
  await act(async () => {
    document.querySelector('[data-testid="note-anchor-menu"]')!.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click()
  })
  const id = storeState().floatingNotes.at(-1)!.id
  expect(id).toBeTruthy() // 接纳段乐观投影=创建在册
  return id
}

const typeText = async (ta: HTMLTextAreaElement, value: string): Promise<void> => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** 已武装的创建窗：桥桩扣住创建提交回执（已派发未获终态——链让位窗保持）。
 *  Q→W 关联（drain-start 事实）在派发前发布——武装返回时已在内。 */
async function armedCreation(): Promise<string> {
  holdMain()
  const id = await createViaMenu()
  expect(forwardSubmits()).toHaveLength(1) // 扣住的是本创建的原提交（桥记录）
  expect(forwardSubmits()[0]).toMatchObject({ command: 'floating-note-add' })
  await vi.waitFor(() => expect(taOf(id)).toBeNull()) // 预期 saving 让位（链航段窗——与旧 C2 窗同面）
  expect(storeState().flushing).toBe(true)
  return id
}

describe('创建复焦的一次性消费', () => {
  it('G1-R1 创建结算同步开框后只对本人复焦一次，且 F 与待命令已清', async () => {
    const id = await armedCreation()
    const calls: Array<{ noteId: string | null; options: FocusOptions | undefined; flushing: boolean; pending: boolean }> = []
    const original = HTMLTextAreaElement.prototype.focus
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, 'focus').mockImplementation(function (this: HTMLTextAreaElement, options?: FocusOptions): void {
      calls.push({
        noteId: this.closest('.tl-note')?.getAttribute('data-note-id') ?? null,
        options,
        flushing: storeState().flushing,
        pending: storeState().forwardWrite !== null
      })
      original.call(this, options)
    })
    try {
      releaseMain()
      await vi.waitFor(() => expect(dbNote(id)).not.toBeNull())
      await vi.waitFor(() => expect(taOf(id)).not.toBeNull())
      const own = calls.filter((call) => call.noteId === id)
      expect(own).toHaveLength(1)
      expect(own[0]).toEqual({ noteId: id, options: { preventScroll: true }, flushing: false, pending: false })
      expect(document.activeElement === taOf(id)).toBe(true)
      expect(addSubmitCount()).toBe(1)
    } finally {
      focus.mockRestore()
    }
  })

  it('N5 退出排空已排在创建后，取消退出后本人结算仍能开框但不能夺焦', async () => {
    const id = await armedCreation()
    const queued = vi.spyOn(lineageRegistry.entry(storeState().folderId)!.lane, 'save')
    const atReceipt: boolean[] = []
    const unsubscribe = subscribeNoteCreateFact((fact) => {
      if (fact.type === 'chain-settled' && fact.chainId >= 10_000_000) atReceipt.push(storeState().flushing)
    })
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, 'focus')
    let focused = 0
    act(() => setQuitClosing(true))
    const close = runQuitFlush()
    try {
      await vi.waitFor(() => expect(queued).toHaveBeenCalledTimes(1))
      expect(taOf(id) === null).toBe(true)
    } finally {
      await act(async () => {
        setQuitClosing(false)
        releaseMain()
        await close
      })
      unsubscribe()
      queued.mockRestore()
      focused = focus.mock.calls.length
      focus.mockRestore()
    }
    expect(atReceipt).toEqual([false])
    expect(focused).toBe(0)
    expect(taOf(id)?.value).toBe('')
    expect(document.activeElement === taOf(id)).toBe(false)
    expect(dbNote(id)?.content).toBe('')
    expect(addSubmitCount()).toBe(1)
  })

  it('G1-R1 外控件得焦再回 body 仍同步开框，且目标 textarea 零夺焦', async () => {
    const id = await armedCreation()
    const focusedIds: Array<string | null> = []
    const original = HTMLTextAreaElement.prototype.focus
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, 'focus').mockImplementation(function (this: HTMLTextAreaElement, options?: FocusOptions): void {
      focusedIds.push(this.closest('.tl-note')?.getAttribute('data-note-id') ?? null)
      original.call(this, options)
    })
    const external = document.createElement('button')
    document.body.appendChild(external)
    try {
      await act(async () => { external.focus() })
      await act(async () => { external.blur() })
      releaseMain()
      await vi.waitFor(() => expect(dbNote(id)).not.toBeNull())
      await vi.waitFor(() => expect(taOf(id)).not.toBeNull())
      expect(focusedIds.filter((noteId) => noteId === id)).toHaveLength(0)
      expect(document.activeElement === document.body).toBe(true)
      expect(addSubmitCount()).toBe(1)
    } finally {
      focus.mockRestore()
      external.remove()
    }
  })

  it('F1 创建提交结算后只在同号交付段交付许可（事实链恰一组、编辑器回挂在座）', async () => {
    const facts: NoteCreateFact[] = []
    const unsub = subscribeNoteCreateFact((f) => facts.push(f))
    const id = await armedCreation()
    expect(noteFacts(facts).map((f) => f.type)).toEqual(['drain-start']) // 回执前仅 Q→W 关联（零交付事实）
    releaseMain()
    await vi.waitFor(() => expect(dbNote(id)).not.toBeNull()) // 真实落库（交付完成）
    unsub()
    const delivered = noteFacts(facts)
    expect(delivered.map((f) => f.type)).toEqual(['drain-start', 'success', 'chain-settled']) // 同动作引用→真实写回 id→链终态（许可唯一交付段）
    expect(delivered.find((f) => f.type === 'success')!.savedId).toBe(id)
    expect(delivered.find((f) => f.type === 'chain-settled')!.settled).toBe('clean')
    const taAfter = taOf(id)
    expect(taAfter).not.toBeNull() // 编辑器随航段结束回挂在座
    expect(noteRow(id)).toBe(true)
    expect(addSubmitCount()).toBe(1) // 零二次创建提交（许可不复活意图）
  })

  it.each([
    ['外按钮得焦', 'button'],
    ['另一笔记容器内可聚焦得焦', 'other-note'],
    ['不可聚焦目标不算移焦（结算照常交付）', 'inert']
  ] as const)('F2 %s：relatedTarget/activeElement 判别（链照常结算零冒领）', async (_label, kind) => {
    seedNote('fn-0', '基线')
    await act(async () => { show() })
    const facts: NoteCreateFact[] = []
    const unsub = subscribeNoteCreateFact((f) => facts.push(f))
    const id = await armedCreation()
    const external = document.createElement('button')
    document.body.appendChild(external)
    await act(async () => {
      if (kind === 'button') {
        external.focus() // 航段窗 focusin 到容器外可聚焦控件（C1）
      } else if (kind === 'other-note') {
        const other = host.querySelector<HTMLElement>('.tl-note[data-note-id="fn-0"] .tl-note-text')!
        other.setAttribute('tabindex', '0') // 另一笔记容器内可聚焦控件（容器外）
        other.focus()
      } else {
        // 不可聚焦目标（内容层）——不构成外移证明（负判据：不吞普通 focusin）
        host.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      }
    })
    releaseMain()
    await vi.waitFor(() => expect(dbNote(id)).not.toBeNull()) // 链照常结算落库（取消/保留只作用于许可，不劫持写链）
    unsub()
    expect(noteFacts(facts).map((f) => f.type)).toEqual(['drain-start', 'success', 'chain-settled']) // 事实链完整（判别面不吞交付）
    expect(noteRow(id)).toBe(true)
    expect(taOf(id)).not.toBeNull() // 成功回挂保留；外移焦点只取消自动聚焦
    if (kind === 'inert') expect(document.activeElement).toBe(taOf(id))
    else expect(document.activeElement).not.toBe(taOf(id))
    expect(addSubmitCount()).toBe(1)
    external.remove()
  })

  it('F3 缺席窗外控件得焦后即使回到 body 也不复活许可（零第二次交付事实）', async () => {
    const facts: NoteCreateFact[] = []
    const unsub = subscribeNoteCreateFact((f) => facts.push(f))
    const id = await armedCreation()
    const external = document.createElement('button')
    document.body.appendChild(external)
    await act(async () => {
      external.focus() // C1 取消（外控件得焦）
    })
    await act(async () => {
      external.blur() // 焦点回 body——取消不可逆（解冻/回归不复活）
    })
    releaseMain()
    await vi.waitFor(() => expect(dbNote(id)).not.toBeNull())
    unsub()
    expect(noteFacts(facts).map((f) => f.type)).toEqual(['drain-start', 'success', 'chain-settled']) // 链终态唯一交付段
    expect(noteRow(id)).toBe(true)
    expect(taOf(id)).not.toBeNull() // 回挂不取消；回到 body 也不复活自动聚焦
    expect(document.activeElement).not.toBe(taOf(id))
    expect(addSubmitCount()).toBe(1) // 回归 body 不复活意图（零第二次 add 提交）
    external.remove()
  })

  it.each([
    ['纯滚动不取消（不监听 scroll）', 'scroll'],
    ['无关写先派发不改 K（本创建随后正常交付）', 'unrelated'],
    ['链航段让位窗保留至结算（同号交付）', 'keep'],
    ['迟到旧节点 blur 不接手', 'late-blur']
  ] as const)('F4 %s', async (_label, kind) => {
    if (kind === 'unrelated') seedNote('fn-0', '基线')
    await act(async () => { show() })
    const facts: NoteCreateFact[] = []
    const unsub = subscribeNoteCreateFact((f) => facts.push(f))
    let id: string
    if (kind === 'unrelated') {
      // 先入一笔无关写（他笔记 content 更新——低层直调=B8 队列既有面；创建链的
      // drain 先排空它，不影响本创建的提交与交付）
      await act(async () => {
        storeState().updateFloatingNote('fn-0', { content: '无关改' })
      })
      id = await armedCreation()
    } else {
      id = await armedCreation()
    }
    if (kind === 'scroll') {
      await act(async () => {
        host.dispatchEvent(new Event('scroll')) // C6：滚轮/滚动位置变化不取消
      })
    }
    releaseMain()
    await vi.waitFor(() => expect(dbNote(id)).not.toBeNull())
    if (kind === 'late-blur') {
      const stale = document.createElement('textarea') // 脱树旧节点替身（迟到 blur 无 React 处理器）
      document.body.appendChild(stale)
      await act(async () => {
        stale.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      })
      await act(async () => {
        await useLineageStore.getState().save() // 再一轮链结算：K 已清——无补交付
      })
      expect(addSubmitCount()).toBe(1) // 迟到事件零补发
      stale.remove()
    }
    unsub()
    // 交付链恰一组（无关写的 B8 排队事实不冒领——按创建动作 isNew 引用过滤）
    const creation = noteFacts(facts).filter((f) => f.action !== null && (f.action as { isNew?: boolean }).isNew === true)
    expect(creation.map((f) => f.type)).toEqual(['drain-start', 'success'])
    expect(noteFacts(facts).filter((f) => f.action === null && f.chainId >= 10_000_000).map((f) => f.type)).toEqual(['chain-settled'])
    expect(noteRow(id)).toBe(true)
    expect(taOf(id)).not.toBeNull() // 编辑器回挂在座
  })

  // [G1 新裁决] 创建未确认与创建失败都只保留原位置只读行；失败不自动开框、不补焦，
  // 禁止编辑/回收，亦不借重写绕过原号核账。显式重试由保存错误行另行承载。
  it('F5 创建系统型失败：同位置只读、零重写零回收、真实原因与历史保持且不补焦', async () => {
    const facts: NoteCreateFact[] = []
    const unsub = subscribeNoteCreateFact((f) => facts.push(f))
    failNextSubmit()
    const id = await createViaMenu()
    await vi.waitFor(() => expect(storeState().lastWriteError).toBe('Error: transport down'))
    const row = host.querySelector<HTMLElement>(`.tl-note[data-note-id="${id}"]`)!
    const position = { left: row.style.left, top: row.style.top }
    const external = document.createElement('button')
    document.body.appendChild(external)
    await act(async () => { external.focus() })
    expect(taOf(id)).toBeNull() // 创建失败不自动开框；原位置行仍可复制展示
    expect(row.querySelector('.tl-note-text')!.textContent).toBe('')
    const history = snap()
    const failureFacts = noteFacts(facts)
    expect(failureFacts.some((f) => f.type === 'failure')).toBe(true)
    expect(failureFacts.some((f) => f.type === 'success')).toBe(false)
    expect(dbNote(id)).toBeNull()
    await act(async () => {
      row.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
    })
    expect(taOf(id)).toBeNull() // 失败行禁止编辑
    expect(document.querySelector('[data-testid="note-anchor-menu"]')).toBeNull() // 禁止回收/新操作
    expect(forwardSubmits()).toHaveLength(1)
    expect(dbNote(id)).toBeNull()
    expect(storeState().lastWriteError).toBe('Error: transport down')
    expect(snap().past).toEqual(history.past) // 失败及后续手势均不入史
    expect(snap().future).toEqual(history.future)
    expect({ left: row.style.left, top: row.style.top }).toEqual(position)
    expect(document.activeElement).toBe(external) // 失败与重渲染均不补焦
    unsub()
    expect(noteFacts(facts).filter((f) => f.chainId >= 10_000_000)).toHaveLength(2)
    expect(addSubmitCount()).toBe(1)
    external.remove()
  })

  // [G1 新裁决] 前驱失败后同图禁止新操作：不再先绕过前错创建，再用缺行 edit
  // 制造第二次冲突。组件菜单门与真实 store 写门分别锁同一义务。
  it('F6 前驱终局拒绝后组件与真实 store 双闸：零创建、零改写、历史与焦点不动', async () => {
    seedNote('fn-9', '前驱')
    await act(async () => { show() })
    rejectNextSubmit()
    await act(async () => {
      runWithNoteWriteSource({ source: 'user' }, () => {
        storeState().updateFloatingNote('fn-9', { content: '队前改' })
      })
    })
    await vi.waitFor(() => expect(storeState().lastWriteError).toBe('注入终局拒绝'))
    const history = snap()
    const beforeNotes = storeState().floatingNotes.map((n) => n.id)
    const external = document.createElement('button')
    document.body.appendChild(external)
    await act(async () => {
      external.focus()
      host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 600 }))
    })
    expect(document.querySelector('[data-testid="note-anchor-menu"]')).toBeNull() // 组件闸
    await act(async () => {
      runWithNoteWriteSource({ source: 'user' }, () => storeState().addFloatingNote(20, 30, ''))
      runWithNoteWriteSource({ source: 'user' }, () => storeState().updateFloatingNote('fn-9', { content: '绕过前错' }))
    })
    expect(storeState().floatingNotes.map((n) => n.id)).toEqual(beforeNotes) // 真实 store 闸
    expect(forwardSubmits().map((s) => s.command)).toEqual(['floating-note-edit'])
    expect(dbNote('fn-9')).toMatchObject({ content: '前驱' })
    expect(storeState().lastWriteError).toBe('注入终局拒绝')
    expect(snap().past).toEqual(history.past)
    expect(snap().future).toEqual(history.future)
    expect(document.activeElement).toBe(external)
    expect(host.querySelector('textarea')).toBeNull()
    external.remove()
  })

  // [课题链换轨（申报）] 等前驱窗：在途写=交互闸关（INV-149——新交互 saving 闸不变，
  // 菜单不开）——「在途窗接纳创建」不可达；本格承载=闸面如实＋前驱结算后创建照常交付。
  it('F7 前驱在途=交互闸关（新交互不进）；结算后创建交付零第二次提交', async () => {
    seedNote('fn-9', '前驱')
    await act(async () => { show() })
    holdMain() // 前驱在途扣回执——owner 槽占用
    await act(async () => {
      runWithNoteWriteSource({ source: 'user' }, () => {
        storeState().updateFloatingNote('fn-9', { content: '队前改' })
      })
    })
    await vi.waitFor(() => expect(forwardSubmits()).toHaveLength(1)) // 前驱已派发（被扣）
    await act(async () => {
      host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 600 }))
    })
    expect(document.querySelector('[data-testid="note-anchor-menu"]')).toBeNull() // 在途窗交互闸关（菜单不启——INV-149）
    releaseMain() // 前驱结算
    await vi.waitFor(() => expect(dbNote('fn-9')).toMatchObject({ content: '队前改' })) // 前驱落库
    const id = await createViaMenu() // 链空后创建照常交付
    await vi.waitFor(() => expect(dbNote(id)).not.toBeNull())
    expect(storeState().lastWriteError).toBeNull()
    expect(forwardSubmits().map((x) => x.command)).toEqual(['floating-note-edit', 'floating-note-add']) // 序如实：前驱 edit→本创建 add
  })

  // [P2 返工 W1→课题链换轨] C1 blur 双判据=逻辑或（B6 §5.1）：relatedTarget 与紧随
  // activeElement 独立判别取或。课题链下 blur 收口=会话关闭+定案值重派（无 flushing
  // 早退窗——旧「armed＋编辑器在座」前提随自动派发退役）；本格承载=双组合判别不炸
  // 收口路径＋定案值落库＋零许可交付（activeElement 以 defineProperty 注入——jsdom
  // 无默认焦点链，受控输入注入不触产品路径）。
  it.each([
    ['relatedTarget=body+activeElement=外控件（fallback 漏格）', 'body-ext'],
    ['relatedTarget=外控件+activeElement=body（或的第一腿）', 'ext-body']
  ] as const)('F2b blur 双判据逻辑或：%s→收口定案值落库零交付', async (_label, kind) => {
    const id = await createViaMenu() // 无 hold：创建结算、编辑器回挂（收口路径前提）
    const ta = taOf(id)!
    expect(ta).not.toBeNull()
    await typeText(ta, '甲') // 预置正文——blur 收口=edit 意图（空稿会走回收）
    await act(async () => {
      ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' })) // 定案值=组词前值「甲」
    })
    const external = document.createElement('button')
    document.body.appendChild(external)
    const active = kind === 'body-ext' ? external : document.body
    const related = kind === 'body-ext' ? document.body : external
    Object.defineProperty(document, 'activeElement', { configurable: true, get: () => active })
    await act(async () => {
      ta.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: related }))
    })
    delete (document as unknown as { activeElement?: unknown }).activeElement
    await vi.waitFor(() => expect(dbNote(id)).toMatchObject({ content: '甲' })) // 定案值落库（行在座）
    expect(addSubmitCount()).toBe(1) // 收口=edit 意图（零第二次 add 提交）
    expect(forwardSubmits().some((s) => s.command === 'floating-note-edit')).toBe(true) // blur 收口真实重派
    expect(taOf(id)).toBeNull() // blur 收口=会话关闭（课题链无 flushing 早退窗）
    external.remove()
  })
})
