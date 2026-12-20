/**
 * 应用骨架（infra，无工单）：[T3-P2] 壳层改版——grid 38px/1fr 两行
 * （顶栏 wordmark 签名+居中 gsearch+caption 三键｜Rail 72px 窄轨+ViewHost）
 * +视图切换+错误边界。F-UI-03 折叠 nav 面已退役（方案切换=删除旧方案）。
 * [T3-P1] ErrorBoundary 随 ViewHost 拆件（视图边界迁驻）。
 * [B2 §3.1] 组合根只持值型/装配面：视图路由=ViewHost；nodes/edges 数组本体与
 * noteByPaper 对象本体不进 App 根，只由投影订阅（见 app-b2-host-isolation 探针）。
 * [F-FOLDERFLOW-01] ready-to-show 不等待课题清单。清单和活动夹都核实后才挂载
 * 业务正文、跨页事件与历史键。清单未到只留窗口壳与后台桥；失败时显示原因与重试。
 * 清单已有时可进课题管理回选；实际换库失败不重挂原管理页，也不假设旧库仍可用。
 * [B5 wave C 2026-11-25——用户裁决：App 底部状态条整删（设计稿外）] 原第三行 26px
 * 状态条及其数据宿主 AppStatusBarHost/StatusBar 整删；网格由三行翻两行；THEME_LABEL
 * 仍由设置页 ThemeChoices 消费（常量保留，本件不再传参）。
 * 已有输入时重核失败，隐藏原业务页而不卸载，避免丢弃未完成的编辑。
 */
import { useCallback, useEffect, useRef } from 'react'
import { ConflictDialog } from '../features/lineage/ConflictDialog'
import { ToastHost } from '../shared/ui/Toast'
import { RetryButton } from '../shared/ui/RetryButton'
import { useSaveAggregates } from './use-save-aggregates'
import { structuralWriteBlocked } from './structural-write-gate'
import { useExportCorpusEvents } from '../features/settings/useExportCorpusEvents'
import { useFigureExtractionBridge } from '../shared/figures/useFigureExtractionBridge'
import { useSettingsStore } from '../features/settings/settings.store'
import { UI_SCALE, type AppSettings } from '@shared/ipc/schemas'
import { isGuideState, useWorkspaceStore } from '../features/workspaces/workspace.store'
import { useLibraryStore } from '../features/library/library.store'
import { AppHeader } from './AppHeader'
import { FolderNavigationNotice } from './FolderNavigationNotice'
import { Rail, type ViewId } from './Rail'
import { useViewBridges } from './useViewBridges'
import { useAppNavigation } from './useAppNavigation'
import { bindStructureEvents } from './structure-events'
import { useWsGuideImportBridge } from './useWsGuideImportBridge'
import {
  ensureActiveFolderVerified,
  requestActiveFolderRecheck,
  retryActiveFolderVerify
} from './folder-navigation'
import { useGlobalHistoryShortcuts } from './topic-history/global-history-shortcuts'
import { ViewHost } from './ViewHost'

/** [T3-U1] dataset.theme 合法档校验（非法/缺省=undefined 走 ?? light 兜底；枚举同源 schema——B1 后两档） */
function normalizeTheme(value: string | undefined): AppSettings['theme'] | undefined {
  return value === 'light' || value === 'sepia' ? value : undefined
}

/** [F-FOLDERFLOW-01] 与页面宿主分开。切换失败时停止业务导航，不重挂管理页或丢失输入。 */
function ViewBindings(props: { changeView(view: ViewId): void }): null {
  // 跨页事件桥订阅（拆件=useViewBridges——组件行数红线）：打开文献切阅读器/
  // 在脉络图中打开切脉络/去文献库切文献库（三桥明细见该 hook 头注）
  useViewBridges(props.changeView)
  // [F-UNDOHIST-02 W8/S1→W12-E2 02d] 课题历史唯一业务键面（topic-history-global
  // 唯一 keymap id——三键独占、全业务视图非编辑区 R12；装配与互斥语义见该 hook 头注）
  useGlobalHistoryShortcuts()
  return null
}

