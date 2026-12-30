// @vitest-environment jsdom
/**
 * [T3-P2] App 壳渲染锁——38px 顶栏（wordmark 签名+gsearch 居中+caption 三键）
 * +72px 窄轨（下载+四视图）+文献库内课题目录联动。
 * [B5 wave C 2026-11-25——用户裁决：App 底部状态条整删（设计稿外）] 原「26px 状态条
 * 真文本」describe（课题名/篇数/脉络计数/已选/主题名两例）随状态条删除；壳层网格
 * 同步由三行翻两行（形态锁=theme.test.ts）。
 *
 * 设计真相源=docs/design/2026-09-26_theme-trio-final-design.md §1（应用壳全规格）
 * +视觉基准=docs/design/mockups/2026-09-26_v2_theme-light.html 壳层段。
 * 本用例锁结构面（类名/aria/文案/textContent），视觉值面由 theme.test.ts
 * （CSS 文本锁）+e2e shell-rail.spec.ts（真 Chromium rect/computed）承载。
 * mock 配方沿 app-quit-dirty.test.tsx（App 组合根同型）。
 *
 * e2e 断言面兼容性锚：rail 四视图 aria-label（'文献库' 等=各 e2e getByRole
 * name 断言面）与 wordmark 文本 'Synapse'（smoke.spec .wordmark 断言面）。
 * [W12-E3 批01b 中性拆件] R2-SET1 界面缩放、T3-P1 主题接线逐字迁驻
 * app-shell-theme-scale.test.tsx（标题映射不丢）；本件余量承接 F-WS-02
 * dirty 取消格的 T6.2 进入门增量（§6：真实在途在已核 C 上被真门前门拦——
 * 等强承接旧「无凭证先拦」义务；门后手注态段以组合层单点 spy 放行
 * （f6-workspace-fixture——不 mock App/prepare/写）；自然洁净正例恢复真门）。
 * [UI01] Rail 课题钮与独立课题管理页退役、不设兼容，课题管理入口=文献库内目录
 * （WorkspaceDirectory）。入口退役只由「UI01 退役」一题锁定（rail 五钮精确数量+
 * 无课题钮/旧页），其余各题不依赖入口缺席。课题名显示位=.workspace-path 首 span 与
 * .ws-tree-name 全名（rail 短名前 4 字符/兜底「课题」随课题钮退役）；切换链的门、
 * 确认、提示与 IPC 次序沿原断言，点选目标=目录课题行。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubApiEvents, toastStoreSpy } from '../../utils/api-client-mock'
import { HOST_C, stubApi } from './app-shell-api'

// [T6.2 §6 取消段] 组合层单点 spy（f6-workspace-fixture）：默认逐字透传真门并记录
// 真实判定；仅门后手注态段 armF6Admit 放行（自然洁净正例前 disarm 恢复真门）。
vi.mock('../../../src/renderer/app/workspace-entry', async (importOriginal) => {
  const actual = await importOriginal<WorkspaceEntryModule>()
  const { makeF6EntryModule } = await import('./f6-workspace-fixture')
  return makeF6EntryModule(actual)
})

stubApiEvents({
  onExportCorpus: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined),
  // [F-FOLDER-02·A/B] folders.changed 订阅面（mock 代理未覆盖键透传 undefined，
  // 订阅直调即抛；生产面 preload 恒在场）
  onFoldersChanged: vi.fn(() => () => undefined)
})

import { App } from '../../../src/renderer/app/App'
import { TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { installGateBridge } from './folder-gate-bridge'
import { isCurrentFinalized, runTopicGlobalFinalize, resetTopicFinalizeCoordinatorForTests } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { armF6Admit, disarmF6Admit, f6Entry, noticeText, resetF6EntryVerdicts, type WorkspaceEntryModule } from './f6-workspace-fixture'


let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(element: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(element)
  })
}

const flush = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.lineage.graph.mockReset()
  stubApi.library.list.mockReset()
  stubApi.settings.get.mockReset()
  stubApi.settings.set.mockReset()
  stubApi.system.setQuitDirty.mockReset()
  stubApi.system.windowControl.mockReset()
  stubApi.workspaces.list.mockReset()
  stubApi.workspaces.switch.mockReset()
  // App 组合根与 TitleBarControls 直用 window.api/window.apiEvents（非
  // client 门面）——jsdom 下 stub（R2-SH3：windowControl+onWindowState）
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      system: { setQuitDirty: stubApi.system.setQuitDirty, windowControl: stubApi.system.windowControl }
    }
  })
  Object.defineProperty(window, 'apiEvents', {
    configurable: true,
    value: { onWindowState: vi.fn(() => () => undefined) }
  })
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [] } })
  stubApi.library.list.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  // [UI01] 目录夹清单正常回包（主图 3 篇=当前课题样本计数）：课题清单错误面=.ws-tree 直属行，夹目录错误行属 FolderNav 子层
  stubApi.folders.list.mockResolvedValue({ ok: true, data: [{ id: '__main__', name: '主图', position: 0, paperCount: 3 }] })
  stubApi.settings.get.mockResolvedValue({
    ok: true,
    data: { contactEmail: 'a@b.c', theme: 'light', uiScale: 'small' }
  })
  stubApi.system.setQuitDirty.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.system.windowControl.mockResolvedValue({ ok: true, data: { ok: true, maximized: false } })
  stubApi.workspaces.list.mockResolvedValue({
    ok: true,
    data: {
      items: [
        { id: 'w1', name: '默认课题', createdAt: '2026-08-28T00:00:00Z', paperCount: 3 },
        { id: 'w2', name: '智慧水务水质模型课题', createdAt: '2026-08-29T00:00:00Z', paperCount: 7 }
      ],
      currentId: 'w1'
    }
  })
  stubApi.workspaces.switch.mockResolvedValue({ ok: true, data: { ok: true } })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  // 模块级 store 跨 mount 存留：显式复位防跨测污染（lineage dirty 投影会
  // 把 App 的 quitDirty 抬真——弹层 dirty 用例依赖该通道，反过来其他用例
  // 需要复位回 saved）
  delete window.apiHistoryIsolation
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetReaderHistoryBackendForTests()
  resetF6EntryVerdicts()
})

/** rail 内按 aria-label 取按钮（e2e getByRole name 断言面同源） */
function railButton(label: string): HTMLButtonElement | null {
  const rail = document.querySelector('nav.rail')
  return Array.from(rail?.querySelectorAll('button') ?? []).find(
    (b) => b.getAttribute('aria-label') === label
  ) ?? null
}

