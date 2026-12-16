/**
 * [B5-E13／F-KEEPOPN-01] 真机探针组（W12-E3 02a 中性拆件——自 lineage-notes.spec
 * 逐字迁驻，行为注释随代码迁移；宿主行数锁内承接 #22-26 J/S 迁移增量）。
 * 设计稿 §8.3、§12 B5-E13；INV-190 机检：页内 MutationObserver 逐提交采样＋焦点
 * 事件表，探针先于创建安装。N5＝自身 idle 提交的 saving 窗内 textarea 是同一 DOM
 * 节点、未被移除、全程聚焦，续写不丢，真实正文落库；N6＝R3 负对照——其他写
 * （创建写自身）触发的 saving 窗编辑器照旧让位卸载、落定后回挂。
 */
import { expect, type Page } from '@playwright/test'

/** [B5-E13／F-KEEPOPN-01] 真机探针的一行＝一次 DOM 提交之后的采样 */
export interface NoteProbeCommit {
  /** performance.now()（ms）——该提交的 MutationObserver 回调时刻 */
  t: number
  /** 提交后 saving spinner 在场 */
  on: boolean
  /** saving 沿：本提交使 spinner 出现＝'on'、消失＝'off'（saving 窗的起止提交）；其余 null */
  edge: 'on' | 'off' | null
  /** 提交后在场编辑器的挂载序号（0＝无编辑器） */
  m: number
  /** 提交后 document.activeElement＝在场编辑器 */
  f: boolean
  /** 本提交内编辑器节点的卸载／挂载次数 */
  rem: number
  add: number
}

/** 探针状态（页内 window.__e13NoteProbe.state——JSON 可序列化，断言与失败诊断共用） */
export interface NoteProbeState {
  commits: NoteProbeCommit[]
  /** textarea 的 blur／focus 事件（时刻＋发出事件的节点序号） */
  focus: Array<{ t: number; k: 'blur' | 'focus'; m: number }>
  /** 正文写入时刻（与输入事件同一段脚本——自身 idle 提交段的起点）；null＝尚未输入 */
  typedAt: number | null
  /** 正文写入时在场编辑器的挂载序号 */
  typedMount: number
}

/**
 * [B5-E13／F-KEEPOPN-01，设计稿 §8.3] 页内探针：每个 DOM 提交后记一行采样，另记 textarea 焦点事件。
 * - saving 的观测锚＝保存钮内的 spinner（LineageSaveButton 在 saving 态渲染；判据 inflight 在场与
 *   LineageFloatingNotes 的 saving 同源）。spinner 的挂与卸各是一次 DOM 提交，MutationObserver 在
 *   提交后采样——窗再短也留痕，不以固定 sleep 或轮询猜窗。
 * - 一行＝一次提交之后的状态，不跨来源比时间戳：R3 让位时 blur、卸载、spinner 出现同属一次提交，
 *   事件先后取决于采样方式；「提交后编辑器是否在场、是否聚焦」才是可直接判读的事实。
 * - 编辑器节点身份＝挂载序号，同时写成测试属性 data-e13-mount（输入前已在节点上）。
 * - 焦点流失只有两条路：textarea 收到 blur，或节点被移除。两条都在表里，所以「零 blur＋零卸载＋
 *   saving 在场的每个提交后都聚焦」等价于「saving 窗内全程同一节点聚焦」。
 * 须先于创建笔记安装：创建写自身的落库窗（N6 的 R3 面）也在表里。
 */
