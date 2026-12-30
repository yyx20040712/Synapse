/**
 * "打开文献"跨页事件总线（infra，无工单；随阅读器页面组装接线）。
 *
 * 链路（[F-FOLDERFLOW-01]/T6.2 改造）：库/图入口 → requestOpenPaper(id, targetFolderId?)
 * → 经装配的发布端口转统一进入判定（app/folder-navigation.requestFolderNavigation）；
 * **只在最终核准后的提交段**经 dispatchApprovedOpenPaper 派发事件+落闩锁——调用方
 * 提交意图，不先广播、不先激活。未装配发布端口=请求被拒绝（抛错），绝不退回直接
 * 广播。库与 reader 是两个 feature 域，跨域只允许经本模块（check-quality 强制
 * features 不互引）。
 *
 * 已核准事件标识：发布端同步为事件对象打标（WeakSet），useViewBridges 经
 * isApprovedPaperEvent 只接已核准事件，不把任意 window 事件当新导航。
 * OpenPaperRequest 只带目标信息，批准身份不入载荷。
 *
 * 闩锁（挂载补一跳：事件派发时 ReaderPage 尚未挂载收不到广播）：
 * - lastRequest 只在核准提交段由 dispatchApprovedOpenPaper 写入；
 * - 实时消费按同一请求对象领取（consumePendingOpenPaper——已同步消费的事件不得
 *   在重挂时按陈旧闩锁再次跳转）；
 * - 新意图顶替、真关（closeOne/closeAll 经 revokePendingOpenPaper）、离场撤销旧
 *   闩锁，迟到消费不得吞后来者。
 *
 * LG-04 载荷扩（主控裁决路径 A——锚递达=bus 载荷可选字段，非 reader.store 信号）：
 * 脉络侧板回查片段或编辑公式→requestOpenPaperAnchored（[F-UIRES-03 B2] 片段跳转语义
 * ——anchor 三元组携带，anchorPage=Annotation.page 0 基直传）；消费侧定路由=
 * open-paper-anchor.ts（接缝双向锚定：本行+该文件头注）。requestOpenPaper 保持
 * 单字段语义（既有调用方零改动；targetFolderId 为第二参可选项——主控为库/图
 * 入口传真实夹 ID）。[F-LOCATE-01] anchor 增可选 annotationId——片段跳转元素级
 * 停驻恢复。[W8/S4] 页内文本偏移提示 startOffset。
 * 多段标注：anchor 可带 multiAnchor（与标注行同名同形，原样透传）。锚的引文部分
 * 由 annotation-anchor-payload.quoteAnchorOf 构造；消费侧逐段原位核对见 anchor-locate。
 */
import type { MultiAnchor } from '@shared/models/annotation'
import type { AnnotationFormulaTarget, FormulaSelection } from './note-formula'

export const OPEN_PAPER_EVENT = 'synapse:open-paper'

/** 锚载荷（quote 三元组+0 基页码——与 anchor-locate 的 LocateAnchor 形状一致，消费侧零转换；
 *  annotationId=exact 层滚动目标锚（Annotation.id——缺席则 exact 只完成页级停驻）） */
export interface OpenPaperAnchor {
  quoteText: string
  prefixText: string
  suffixText: string
  anchorPage?: number
  /** [F-LOCATE-01] 片段跳转视觉停驻恢复（消费侧 openFromBus 透传至 locateAnchor target 顶层） */
  annotationId?: string
  /** [W8/S4] 页内文本偏移提示（verifyQuote 重定位起点——Q4 载荷原样透传 locateAnchor） */
  startOffset?: number
  /** 同栏多段标注的各段：在场时消费侧逐段原位核对，不搜索拼接后的 quoteText */
  multiAnchor?: MultiAnchor
}

/** 打开请求（闩锁/事件 detail 单一形状；anchor 缺省=仅开篇、null=篇级定位〔W8/S4：
 *  openFromBus 显式 null 时仅调 locateAnchor({paperId,anchor:null})——区别于缺省
 *  openPaper 只开篇原义〕） */