/** [UI01] main 内目录课题行（li[data-workspace-id] 下 .ws-tree-topic）——切换链点选目标，承接原管理页卡片点选 */
const topicRow = (id: string): HTMLButtonElement | null =>
  document.querySelector(`main li[data-workspace-id="${id}"] .ws-tree-topic`)
/** [UI01] 目录课题行实名（.ws-tree-name 实字）——承接原 rail 课题钮短名 label 的实名显示义务 */
const treeName = (id: string): string | null => topicRow(id)?.querySelector('.ws-tree-name')?.textContent ?? null
/** [UI01] 工作区公共条课题名位（.workspace-path 首 span）——承接原 rail 课题钮 label 的显示义务 */
const pathName = (): string | null => document.querySelector('.workspace-path > span:first-child')?.textContent ?? null
/** [UI01] 文献库内课题目录在场——承接原「留在管理页」义务 */
const inDirectory = (): boolean => document.querySelector('main .ws-tree') !== null
/** [UI01] 真实点击目录课题行 */
const clickRow = (id: string) => act(async () => { topicRow(id)!.click() })

describe('T3-P2 App 壳——38px 顶栏+72px 窄轨结构锁', () => {
  it('rail 五项：下载/文献库/阅读器/脉络/设置 button aria-label 齐备，各带内联 SVG 图标', async () => {
    mount(<App />)
    await flush()
    for (const label of ['下载', '文献库', '阅读器', '脉络', '设置']) {
      const btn = railButton(label)
      expect(btn !== null, `rail 应含 aria-label「${label}」的 button（e2e getByRole name 断言面）`).toBe(true)
      expect(
        btn!.querySelector('svg[aria-hidden="true"]') !== null,
        `rail 项「${label}」应含内联 SVG 图标（aria-hidden 不污染 accessible name）`
      ).toBe(true)
    }
    // F-LIBUI-01 ①：rail-gap 12px 楔子退役（下载↔文献库归 3px 等距）；
    // rail-foot（设置贴底）结构仍在场
    expect(document.querySelector('nav.rail .rail-gap') === null, 'rail-gap 分隔段已退役').toBe(true)
    expect(document.querySelector('nav.rail .rail-foot') !== null, 'rail-foot（margin-top:auto 贴底段）在场').toBe(true)
  })

  it('[UI01 退役] rail 恰五钮（下载/文献库/阅读器/脉络/设置）、无课题钮、无独立课题管理页', async () => {
    mount(<App />)
    await flush()
    const labels = Array.from(document.querySelectorAll('nav.rail button'), (b) => b.getAttribute('aria-label'))
    expect(labels, 'rail 精确五钮且顺序固定（课题钮退役）').toEqual(['下载', '文献库', '阅读器', '脉络', '设置'])
    expect(document.querySelectorAll('nav.rail .rail-ws, main .ws-page, main .ws-card').length, '课题钮与独立课题管理页零残留').toBe(0)
    expect(document.querySelector('main')?.textContent?.includes('课题管理') ?? true, '管理页标题「课题管理」零残留').toBe(false)
  })

  it('默认视图（文献库）带 active 类+aria-current=page；点击设置后随态迁移', async () => {
    mount(<App />)
    await flush()
    expect(railButton('文献库')!.classList.contains('active')).toBe(true)
    expect(railButton('文献库')!.getAttribute('aria-current')).toBe('page')
    expect(railButton('设置')!.classList.contains('active')).toBe(false)
    expect(railButton('设置')!.getAttribute('aria-current')).toBe(null)
    act(() => {
      railButton('设置')!.click()
    })
    expect(railButton('设置')!.classList.contains('active'), '点击后设置项挂 active').toBe(true)
    expect(railButton('设置')!.getAttribute('aria-current'), '当前视图项 aria-current=page').toBe('page')
    expect(railButton('文献库')!.getAttribute('aria-current')).toBe(null)
  })

  it('课题名显示位：.workspace-path 首 span 与目录 .ws-tree-name 均为当前课题全名（rail 短名/兜底「课题」随课题钮退役）；色点已退役 F-LIBUI-01', async () => {
    mount(<App />)
    await flush()
    expect(document.querySelector('span.rail-ws-dot') === null, '课题项色点 span.rail-ws-dot 已退役（色标身份移入课题目录行）').toBe(true)
    expect(pathName(), '路径课题位=当前课题全名').toBe('默认课题')
    expect(treeName('w1'), '目录课题行=当前课题全名').toBe('默认课题')
    // 长名不截断：切 currentId=w2 后两处同为全名
    const { useWorkspaceStore } = await import('../../../src/renderer/features/workspaces/workspace.store')
    act(() => {
      useWorkspaceStore.setState({ currentId: 'w2' })
    })
    expect(pathName(), '长课题名不截为前 4 字符').toBe('智慧水务水质模型课题')
    expect(treeName('w2'), '目录课题行=长课题全名').toBe('智慧水务水质模型课题')
    act(() => {
      useWorkspaceStore.setState({ currentId: '' })
    })
    // 无当前课题=清单未就绪：课题名显示位不出现，主区只有等待面（rail 兜底「课题」随课题钮退役）
    expect(document.querySelector('main [role="status"]')?.textContent ?? '', '等待面在场').toContain('正在加载课题')
    expect(document.querySelector('.workspace-path') === null, '未就绪不显示课题名位').toBe(true)
  })

  it('顶栏：wordmark 签名（Syn+a+pse）+gsearch（提示语全局搜索+Ctrl K 键帽）+caption 三键', async () => {
    mount(<App />)
    await flush()
    const header = document.querySelector('header.app-header')
    expect(header, '顶栏 header.app-header 在场（类名保留——smoke/window-control 选择器面）').not.toBeNull()
    expect(header!.querySelector('.wordmark')!.textContent, 'wordmark 文本=Synapse（a 用 accent 色 i 标记）').toBe('Synapse')
    const input = header!.querySelector<HTMLInputElement>('.gsearch input')
    expect(input, 'gsearch 输入框在场（v1 展示性——可聚焦可输入无动作）').not.toBeNull()
    expect(
      header!.querySelector('.gsearch .ph')?.textContent,
      '空值提示语 span.ph=「全局搜索」（mockup .ph 语汇）'
    ).toBe('全局搜索')
    expect(header!.querySelector('.gsearch .k')!.textContent, '右缘键帽提示 Ctrl K').toBe('Ctrl K')
    expect(header!.querySelector('button[aria-label="最小化"]'), 'caption 三键（TitleBarControls）').not.toBeNull()
    expect(header!.textContent, '版本号已退役出壳层（mockup 无位——观察项）').not.toContain('v0.1')
  })

  it('main 挂 .app-main 类（皮肤消费钩——类名被重构丢即红）', async () => {
    mount(<App />)
    await flush()
    expect(document.querySelector('main.app-main')).not.toBeNull()
  })

  it('rail 阅读器 lazy 装配：先挂占位，等待后空态引导真文本在场', async () => { mount(<App />); await flush(); act(() => { railButton('阅读器')!.click() }); expect(document.querySelector('main [data-reader-lazy="true"]'), 'ReaderPage 动态块在途时挂一帧占位').not.toBeNull(); await flush(); const main = document.querySelector('main.app-main')!; await vi.waitFor(() => { expect(main.querySelector('[data-reader-lazy="true"]'), '动态块就绪后撤下占位').toBeNull(); expect(main.textContent).toContain('阅读器'); expect(main.textContent).toContain('从文献库打开一篇文献（双击文献行）') }, { timeout: 20000, interval: 50 }) }, 30000)
})