function installNoteProbeInPage(): void {
  type ProbeApi = { state: NoteProbeState; type(ta: HTMLTextAreaElement, text: string): boolean }
  const g = window as unknown as { __e13NoteProbe?: ProbeApi }
  const isEditor = (n: Node): n is HTMLTextAreaElement =>
    n instanceof HTMLTextAreaElement && n.classList.contains('tl-note-input')
  const spinnerOn = (): boolean => document.querySelector('[data-testid="lineage-save-btn"] .spinner') !== null
  if (document.querySelector('[data-testid="lineage-save-btn"]') === null) {
    throw new Error('保存钮不在场——探针没有 saving 观测锚')
  }
  const state: NoteProbeState = { commits: [], focus: [], typedAt: null, typedMount: 0 }
  let saving = spinnerOn()
  let mount = 0
  let cur: HTMLTextAreaElement | null = null
  let gone = false // 当前编辑器节点已离树
  const present = (): boolean => cur !== null && !gone
  const take = (ta: HTMLTextAreaElement): void => {
    cur = ta
    gone = false
    mount += 1
    const id = mount
    ta.setAttribute('data-e13-mount', String(id)) // 测试属性：节点身份在 DOM 可见
    for (const k of ['blur', 'focus'] as const) {
      ta.addEventListener(k, () => state.focus.push({ t: performance.now(), k, m: id }))
    }
  }
  new MutationObserver((records) => {
    let rem = 0
    let add = 0
    for (const r of records) {
      for (const n of r.removedNodes) {
        if (present() && (n === cur || (n instanceof Element && n.contains(cur)))) {
          gone = true
          rem += 1
        }
      }
      for (const n of r.addedNodes) {
        // 两种挂载形态：既有笔记内 textarea↔正文互换（直接挂载）；创建时随整段 .tl-note 子树插入（随祖先挂载）
        if (isEditor(n)) {
          take(n)
          add += 1
        } else if (n instanceof Element) {
          for (const ta of n.querySelectorAll<HTMLTextAreaElement>('textarea.tl-note-input')) {
            take(ta)
            add += 1
          }
        }
      }
    }
    if (cur !== null && !gone && !cur.isConnected) {
      gone = true // 随祖先整段卸载（记录里没有直接移除项）
      rem += 1
    }
    const on = spinnerOn()
    const edge = on === saving ? null : on ? 'on' : 'off'
    saving = on
    state.commits.push({
      t: performance.now(),
      on,
      edge,
      m: present() ? mount : 0,
      f: present() && document.activeElement === cur,
      rem,
      add
    })
  }).observe(document.body, { childList: true, subtree: true })
  g.__e13NoteProbe = {
    state,
    type(ta, text) {
      // 前置守卫：目标＝在场编辑器且持有焦点（N5 断言的是「聚焦中的编辑器跨自身 saving 窗不失焦」）
      if (!present() || ta !== cur || document.activeElement !== ta) return false
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      if (setValue === undefined) throw new Error('textarea value setter 缺席')
      state.typedAt = performance.now()
      state.typedMount = mount
      setValue.call(ta, text) // 原生 value setter＋input 事件＝React onChange 消费面
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    }
  }
}

export const installNoteProbe = (win: Page): Promise<void> => win.evaluate(installNoteProbeInPage)

/** 探针表快照 */
export const probeState = (win: Page): Promise<NoteProbeState> =>
  win.evaluate(() => {
    const probe = (window as unknown as { __e13NoteProbe?: { state: NoteProbeState } }).__e13NoteProbe
    if (probe === undefined) throw new Error('探针未安装')
    return probe.state
  })

/**
 * 程序化输入正文（写入时刻记入探针——其后的 saving 窗都属自身 idle 提交段）。
 * false＝目标不是在场且聚焦的编辑器，未写入。
 */
export const typeInEditor = (win: Page, text: string): Promise<boolean> =>
  win.locator('textarea.tl-note-input').evaluate((el, value) => {
    const probe = (window as unknown as { __e13NoteProbe?: { type(ta: HTMLTextAreaElement, text: string): boolean } }).__e13NoteProbe
    if (probe === undefined) throw new Error('探针未安装')
    return probe.type(el as HTMLTextAreaElement, value)
  }, text)

/**
 * 真实点击聚焦编辑器后输入。慢机上创建写可能先于输入落库：它的 saving 窗按 R3 让位重挂编辑器（焦点
 * 随之丢失），点击与输入之间撞上这一窗时输入落空——重点一次即落在回挂节点上，此后再无在途计时器。
 */
export async function focusAndType(win: Page, text: string): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    await win.locator('textarea.tl-note-input').click()
    if (await typeInEditor(win, text)) return
  }
  throw new Error('编辑器三次点击聚焦后输入仍落空')
}

/** 在场编辑器现状：挂载序号（测试属性）＋是否持有焦点 */
export const editorLive = (win: Page): Promise<{ mount: string | null; focused: boolean } | null> =>
  win.evaluate(() => {
    const ta = document.querySelector('textarea.tl-note-input')
    return ta === null ? null : { mount: ta.getAttribute('data-e13-mount'), focused: document.activeElement === ta }
  })