export interface OpenPaperRequest {
  paperId: string
  anchor?: OpenPaperAnchor | null
  /** [RW6.4] 仅在阅读器内按原文复核一次，不传给主进程或写入历史。 */
  formulaTarget?: ({ kind: 'paper-note' } & FormulaSelection) | ({ kind: 'annotation' } & AnnotationFormulaTarget)
}

/**
 * 发布端口（[T6.2] 由 features/reader/reader-navigation 装配——bindOpenPaperPublisher）：
 * 请求端把意图转交统一进入判定；未装配=拒绝。端口实现只在核准提交段回调
 * dispatchApprovedOpenPaper。
 */
export interface OpenPaperPublishPort {
  requestOpenPaper(req: OpenPaperRequest, targetFolderId?: string): void
}

let publisher: OpenPaperPublishPort | null = null

/** 装配发布端口（应用组合根一次性装配；返回解绑） */
export function bindOpenPaperPublisher(port: OpenPaperPublishPort): () => void {
  publisher = port
  return () => {
    if (publisher === port) publisher = null
  }
}

export function requestOpenPaper(paperId: string, targetFolderId?: string): void {
  requestOpenPaperAnchored({ paperId }, targetFolderId)
}

/**
 * 带锚打开（LG-04 侧板跳转链——UI04 回查与 D9 公式编辑；阅读器侧消费定位经 INV-20 单入口）。
 * targetFolderId=调用方提供的真实夹 ID 提示（主控为库/图入口传实值）；经发布端口
 * 转统一进入判定，核准前零广播。
 */
export function requestOpenPaperAnchored(req: OpenPaperRequest, targetFolderId?: string): void {
  const port = publisher
  if (port === null) {
    throw new Error('open-paper-bus 发布端口未装配（应用导航未接线），拒绝打开请求')
  }
  port.requestOpenPaper(req, targetFolderId)
}

/** 最近一次未消费的打开请求（闩锁）；挂载即取走，取走后置空 */
let lastRequest: OpenPaperRequest | null = null

/**
 * 核准提交段的唯一发布口（reader-navigation 在 enter 同步段调用）：
 * 落闩锁+派发已核准事件（同步打标——useViewBridges/ReaderPage 只接本次已批准事件）。
 */
export function dispatchApprovedOpenPaper(req: OpenPaperRequest, current?: () => boolean): void {
  lastRequest = req
  if (current) approvals.set(req, current)
  const event = new CustomEvent(OPEN_PAPER_EVENT, { detail: req })
  approvedEvents.add(event)
  try {
    window.dispatchEvent(event)
  } finally {
    approvedEvents.delete(event)
  }
}

const approvedEvents = new WeakSet<Event>()
// 不在跨页载荷上附带权限。惰性挂载与实时事件按原对象取回同一次核准。
const approvals = new WeakMap<OpenPaperRequest, () => boolean>()

export function paperApproval(req: OpenPaperRequest): (() => boolean) | undefined {
  return approvals.get(req)
}

/** 消费方校验：只接发布端核准后派发的事件（useViewBridges/ReaderPage 共用） */
export function isApprovedPaperEvent(event: Event): boolean {
  return approvedEvents.has(event)
}

/** ReaderPage 挂载时取走最近一次请求；无请求或已消费返回 null */
export function takePendingOpenPaper(): OpenPaperRequest | null {
  const req = lastRequest
  lastRequest = null
  return req
}

/**
 * [W8/S4] 实时事件消费后按同一请求对象领取闩锁（仅当闩锁仍持该请求时清）——
 * 已同步消费的事件不得在 ReaderPage 重挂时按陈旧闩锁再次跳转；不持该请求
 * （已被挂载闩锁取走/已被更新的请求替换）则不动。
 */
export function consumePendingOpenPaper(req: OpenPaperRequest): void {
  if (lastRequest === req) lastRequest = null
}

/**
 * [T6.2] 撤销闩锁：paperId 给定=仅当闩锁持该篇请求时清（真关该篇——reader.store
 * closeOne 调用）；缺省=无条件清（closeAll/离场）。
 */
export function revokePendingOpenPaper(paperId?: string): void {
  if (paperId === undefined || lastRequest?.paperId === paperId) lastRequest = null
}