describe('F-WS-02 课题切换链——自文献库内目录发起（独立管理页退役承接；门/确认/IPC 断言零改）', () => {
  let reloadSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    // jsdom location.reload not implemented：整体替换（workspace.store.test 同型）
    reloadSpy = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { reload: reloadSpy } })
  })

  it('文献库内课题目录：课题行两条（实名+篇数）、当前课题行带位置标记、弹层零残留', async () => {
    // 目录随文献库视图挂卸由 workspace-switch-navigation（leaveNormally）与 workspaces-mount-reload（重挂）承载
    mount(<App />)
    await flush()
    expect(document.querySelector('.ws-pop') === null, '课题弹层已退役（F-WS-02 方案切换=删除旧方案）').toBe(true)
    expect(document.querySelectorAll('main .ws-tree-topic').length, '课题行列表渲染（两条）').toBe(2)
    expect(treeName('w2'), '课题行=实名').toBe('智慧水务水质模型课题')
    expect(topicRow('w2')!.querySelector('.ws-tree-count')?.textContent, '课题行=篇数').toBe('7 篇')
    expect(topicRow('w1')!.getAttribute('aria-current'), '当前课题行=当前位置标记').toBe('location')
  })

  it('目录点选其他课题行：switchTo 走 IPC（含 id）并触发 reload（ADR-0018 联动语义维持）', async () => {
    mount(<App />)
    await flush()
    await clickRow('w2')
    await flush()
    expect(stubApi.workspaces.switch).toHaveBeenCalledWith({ id: 'w2' })
    expect(reloadSpy, '切换成功即 reload（目录课题行 reload 后自新）').toHaveBeenCalledTimes(1)
  })

  it('目录点选当前课题行：幂等零 IPC 零 reload（确认语义不空切）', async () => {
    mount(<App />)
    await flush()
    stubApi.workspaces.switch.mockClear()
    expect(topicRow('w1')!.getAttribute('aria-expanded'), '前提：当前课题展开').toBe('true')
    await clickRow('w1')
    await flush()
    expect(stubApi.workspaces.switch, '幂等点选=零 IPC（pick 层分流）').not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(topicRow('w1')!.getAttribute('aria-expanded'), '点击已受理=只收起当前课题，不切换').toBe('false')
  })

  it('dirty 切换链：真实在途被真门前门拦（confirm/prepare/switch/reload 全零、等待提示且留页）；门后手注态单点放行锁原确认全文、取消零 prepare/IPC/reload；恢复真门+严格洁净来源后自然放行', async () => {
    // dirty 聚合通道=lineage 实际待写（队列∨在途——App 组合根单点，沿 useLineageDirty）。
    // [B5 设计稿 §7 C2=B 断言翻转——与 app-quit-dirty:215 同型] 原只置 saveStatus=error（相位）即算 dirty；
    // 两源语义下 Q0/F0 的 error 不单独计 dirty，改由真实队列 Q1 驱动。Q0/F0 error 两假的判别不在本件补
    // ——由 lineage-io-unsettled-two-source.test.tsx 的 App 聚合探针两假例与 app-quit-dirty.test.tsx:215 的
    // Q0 负断言承载
    // [T6.2 §6 迁移说明] 旧「无凭证先拦」义务由真门在已核 C 上判真实在途等强承接
    // 先保留真实凭证与捕获集断言；手注新工作后只隔离这一笔的准入，取消后恢复真门。
    const { useLineageStore } = await import('../../../src/renderer/features/lineage/lineage.store')
    act(() => {
      useLineageStore.setState({ saveStatus: 'error', queue: [{ kind: 'remove-edge', id: 'e-pending' }] }) // 真实 Q1（__main__ 会话就此物化）
    })
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    mount(<App />)
    await flush()
    toastStoreSpy.mockClear()
    await clickRow('w2')
    await flush()
    // ── 真门负格：真实在途在已核 C 上本地即判——confirm/prepare/switch/reload 全零，提示且留页 ──
    expect(noticeText(), '真门在已核 C 上判在途（settle 提示面——拦截非未核夹）').toContain('请等待正在处理的操作完成')
    expect(stubApi.workspaces.folderWork, '本地在途即判：零来源查询').not.toHaveBeenCalled()
    expect(confirmSpy, '门拦先于 confirm（弹窗不出现）').not.toHaveBeenCalled()
    expect(stubApi.workspaces.switch, '门拦=零 IPC').not.toHaveBeenCalled()
    expect(reloadSpy, '门拦=零 reload').not.toHaveBeenCalled()
    expect(toastStoreSpy, '门提示恰一次').toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    expect(inDirectory(), '拦后留目录（可换选）').toBe(true)
    // ── 门后手注态（同一在途队列）：单点放行仅隔离门决策——原确认全文、取消零 prepare/IPC/reload ──
    confirmSpy.mockRestore()
    await act(async () => {
      useLineageStore.setState({ saveStatus: 'clean', queue: [] })
    })
    installGateBridge(HOST_C.workspaceId, HOST_C.generation)
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId(HOST_C.workspaceId)
    resetTopicHistoryClientForTests()
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome, '前提：真实定稿终态成功').toBe('success')
    expect(isCurrentFinalized(), '分层验证：封口回显后凭证谓词为真').toBe(true)
    expect(lineageRegistry.entry('__main__'), '捕获集=__main__（切换前已在册）').not.toBeUndefined()
    // ── 门后 dirty 输入（F6 夹具注入不改修订——非真实用户路径）：原确认全文、取消零 prepare/IPC/reload ──
    armF6Admit()
    act(() => {
      useLineageStore.setState({ saveStatus: 'dirty', queue: [{ kind: 'remove-edge', id: 'e-pending' }] })
    })
    const confirmSpy2 = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await clickRow('w2')
    await flush()
    expect(f6Entry.blockVerdicts, '放行前真门对同一手注态已判拦').toEqual([true])
    expect(confirmSpy2).toHaveBeenCalledTimes(1)
    expect(String(confirmSpy2.mock.calls[0]?.[0])).toContain('先保存全部修改')
    expect(stubApi.workspaces.switch, '用户取消=零 IPC 零 reload（拦截即不切）').not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(inDirectory(), 'dirty 取消后留在目录（可换选）').toBe(true)
    confirmSpy2.mockRestore()
    // ── 恢复真门+严格洁净来源（自然收口已净的正例保留实门）：清写（IO 归零）→直切成功（quitDirty=false 无确认） ──
    disarmF6Admit()
    await act(async () => {
      useLineageStore.setState({ saveStatus: 'clean', queue: [] })
    })
    await clickRow('w2')
    await flush()
    expect(f6Entry.blockVerdicts, '真门判定轨迹：手注态真判拦后放行，洁净来源自然放行').toEqual([true, false])
    expect(f6Entry.recheckVerdicts, '真门终检对洁净来源自然放行').toEqual([false])
    expect(stubApi.workspaces.switch).toHaveBeenCalledWith({ id: 'w2' })
    expect(reloadSpy, '切换成功即 reload').toHaveBeenCalledTimes(1)
    act(() => {
      useLineageStore.setState({ saveStatus: 'clean', queue: [] }) // [②U1]
    })
  })

  it('失败面：store error 非空时目录渲染错误行+重试，重试走 load（独立管理页退役后目录=已有清单时 error 契约的壳层兑现点）', async () => {
    const { useWorkspaceStore } = await import(
      '../../../src/renderer/features/workspaces/workspace.store'
    )
    mount(<App />)
    await flush()
    act(() => {
      useWorkspaceStore.setState({ error: '网络不可达' })
    })
    const errRow = document.querySelector('main .ws-tree > [role="alert"]')
    expect(errRow?.textContent ?? '', 'error 态目录错误行在场、带原因').toContain('课题列表加载失败：网络不可达')
    expect(document.querySelectorAll('main .ws-tree-topic').length, '已有清单不随错误卸载').toBe(2)
    const retry = errRow?.querySelector<HTMLButtonElement>('button.ws-retry') ?? null
    expect(retry !== null, '重试按钮在场').toBe(true)
    stubApi.workspaces.list.mockClear()
    await act(async () => {
      retry!.click()
    })
    await flush()
    expect(stubApi.workspaces.list, '重试=重跑 list load').toHaveBeenCalledTimes(1)
    expect(document.querySelector('main .ws-tree > [role="alert"]') === null, '重试成功撤下错误行').toBe(true)
  })

  it('码点安全全名（回炉 1 d1-W5 承接）：emoji 课题名在两个显示位均为全名，不截断、无孤立代理对', async () => {
    const { useWorkspaceStore } = await import(
      '../../../src/renderer/features/workspaces/workspace.store'
    )
    mount(<App />)
    await flush()
    act(() => {
      useWorkspaceStore.setState({
        items: [
          { id: 'w9', name: '💧水质孪生课题', createdAt: '2026-09-01T00:00:00Z', paperCount: 1 }
        ],
        currentId: 'w9'
      })
    })
    // 全名不截断：旧 rail 短名=前 4 码点「💧水质孪」（UTF-16 slice 会截出孤立代理 U+D83D）
    expect(pathName(), '路径课题位=emoji 全名').toBe('💧水质孪生课题')
    expect(treeName('w9'), '目录课题行=emoji 全名').toBe('💧水质孪生课题')
    expect((treeName('w9') ?? '').includes('\uFFFD'), '无孤立代理对（渲染替换符防线）').toBe(false)
  })
})

