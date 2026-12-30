// b3: T3-P6
/**
 * [F-LGRAPH-01②U4] LineageTimelineCard —— 时间线文献小卡三层结构
 * （[F-LINEAGE-02 ①a] 几何 128×72；卡内 UI=mockup §3.4 二轮定案）。
 *
 * - **L1（高 18）**：星标域（[P-11→F-STAR-01 A3 点亮] 单独切换星标
 *   ——edit 态 transitional「选中卡」分派随星标语义回归退役；未标记=书页
 *   图标/已标记=accent 实心星〔StarToggleSpan 单源〕；主题节点不渲染；命中区
 *   14×14，T2×T3 仲裁：focus 点星标=星标域独立 toggle 不触发卡身聚焦
 *   toggle——stopProp 隔离两域）→标签紧随（最多 2+溢出「+N」——[A1a 换源] 数据源=tagNames
 *   伴生 map[文献库标签域，键=paperId]；node.tags 脉络私有域退役接替面[卡
 *   渲染零消费——A1b 退役前账]）→骑缝号 ·NNN（INV-92 pubNo——右缘；[F-UIRES-03 B4①] #→·）。
 *   **核 chip 删**（退役行 9：core UI 消费面全退役——数据面留 AI 重做域；
 *   isCore 预计算传卡链随拆）。
 * - **L2**：文献名 2 行 11px 截断（line-clamp 2——title 属性全文 tooltip；超长
 *   单词行末可断——[UI02 专项 4] 卡三字号结合卡尺寸与实字单独裁定，算式与
 *   取舍见 theme-lineage-card.css 卡三层族头注）。
 * - **L3（高 12）**：期刊缩写（venue——faint）+IF（impactFactor——mono
 *   accent）+被引（citedByCount——mono dim「被引 N」）；**三字段全部可选
 *   省略语义**（数据缺席整字段省略渲染，无「—」占位——[②U4] metrics 扩字段
 *   venue/impactFactor 透传，缺席键/''/null 同缺）。
 * - 交互：onClick 上抛 onNodeClick /onContextMenu 上抛锚点；星标 onStarClick。
 *   [UI02] 卡身双击与详情的「去阅读器」共用打开入口，星标不触发。
 *   [F-UIRES-03 B5① 2026-10-06 v1.15 第五轮②用户裁决] 显式入口两钮「去文献
 *   库/去阅读器」随迁移退役（卡面零钮——hover-only 键盘不可达挂账随迁移消解；
 *   承接面=LineageSidePanel 头部操作行，编排与通道零改动）。
 * - [B5 设计稿 §4.1/§4.2 第 3 条——wave C 2026-11-25 断言翻转] 聚焦无 dim：dim prop 与 .dim 类退役
 *   （原「非聚焦卡 0.3——hover 回升 0.6」退役）；标记卡使用 focused 描边
 *   （accent 描边=2px outline/offset 1px，CSS 承载）。
 * - 卡框见 theme-lineage.css，三层见 theme-lineage-card.css 的 .c-l1/.c-title/.c-l3
 *   （旧 .c-head/.c-idea/.c-meta 随三层重整退役——退役行 8）。
 * - data-node-id=e2e/测试结构锚；[F-SLOTGRID-01 U1] 瀑布错位 offset prop
 *   （inline margin-left 承载）随瀑布退役删除——卡位=行容器网格（.tl-row）。
 */
import { memo } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { type LineageNode } from '@shared/models/lineage'
import type { LineagePaperMetrics } from '@shared/ipc/schemas'
import { CardAnchorDots } from './CardAnchorDots'
import { StarToggleSpan } from './StarGlyphs'
import type { TimelineCallbacks } from './timeline-interactions'

/** L1 标签呈现上限（溢出「+N」——mockup §3.4 最多 2） */
const TAG_LIMIT = 2