export function App(): JSX.Element {
  const { view, changeView, onRailView, onSwitchPending } = useAppNavigation()
  // TABS-04→[B4-A R2 §10.1]：保存聚合分列单源=use-save-aggregates（IO quitDirty
  // /lineagePending/两域 U 角标）。quitDirty 只消费 IO（U 不入——INV-22/187：
  // 灰点不卡退出）；lineagePending=INV-91 结构写互斥输入。hook 内部多订阅
  // 无条件调用（Rules of Hooks——P7-C 崩溃回归锁 app-quit-dirty.test.tsx）。
  const { quitDirty, readerUnfinalized, lineageUnfinalized, lineagePending } = useSaveAggregates()
  // [F-UNDOHIST-02 W7b→F-STRUCTGATE-01] 快照导入前置门：OR 公式委托
  // structural-write-gate（W7b 同族公式单点——B8 ∨ W6 verdict，语义逐字不变；
  // 本票移动门共用同一门件）。依赖数组维持原值：聚合值变化沿原节奏换新
  // callback 身份（点击次序零改）。被拦=零 importFromFile 零文件对话框、仅
  // 一次「请先定稿保存，再导入快照」提示（SnapshotImportButton 文案与次序
  // 零改），不自动定稿不重试。
  const snapshotImportBlocked = useCallback(
    () => structuralWriteBlocked(),
    [quitDirty, readerUnfinalized, lineageUnfinalized]
  )
  // AI-04：AI 语料导出事件桥（progress→store/extract-request→提取器/终局
  // toast）——App 根挂载一次，与 Settings/Reader 挂载态零耦合（R14）
  useExportCorpusEvents()
  // [F-VISFB-43] 图表提取桥（pending jobs 驱动单点：挂载沿+importProgress
  // done 事件沿——串行逐篇提取回存；与视图路由零耦合）
  useFigureExtractionBridge()
  // R1-WS2：课题清单驻留（列表型失败在 store 内写 error，不抛——挂载安全）；
  // [F-WS-02] dirty 聚合值直注 WorkspacesPage（弹层/设置节退役——禁跨域
  // store 互引，ADR-0018）
  const wsLoad = useWorkspaceStore((s) => s.load)
  useEffect(() => {
    void wsLoad()
  }, [wsLoad])
  // [F-FOLDERFLOW-01] 未就绪门只订阅标量：currentId 非空=清单已就绪（引导态
  // currentId='default' 同样就绪——INV-87 判据独立于本门，仍走下方 wsGuide 投影）；
  // 首载失败=currentId 仍空∧error 非空。store「列表型失败保留旧清单」契约不触碰：
  // 已有清单时的重拉/失败不进本门——页面不卸载、导航不拦。
  const wsReady = useWorkspaceStore((s) => Boolean(s.currentId))
  const wsBootError = useWorkspaceStore((s) => (!s.currentId ? s.error : null))
  // 核夹从清单首次就绪时开始。普通清单刷新不重置业务页，首核重入由导航入口合并。
  const ctxState = useLibraryStore((s) => s.ctxState)
  const ctxError = useLibraryStore((s) => s.ctxError)
  const ready = wsReady && ctxState === 'ready' && ctxError === null
  const managing = wsReady && view === 'workspaces'
  const keepInput = ctxState === 'ready' && ctxError !== null && view !== 'settings'
  useEffect(() => {
    if (wsReady) void ensureActiveFolderVerified()
  }, [wsReady])
  // 引导态布尔投影（导入升格桥+ViewHost guideHidden 消费）——只订阅派生布尔，
  // 课题列表数组本体不进 App 根（§3.2 禁双层订阅；[B5 wave C] 原持有方 AppStatusBarHost
  // 随状态条整删退役）
  const wsGuide = useWorkspaceStore((s) => isGuideState(s))
  // R2-SET1 界面缩放：设置驻留加载（挂载点在组合根——设置页外也要有档位）。
  // 失败容忍：load 抛错静默用默认档 small（`?? 'small'` 兜底；设置页自身 load
  // 失败会 toast，用户可见面不缺——INV-02 的「用户触发」面在设置页）
  const uiScale = useSettingsStore((s) => s.settings?.uiScale ?? 'small')
  const settingsLoad = useSettingsStore((s) => s.load)
  useEffect(() => {
    settingsLoad().catch(() => undefined)
  }, [settingsLoad])
  // 数据通道单点：档位→CSS 变量（theme-shell.css .app-content-row/[data-page-column]
  // 消费——皮肤住类 B1；变量属数据通道非内联皮肤；--ui-scale 动态注入——
  // C-4c 白名单 DYNAMIC_TOKENS 登记 scripts/check-quality.mjs）
  useEffect(() => {
    document.documentElement.style.setProperty('--ui-scale', String(UI_SCALE[uiScale]))
  }, [uiScale])
  // T3-P1 主题两档（B1 暗色退役）：data-theme 单点接线
  // （documentElement.dataset.theme——theme.css :root[data-theme='sepia']
  // 覆写族消费，light=裸 :root 值；未载入/缺省兜底 light=appSettingsSchema
  // default 同源；不跟随系统 A6）。
  // [T3-U1] FOUC 首帧兜底消费位：settings 未载入（load 在途/失败容忍窗）的
  // 过渡档=启动注入值（theme-boot.js 首帧写 dataset.theme——值源同为
  // settings.json，INV-71「两者值一致」）；无注入值回退 light（原 ?? 兜底）
  const bootThemeRef = useRef(normalizeTheme(document.documentElement.dataset.theme))
  const theme = useSettingsStore((s) => s.settings?.theme ?? bootThemeRef.current ?? 'light')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  useEffect(() => {
    // 失败容忍：下一次 dirty 变化沿自愈重报（INV-02 尽力而为先例）。
    // [F-FOLDER-01] INV-91 S1 队列闸：lineagePending（脉络实际待写 IO 独立信号
    // ——folders/papers.move/updateMeta 写入口互斥判定源）随同载荷上报。
    // [B4-A R2 §2.5 #37] U 不参与 quit/lineagePending（聚合单源已分列）
    // [B5 设计稿 §7 C2=B] lineagePending=任一会话 队列非空∨在途写在场——相位不入：Q0/F0 的
    // error（history 零写失败等）不互斥结构写；普通写失败队首保留 Q≥1 继续互斥（载荷形状不变）
    window.api.system
      .setQuitDirty({ dirty: quitDirty, lineagePending })
      .catch(() => undefined)
  }, [quitDirty, lineagePending])

  // [B4 L2 §2.6 #41] 后台结构事件→全 registry 失效（脉络页不在场时挂起会话同样
  // 失效；App 级挂载一次——解绑成对）。[T6.1-B] F-only 沿接活动夹重核（见该件）
  useEffect(() => bindStructureEvents(), [])
  // [F-WS-02] 导入升格桥（D2——[F-VISFB-65] 拆件 useWsGuideImportBridge：
  // 纯移动零语义改，App 行数红线；语义面见该件头注）
  useWsGuideImportBridge(wsGuide && ready)

  return (
    <div className="app-shell">
      {/* T3-P2 顶栏（wordmark+gsearch+caption 三键——[T6.1-B] 拆件 AppHeader） */}
      <AppHeader />
      {/* min-height:0：内容行高度约束（文档永不滚不变量——滚动只发生在 main 容器）。
          R2-SET1：app-content-row=界面缩放挂载行（zoom 经 --ui-scale）——rail+main
          同入 zoom，topbar 行外结构性豁免（E5：caption 三键/顶栏保持系统观感；
          [B5 wave C] 原 statusbar 行随状态条整删）；PDF 页列在 theme-shell.css
          [data-page-column] 反向补偿恒视觉 1.0。
          [F-VISFB-65 回炉 R2] zone=内容区列容器（.app-shell 两行模板不动；
          Task 4（R23）恢复副本确认条退役后只包内容行，容器与内容行 1fr 承接
          规则保留） */}
      <div className="app-content-zone">
      <div className="app-content-row">
        {/* T3-P2：72px 窄轨（课题钮=workspaces 视图路由——F-WS-02 弹层退役）；
            [B4-A R2 §10.1] 两 U 角标经 props 注入（Rail 不引域 store）；
            清单已有但当前夹核实失败时，保留课题管理回选入口。 */}
        <Rail
          view={view}
          onView={onRailView}
          readerUnfinalized={readerUnfinalized}
          lineageUnfinalized={lineageUnfinalized}
          businessLocked={!ready}
        />
        {ready && <ViewBindings changeView={changeView} />}
        {(ready || managing || keepInput) && (
          <ViewHost
            hidden={!ready && !managing}
            folderError={ctxError}
            view={view}
            changeView={changeView}
            quitDirty={quitDirty}
            guideHidden={wsGuide}
            onSwitchPending={onSwitchPending}
            snapshotImportBlocked={view === 'settings' ? snapshotImportBlocked : undefined}
          />
        )}
        {!ready && !managing && (
          <main className="app-main min-w-0 flex-1 overflow-auto">
            {!wsReady ? (
              wsBootError !== null ? (
                // 首载失败面：内联错误+共享重试钮（重试仍走 store load；在途回
                // 下方等待面=重试中回加载态）
                <div className="ws-error p-4" role="alert">
                  <span>无法打开课题：{wsBootError}</span>
                  <RetryButton className="ws-retry" onClick={() => void wsLoad()} />
                </div>
              ) : (
                // 清单未就绪等待面（可访问状态文本）：业务子装配不挂——Rail 六钮
                // 原生 disabled（见 Rail），壳层/窗控/Ctrl+K/后台桥照常
                <p className="p-4" role="status">正在加载课题…</p>
              )
            ) : ctxError !== null ? (
              // [T6.1-B] 首核失败面：显主端实字原因+重试（重试走同一编排——
              // resolve 再核，核成才挂业务页；不猜主图不给默认身份）
              <div className="ws-error p-4" role="alert">
                <span>无法核实当前文件夹：{ctxError}</span>
                <RetryButton className="ws-retry" onClick={() => {
                  if (ctxState === 'ready') void requestActiveFolderRecheck()
                  else void retryActiveFolderVerify()
                }} />
              </div>
            ) : (
              // [T6.1-B] 核夹等待面：清单已就绪、活动夹核实中——零普通读/零
              // 正文/零历史键（业务子装配未挂）
              <p className="p-4" role="status">正在核实当前文件夹…</p>
            )}
          </main>
        )}
      </div>
      </div>
      {ready && <FolderNavigationNotice />}
      <ToastHost />
      {/* [F-VISFB-65 单元二] GHOST_FOLDER 降级询问（app 级——quit 交叠期任意
          视图可见；无待决渲染 null） */}
      <ConflictDialog />
    </div>
  )
}