describe('T3-P2 gsearch——全局 Ctrl K 聚焦（keymap 单例注册，preventDefault）', () => {
  it('Ctrl+K：input 获得焦点且默认行为被拦截', async () => {
    mount(<App />)
    await flush()
    const input = document.querySelector<HTMLInputElement>('.gsearch input')!
    expect(document.activeElement).not.toBe(input)
    const ev = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })
    const spy = vi.spyOn(ev, 'preventDefault')
    act(() => {
      document.dispatchEvent(ev)
    })
    expect(document.activeElement, '全局 Ctrl K 聚焦 gsearch 输入框').toBe(input)
    expect(spy).toHaveBeenCalled()
  })

  it('editable 焦点内 Ctrl+K 不触发（app-C3/D3=A 裁决——keymap 避让语义，原生编辑优先）', async () => {
    mount(<App />)
    await flush()
    const gsearch = document.querySelector<HTMLInputElement>('.gsearch input')!
    const ta = document.createElement('textarea')
    document.body.append(ta)
    ta.focus()
    expect(document.activeElement).toBe(ta)
    act(() => {
      ta.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })
      )
    })
    expect(document.activeElement, 'textarea 焦点不被抢（输入框内不跳全局搜索）').toBe(ta)
    expect(document.activeElement).not.toBe(gsearch)
    ta.remove()
  })

  it('修饰精确匹配：Ctrl+Shift+K / Ctrl+Alt+K 不误触发全局聚焦（app-C3）', async () => {
    mount(<App />)
    await flush()
    const input = document.querySelector<HTMLInputElement>('.gsearch input')!
    const evShift = new KeyboardEvent('keydown', {
      key: 'k', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true
    })
    act(() => {
      document.dispatchEvent(evShift)
    })
    expect(document.activeElement, 'Ctrl+Shift+K 不聚焦').not.toBe(input)
    const evAlt = new KeyboardEvent('keydown', {
      key: 'k', ctrlKey: true, altKey: true, bubbles: true, cancelable: true
    })
    act(() => {
      document.dispatchEvent(evAlt)
    })
    expect(document.activeElement, 'Ctrl+Alt+K 不聚焦').not.toBe(input)
  })

  it('提示语动态显隐（回炉 1 d1-N5）：空值显提示 span，输入后隐藏', async () => {
    mount(<App />)
    await flush()
    const input = document.querySelector<HTMLInputElement>('.gsearch input')!
    const ph = () => document.querySelector('.gsearch .ph')
    expect(ph(), '空值时提示语在场').not.toBeNull()
    // 受控输入：React onChange 经 native setter 驱动（jsdom 直接改 value+input 事件）
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setter.call(input, '管网')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(ph(), '有输入时提示语隐藏（受控显隐）').toBeNull()
  })
})