// [B3 §8] memo 化（B6——配套稳定 props 链：handleCardPointerDown/Board 两回调/
// handlers useMemo/consume* 稳定化+缺省空表常量；缺一即 memo 每渲染被击穿）
export const LineageTimelineCard = memo(function LineageTimelineCard(props: {
  node: LineageNode
  /** 骑缝编号（INV-92——Timeline 经 nodePubNoMap 单源全图一次传入） */
  no: number
  /** 含金量摘要（按 paperId 查表传入；null=主题节点/metrics 缺席→L3 全省略） */
  metrics: LineagePaperMetrics | null
  /** [A1a] 文献库标签名组表（键=paperId——L1 标签行数据源[换源]；无键=
   *  零标签行；paperId null 短路不查表——[F-ALIGN-01] 语义=DDL 窗口期防御
   *  〔paper_id 列可空镜像；主题节点应用层已无产生路径，NOT NULL 收紧归
   *  D 批〕） */
  tagNames?: Record<string, string[]>
  selected: boolean
  /** [T3-P8] 拖起态（.dragging——离文档流随指针+连线层 dimmed 配套视觉） */
  dragging?: boolean
  /** [F-LGRAPH-01①U5→B5 §4.1] [UI02] 按当前图的 focusSet 显示描边 */
  focused?: boolean
  showAnchors?: boolean
  /** [②U5] 右键反馈：节点菜单目标卡 accent 描边（.ctx-hlt——菜单关即撤） */
  ctx?: boolean
  /** [F-STAR-01 A3 点亮] 星标区点击（stopProp 已隔离卡身——切换星标：
   *  宿主接 lineage.store toggleNodeStar；载荷=nodeId） */
  onStarClick?: (nodeId: string) => void
  /** [T3-P8] 卡 pointerdown（useCardDrag 拖拽会话入口——5px 阈值内=选中链）。
   *  [F-UIRES-03 C3] 月标 .c-ym 点击面（onYmClick）随改月链退役删除（INV-107）；
   *  [F-UIRES-03 B5①] 两钮回调 props（onGotoLibrary/onGotoReader）随卡面两钮
   *  迁 LineageSidePanel 头部操作行退役删除（回调链 Board→Timeline→Years 同删） */
  onCardPointerDown?: (nodeId: string, ev: ReactPointerEvent<HTMLElement>) => void
} & Pick<TimelineCallbacks, 'onNodeClick' | 'onNodeContextMenu' | 'onOpenPaper'>): JSX.Element {
  const n = props.node
  // data-kind 两值（[F-LGRAPH-01②U8] survey 值随综述体系退役——theme/paper）
  const kind = n.paperId === null ? 'theme' : 'paper'
  const m = props.metrics
  const cls = [
    'tl-card',
    props.selected ? 'sel' : '',
    props.dragging === true ? 'dragging' : '',
    props.focused === true ? 'focused' : '',
    props.showAnchors === true ? 'near-anchor' : '',
    props.ctx === true ? 'ctx-hlt' : ''
  ]
    .filter((c) => c !== '')
    .join(' ')
  // L1 标签列：最多 2+溢出 +N（无标签=零渲染）——[A1a 换源] 文献库标签域
  // 伴生 map（键=paperId；paperId null 直接短路 []——不造 '' 哨兵键。
  // [F-ALIGN-01·执行修正] 短路保留=DDL 窗口期防御：paper_id 列可空类型镜像，
  // 主题节点应用层已无产生路径〔NOT NULL 收紧归 D 批〕）
  const tags = n.paperId === null ? [] : (props.tagNames?.[n.paperId] ?? [])
  const shownTags = tags.slice(0, TAG_LIMIT)
  const overflow = tags.length - shownTags.length
  // L3 三字段可选省略（null/''/缺席=整字段省略——「被引 N」真文本）
  const venue = m !== null && m.venue != null && m.venue !== '' ? m.venue : null
  const impact = m !== null && m.impactFactor != null ? m.impactFactor : null
  const cited = m !== null && m.citedByCount != null ? m.citedByCount : null
  return (
    <article
      className={cls}
      data-node-id={n.id}
      data-kind={kind}
      onPointerDown={(e) => {
        if (e.target instanceof Element && e.target.closest('.c-star') === null) props.onCardPointerDown?.(n.id, e)
      }}
      onClick={(e) => props.onNodeClick?.(n.id, e)}
      onDoubleClick={(e) => {
        if (n.paperId !== null && e.target instanceof Element && e.target.closest('.c-star') === null) {
          props.onOpenPaper?.(n.paperId)
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        props.onNodeContextMenu?.(n.id, { x: e.clientX, y: e.clientY })
      }}
    >
      <div className="c-l1">
        {/* [F-DBCAMP-01 DB-4 / F-STAR-01 A3 点亮] 星标域（P-11 退出条件）：
            paperId=null 主题节点不渲染（无文献可标——tags 判空同款先例）；
            点击=切换星标（宿主接 lineage.store toggleNodeStar）；stopPropagation
            隔离卡身选中/聚焦（T2×T3 沿承——StarToggleSpan 单源承载） */}
        {n.paperId !== null && (
          <StarToggleSpan
            isStarred={n.isStarred === true}
            className="c-star"
            testid="card-star"
            onActivate={() => props.onStarClick?.(n.id)}
          />
        )}
        {shownTags.map((t) => (
          <span className="c-tag" key={t}>
            {t}
          </span>
        ))}
        {overflow > 0 && <span className="c-tag-more">+{overflow}</span>}
        {/* [F-UIRES-03 B4①] 骑缝号前缀 #→·（U+00B7 MIDDLE DOT） */}
        <span className="c-no">·{String(props.no).padStart(3, '0')}</span>
      </div>
      <div className="c-title" title={n.title}>
        {n.title}
      </div>
      <div className="c-l3">
        {venue !== null && <span className="c-venue">{venue}</span>}
        {impact !== null && <span className="c-if">{`IF ${impact}`}</span>}
        {cited !== null && <span className="c-cited">{`被引 ${cited}`}</span>}
      </div>
      {/* [F-UIRES-03 C2·P1/批 1c] 12 静态锚（DOM 常驻，nodeId 透传占用订阅；
          [UI02] 仅接近锚点的卡显示，pointer-events:none，捕获阶段按同套几何命中） */}
      <CardAnchorDots nodeId={props.node.id} />
    </article>
  )
})
