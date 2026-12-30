// b1: 前端改造第三期 B1 批
/**
 * [B1] ResearchAside —— 阅读器右栏研究面板宿主（AI 对话+笔记两页签）
 *
 * ── 行为层 ──
 * - 双页签并列（AI 对话/笔记——tab 并列非同时可见）；tab 态驻 reader.store
 *   TabState.researchTab（per-tab 会话态，[B1 批] 自 OutlineAside 本地
 *   useState 迁 store）：点击 setResearchTab(id)；缺省 'ai'（字段缺席兜底）
 * - 条件挂载（沿 OutlineAside 现模式）：ai→PaperAiPanel；notes→
 *   ReaderNotesPanel——**切页签即卸载面板**（ReaderNotesPanel 草稿驻
 *   notes.store 按 paperId 键控、卸载即 flush INV-106——禁改 CSS 常驻隐藏）
 * - paperId/annotations 经 useActiveTab 自取（OutlineAside 同法——装配面
 *   零新增 props）；highlightAnnotationId/highlightSeq 接 reader.store noteHighlight
 * - [B1 审查回炉 B-1] noteHighlight「开面板+切页签」副作用驻常挂载层
 *   ReaderPageView（researchOpen 挂载条件的拥有层——本组件收起态不挂载，
 *   副作用驻组件内即无订阅者）；本组件只做纯渲染派生：noteHighlight
 *   → highlightAnnotationId+highlightSeq（ID 确定高亮条目，序号区分对
 *   同一标注的多次点击。FragmentNotesList 按需滚动）
 * - locateFragment（anchor-locate，INV-20 单入口）自 OutlineAside 迁来，
 *   onLocate 接 ReaderNotesPanel 片段回查。锚的引文部分取 quoteAnchorOf：多段
 *   标注的 multiAnchor 原样随锚，由 locateAnchor 逐段核对
 * - [B2 批] 滚动会话记忆归 use-research-scroll（收账三点+恢复+noteHighlight
 *   让位——详见该件头注）；本组件只接线：host ref+点击前收账
 *
 * ── 接口层 ──
 * - export function ResearchAside(): JSX.Element（零 props——数据面全自取）
 *
 * ── 架构层 ──
 * - reader feature；挂 ReaderPageView 右 SplitPane（side='right'，
 *   paneTestId='reader-research-pane'）pane 槽
 * - e2e 坑③（role=tab 域污染）：新增查询一律限定容器
 *   （data-testid="reader-research"）
 *
 * ── 生命周期层 ──
 * - 不做：页签文字图标化（面板宽 300px 双页签平铺可读——与左栏窄面板
 *   图标化不同形是有意分工）；滚动位跨应用启动持久化（计划明令不跨启动）
 *
 * ── 文化层 ──
 * - 组件测试 tests/unit/renderer/research-aside.test.tsx：页签数组/切换
 *   写 store/条件挂载互换/noteHighlight 高亮派生/片段定位/空态/AI IPC 面；
 *   滚动会话记忆 tests/unit/renderer/research-scroll.test.tsx（[B2] 组件面）；
 *   装配测试 tests/unit/renderer/reader-research-assembly.test.tsx：收起态
 *   noteHighlight 自动展开（[B1 审查回炉 B-1]）+让位面（[B2]）
 */
import { useRef } from 'react'
import { locateAnchor } from '../anchors/anchor-locate'
import { openFormulaEntry, prepareFormulaEntry } from '../anchors/formula-entry'
import type { AnnotationFormulaTarget } from '../../../shared/note-formula'
import { quoteAnchorOf } from '../../../shared/annotation-anchor-payload'
import { PaperAiPanel } from '../../ai/PaperAiPanel'
import { ReaderNotesPanel } from './ReaderNotesPanel'
import { useReaderStore } from '../state/reader.store'
import { useActiveTab } from '../state/useActiveTab'
import { useResearchScroll } from './use-research-scroll'

type ResearchTab = 'ai' | 'notes'

const TAB_LABELS: Record<ResearchTab, string> = {
  ai: 'AI 对话',
  notes: '笔记'
}

export function ResearchAside(): JSX.Element {
  const activeTab = useActiveTab()
  const tab = activeTab?.researchTab ?? 'ai'
  // [B1 审查回炉 B-1] 纯渲染派生（副作用驻 ReaderPageView，见头注）
  const noteHighlight = useReaderStore((s) => s.noteHighlight)
  const setResearchTab = useReaderStore((s) => s.setResearchTab)
  // [B2] 滚动会话记忆：host 容器 ref+页签点击前收账（收账三点/恢复/让位
  // 归 use-research-scroll）
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const collectScroll = useResearchScroll({ hostRef: bodyRef, activeId: activeTab?.paperId ?? null, tab })

  /** 回查与编辑共用 C-05 定位（INV-20）。本篇不再广播打开请求，核准仍由定位服务执行。 */
  const locateFragment = (annotationId: string, target?: AnnotationFormulaTarget): void => {
    const state = useReaderStore.getState()
    const activeId = state.activeId
    if (activeId === null || activeId !== activeTab?.paperId) return
    const a = state.tabs[activeId]?.annotations.find(x => x.id === annotationId)
    if (!a || a.paperId !== activeId) return
    const anchor = { ...quoteAnchorOf(a), startOffset: a.startOffset }
    const locate = () => locateAnchor({ paperId: a.paperId, annotationId: a.id, anchor })
    if (!target) { void locate(); return }
    const request = {
      paperId: a.paperId, anchor: { ...anchor, annotationId }, formulaTarget: { kind: 'annotation' as const, ...target }
    }
    if (prepareFormulaEntry(request)) void openFormulaEntry(request, locate)
  }

  return (
    <aside data-testid="reader-research" className="rdr-research flex h-full flex-col">
      <div className="flex items-center border-b" style={{ borderColor: 'var(--border)' }}>
        <div className="rdr-research-tabs flex min-w-0 flex-1" role="tablist" aria-label="研究面板">
          {(Object.keys(TAB_LABELS) as ResearchTab[]).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className="flex flex-1 items-center justify-center px-2 py-1 text-xs"
              style={{ borderBottom: tab === id ? '2px solid var(--accent)' : undefined }}
              onClick={() => {
                // [B2] 点击前收账旧页签瞬时 scrollTop（切页签即卸载旧面板）；
                // [W-1] 重复点击当前页签不收账不置 skip（无变更——置了会
                // 遗留标记跳过后续真实切换的收账）
                if (id !== tab) collectScroll()
                setResearchTab(id)
              }}
            >
              {TAB_LABELS[id]}
            </button>
          ))}
        </div>
      </div>
      {/* 正文滚动容器（host——[B2] 有效滚动容器=面板内部自持滚动面，host
          兼兜底载体；两页签条件挂载互斥——切页签即卸载，INV-106 草稿 flush 面） */}
      <div ref={bodyRef} className="rdr-research-body min-h-0 flex-1 overflow-auto">
        {tab === 'notes' ? (
          <ReaderNotesPanel
            annotations={activeTab?.annotations ?? []}
            onLocate={locateFragment}
            onEditFormula={target => locateFragment(target.annotationId, target)}
            highlightAnnotationId={noteHighlight?.annotationId ?? null}
            highlightSeq={noteHighlight?.seq}
          />
        ) : (
          <PaperAiPanel />
        )}
      </div>
    </aside>
  )
}