/** typedAt 起（含）的提交行＝自身 idle 提交段（尚未输入＝空段） */
export const ownCommits = (s: NoteProbeState): NoteProbeCommit[] =>
  s.commits.filter((c) => c.t >= (s.typedAt ?? Number.POSITIVE_INFINITY))

/**
 * 自身 saving 窗判据（N5）：已闭合的窗≥closedWindows；段内每个提交后在场编辑器都是输入时的那个
 * textarea 节点，saving 在场的每个提交后它都聚焦；全程零卸载、零重挂、零 blur；现状＝同一节点在场
 * 且聚焦。失败消息带完整探针表。
 */
export async function expectEditorHeld(win: Page, closedWindows: number): Promise<void> {
  const closed = async (): Promise<number> => ownCommits(await probeState(win)).filter((c) => c.edge === 'off').length
  await expect.poll(closed, { timeout: 10_000 }).toBeGreaterThanOrEqual(closedWindows)
  const s = await probeState(win)
  const own = ownCommits(s)
  const table = JSON.stringify(s)
  expect(
    own.filter((c) => c.edge === 'on').length,
    `观察到自身 idle 提交的 saving 窗（spinner 出现）≥${closedWindows}——探针表 ${table}`
  ).toBeGreaterThanOrEqual(closedWindows)
  expect(
    own.reduce((sum, c) => sum + c.rem, 0),
    `saving 窗内 textarea 未被移除（同一 DOM 节点）——探针表 ${table}`
  ).toBe(0)
  expect(own.reduce((sum, c) => sum + c.add, 0), `无卸载后重挂——探针表 ${table}`).toBe(0)
  for (const c of own) {
    expect(c.m, `提交后在场编辑器＝输入时节点（t=${c.t}）——探针表 ${table}`).toBe(s.typedMount)
  }
  for (const c of own.filter((x) => x.on)) {
    expect(c.f, `saving 在场的提交后焦点在编辑器（t=${c.t}）——探针表 ${table}`).toBe(true)
  }
  expect(
    s.focus.filter((e) => e.k === 'blur' && e.t >= (s.typedAt ?? 0)),
    `不失焦（自身 idle 提交段零 blur 事件）——探针表 ${table}`
  ).toHaveLength(0)
  const live = await editorLive(win)
  expect(live, `现状：同一节点在场且聚焦——探针表 ${table}`).toEqual({ mount: String(s.typedMount), focused: true })
}
/**
 * 首个 saving 窗的 R3 判据摘要（N6）。窗＝开启提交到闭合提交（含两端）：
 * 窗前最后一个提交后编辑器在场且聚焦→开启提交把它卸载（让位与 saving 同一次提交）→窗闭合→
 * 其后在场的是新挂载的节点。
 */
export interface FirstWindowVerdict {
  focusedBeforeWindow: boolean
  editorBeforeWindow: number
  /** 开启提交内卸载的编辑器节点数／提交后在场的编辑器序号（0＝无） */
  removedAtOpen: number
  editorAtOpen: number
  removedInWindow: number
  windowClosed: boolean
  /** 窗闭合及其后第一个有编辑器在场的提交里的挂载序号（0＝始终无编辑器） */
  remountMount: number
}
export function firstWindowVerdict(s: NoteProbeState): FirstWindowVerdict | null {
  const open = s.commits.findIndex((c) => c.edge === 'on')
  const openRow = s.commits[open]
  if (open < 0 || openRow === undefined) return null
  const before = s.commits[open - 1]
  const close = s.commits.findIndex((c, i) => i > open && c.edge === 'off')
  const inWindow = s.commits.slice(open, close < 0 ? undefined : close + 1)
  const remount = close < 0 ? undefined : s.commits.slice(close).find((c) => c.m > 0)
  return {
    // 聚焦效应在创建提交的被动效应里执行：先于探针回调则记在 before.f，晚于则落焦点事件表——两处取或
    focusedBeforeWindow:
      before !== undefined &&
      (before.f || s.focus.some((e) => e.k === 'focus' && e.t >= before.t && e.t < openRow.t)),
    editorBeforeWindow: before?.m ?? 0,
    removedAtOpen: openRow.rem,
    editorAtOpen: openRow.m,
    removedInWindow: inWindow.reduce((sum, c) => sum + c.rem, 0),
    windowClosed: close >= 0,
    remountMount: remount?.m ?? 0
  }
}