describe('T3-P2 旧面负锚——F-UI-03/nav 族零残留（方案切换=删除旧方案）', () => {
  it('.app-nav 全族/收起钮/SplitPane 手柄/切换器容器在壳层零残留', async () => {
    mount(<App />)
    await flush()
    const stale = document.querySelectorAll(
      '.app-nav, .app-nav-item, .app-nav-toggle, .app-nav-label, .app-nav-foot, .app-nav-collapsed, .app-nav-ver, .app-header-switcher, .app-nav-brand'
    )
    expect(Array.from(stale).map((e) => e.className), '旧 nav 族元素零残留').toEqual([])
    expect(document.querySelector('button[aria-label="收起导航栏"]'), '收起钮退役').toBeNull()
    expect(document.querySelector('button[aria-label="展开导航栏"]'), '展开钮退役').toBeNull()
    // [F-VISFB-41 主控接缝裁决] 负锚收窄至 main 外：壳层 SplitPane 复活面=
    // app-content-row 内 main 之外的 separator；main 内页级 role=separator
    // （阅读器侧栏 SplitPane+41 号库栏拖宽把手）不属旧面复活（原意保持——
    // 「唯一 SplitPane=阅读器侧栏，在 main 内」注释随 41 号扩为页内把手族）
    const seps = document.querySelectorAll('.app-content-row [role="separator"]')
    expect(
      Array.from(seps).filter((el) => el.closest('main') === null),
      '壳层不再包 SplitPane（main 外零 separator；页内把手=41 号库栏）'
    ).toEqual([])
    expect(document.querySelector('button[aria-label="切换课题"]'), 'WorkspaceSwitcher 顶栏用法退役').toBeNull()
  })
})
