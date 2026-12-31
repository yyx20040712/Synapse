// b3: P7-C
/**
 * [SR2-C-05] anchor-locate —— N1 锚点定位服务（工单：done / strong）
 *
 * **[SR2-F-02] 四层多页化收口（工单：open / strong；注册文件=本文件）**
 * ——双裁决链：头指针 b3: P7-C 保持不动（C-05 链），F-02 裁决链=registry
 * summary 声明（P7-F）。本单改造：verifyWhenReady 的
 * document.querySelector('.textLayer') 全局第一改为目标页（anchorPage
 * 页盒 data-page-root=anchorPage+1，PageColumn 1 基）内查询；页盒缺席（单页
 * 宿主/无页列夹具）回退全局唯一 textLayer（既有单页行为兼容）；头注 :52-54
 * F-aware 接缝口径同步为滚动步。**签名零触碰**（LocateAnchor :69-73/
 * LocateTarget :75-84/LocateResult :86——F-aware 冻结面）。票面=
 * scripts/audits/p7f-ticketing-draft.md SR2-F-02 节。
 *
 * **[F-05 增补] 程序滚动单容器收敛（缺陷 A：TabBar 被
 * 顶出视口）**——flashElement 的 scrollIntoView（滚所有可滚祖先——泄漏面含
 * document viewport/main）换 scrollIntoNearestScroller(el,'center')（只滚最近
 * 滚动祖先，INV-34）：页内 rect→阅读器滚动容器居中；无滚动祖先
 * →不滚。flashElement/flashTarget 目标注解窄化为 HTMLElement（目标实为
 * HTMLElement）；LocateAnchor/LocateTarget/locateAnchor 签名零触碰（F-02
 * 冻结面）。票面=scripts/audits/sr2-f-05-brief.md。
 * [F-UIRES-03 B2] AI 条目 exact 层滚动面（AI-09 延展）随页内
 * AI 高亮层整删退役（INV-105——exact 层目标锚唯一=data-annotation-id）。
 *
 * ⚠ INV-20 单入口（N2 裁决「三层防线升格验收条款」+N1/N3 共享）：一切跳转
 * 消费方（本单=阅读器片段列表 N1；LG 脉络侧板片段条目 N3）共用
 * locateAnchor，**禁各写降级**。
 *
 * ── 行为层 ──
 * - locateAnchor(target)（骨架 §1 契约形状）：三层防线
 *   ①exact：目标 tab 已开且 ready → setPage(anchorPage) → 等文本层就绪
 *   （.textLayer 存在且 verifyQuote 可判——rAF 频率轮询，LOCATE_TEXT_READY_
 *   TIMEOUT_MS=3000 超时按 page 层降级：已在该页、仅无法精确验证）→
 *   verifyQuote（annotation-anchor 唯一 DOM 遍历点纪律）成功 → 滚动
 *   [data-annotation-id] 元素居中+闪烁（locate-flash 类，样式模块级单次注入）
 *   → 'exact'
 *   ②page：verifyQuote 失败 → 停留该页+toast「锚定失效，已定位到所在页」→'page'
 *   ③paper：篇级、空引文或无法核对来源的单字 → setPage(anchorPage ?? 0)→'paper'。
 *   单字只在本篇同一条标注、原页原偏移、实际色块均可验证时精确定位，不按相似字重定位。
 * - 同栏多段引文（multiAnchor 版本 1）：各段在原偏移处逐一核对引文与上下文，不搜索
 *   拼接后的顶层引文，也不按相同文字重定位。带 ID 时还须同篇同页、当前标注的各段
 *   与锚一致、目标页盒内有本标注色块，才滚动闪烁；无 ID（已删历史的锚）只到页，
 *   不闪不提示。某段失配停留在所在页并提示锚定失效。
 * - [P4b] 跨栏标注还须两栏在当前实例的就绪页层上完整重锚。等待读到和实际居中时
 *   都要核实已提交的阅读首块；同 ID 存量色块、旧页项或失配原段只能定位到页。
 * - T6.2 跨页请求只在核准提交段打开。消费侧只等同一实例就绪，不重发、不再次激活。
 *   当前页定位用签自身 folderId 实核。显式重试 error 签时沿用原实例；缺提示不猜。
 *   打开失败由发起方提示（S7），8s 超时才降级提示（S6）。
 * - 定位状态机（宪法状态机前置；实现形态）：
 *   | 态 | 事件 | 迁移 |
 *   | --- | --- | --- |
 *   | idle | locate，tab ready | verifying（S1 同页免等直验） |
 *   | idle | 已核准且 loading，或显式重试 | opening |
 *   | opening | status→ready | 核对目标实例 → verifying |
 *   | opening | status→error、已关闭或被取代 | resolved(paper) 无提示 |
 *   | opening | 超时 8s | resolved(paper)+toast |
 *   | verifying | verifyQuote 成功 | resolved(exact)——滚动+闪烁 |
 *   | verifying | verifyQuote 失败/3s 超时 | resolved(page)——停留+提示 |
 *   | verifying | 多段无 ID 且各段吻合 | resolved(page)——停留，无提示 |
 *   | verifying | anchor=null/quote 空 | resolved(paper) |
 *   | 任意非终态 | 序号过期（后到 locate） | resolved(paper) 无副作用 |
 * - 并发裁决（序号守卫，INV-03 同族）：locate 调用自增 locateSeq；每个迁移步
 *   （activateTab/setPage/滚动/闪烁/提示）执行前校验序号仍最新，过期即静默
 *   作废副作用——**后到胜=旧请求的副作用被守卫截断**（S8）
 *
 * ── 接口层 ──
 * - export interface LocateTarget { paperId: string; anchor: {
 *     quoteText: string; prefixText: string; suffixText: string;
 *     anchorPage?: number; startOffset?: number; multiAnchor?: MultiAnchor } | null;
 *     annotationId?: string }
 * - export type LocateResult = 'exact' | 'page' | 'paper'
 * - export async function locateAnchor(target: LocateTarget): Promise<LocateResult>
 * - export const LOCATE_OPEN_TIMEOUT_MS = 8000
 *
 * ── 架构层 ──
 * - reader 域模块（不 import 组件；消费 anchor-serialize.verifyQuote/
 *   open-paper-bus/reader.store/toast-store——.ts 消费方走 toast-store 惯例）
 * - F-aware 接缝（F-02 口径同步）：滚动步=setPage 默认 'to'→INV-29
 *   scrollRequest 信号→PageColumn.scrollToPage 目标页盒顶（F-01 已落）；文本
 *   层验证=目标页盒内限定（F-02）。后续仅换本文件滚动步实现，locateAnchor
 *   签名与消费方不动
 * - W3（F-02 门一裁决，F-03 并入落实）：verifyWhenReady 回退分支「全局第一」
 *   收紧「全局唯一」（querySelectorAll===1 才用；>1 不取第一——防 anchorPage
 *   超界/数据损坏时邻页误 exact，继续轮询→超时按 page 层降级 toast）
 *
 * ── 生命周期层 ──
 * - 不做：定位动画队列/跨 tab 批量定位；P7-H 脉络侧板（N3）经本入口复用
 *
 * ── 文化层 ──
 * - 测试：tests/unit/renderer/anchor-locate.test.ts：S1~S8 跨格序列+三防线+
 *   序号守卫（真 DOM verifyQuote+真 store+fake timers）；多段引文见
 *   annotation-parts-locate.test.ts（逐段原位、失配、无 ID、分段一致与色块）
 * - INV-20 随本单翻已锚定（服务单测级；消费方级随后续工单补）
 */
import { verifyQuote } from './anchor-serialize'
import { fullTextOf } from './annotation-anchor'
import { partsInPlace } from './anchor-multi-verify'
import { isCurrentColumnStart } from './annotation-column-target'
import { useReaderStore } from '../state/reader.store'
import { scrollIntoNearestScroller } from '../state/scroll-converge'
import { requestOpenPaper } from '../../../shared/open-paper-bus'
import { showToast } from '../../../shared/ui/toast-store'
// [T6.2] 激活核准门（一篇一核：同夹跨夹均经统一进入判定实库核篇，目标=签自身 folderId）
import { readerNavPorts, requestReaderTabEntry } from '../reader-navigation'
import { sameMultiAnchor, type Annotation, type MultiAnchor } from '@shared/models/annotation'

export interface LocateAnchor extends Pick<Annotation, 'quoteText' | 'prefixText' | 'suffixText'> {
  anchorPage?: number
  /** 页内文本偏移提示（verifyQuote 重定位起点；缺省 0——prefix/suffix 兜底） */
  startOffset?: number
  /** 按阅读顺序保留的原段；不能把拼接后的顶层引文当作连续引文查找。 */
  multiAnchor?: MultiAnchor
}

export interface LocateTarget {
  paperId: string
  anchor: LocateAnchor | null
  /** 仅跨页消费传入本次核准；本页定位仍需按原签实核。 */
  current?: () => boolean
  /** exact 层滚动目标锚（AnnotationLayer rect 的 data-annotation-id）——
   *  消费方持完整标注对象时随锚传递；缺省则 exact 只完成页级停驻。
   *  [F-UIRES-03 B2] AI 条目标识兄弟字段随 AI 双击链退役删除（INV-105） */
  annotationId?: string
}

export type LocateResult = 'exact' | 'page' | 'paper'

export const LOCATE_OPEN_TIMEOUT_MS = 8000
/** 文本层就绪等待上限（超时按 page 层降级——已在该页仅无法精确验证） */
const LOCATE_TEXT_READY_TIMEOUT_MS = 3000
/** opening/轮询步进间隔 */
const POLL_MS = 50
/** 闪烁类驻留时长（动画一轮后摘除——类常驻会污染后续视觉判断） */
const FLASH_MS = 1200

/** 并发序号（INV-03 同族守卫：后到胜——旧请求副作用截断） */
let locateSeq = 0

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** 闪烁样式单次注入（模块级幂等；jsdom/生产同路径） */
let flashStyleReady = false
function ensureFlashStyle(): void {
  if (flashStyleReady || document.getElementById('locate-flash-style') !== null) {
    flashStyleReady = true
    return
  }
  const style = document.createElement('style')
  style.id = 'locate-flash-style'
  style.textContent =
    '@keyframes locate-flash{0%,100%{filter:brightness(1)}50%{filter:brightness(1.8)}}' +
    '.locate-flash{animation:locate-flash 0.6s ease-in-out 2}'
  document.head.appendChild(style)
  flashStyleReady = true
}

/** 只等原签。直接重试须容许核准在途的 error 态，但同一失败不能由挂载重试。 */
async function waitOpen(paperId: string, current: () => boolean, retry: boolean): Promise<boolean> {
  const deadline = Date.now() + LOCATE_OPEN_TIMEOUT_MS
  while (Date.now() < deadline) {
    await sleep(POLL_MS)
    if (!current()) return false
    const tab = useReaderStore.getState().tabs[paperId]
    if (!tab) return false
    if (tab.status === 'ready') return true
    if (tab.status === 'loading') retry = false
    if (tab.status === 'error' && !retry) return false
  }
  if (current()) showToast('打开文献超时，已停在当前视图', 'info')
  return false
}

type VerifyOutcome = 'exact' | 'page' | 'stale'

/** 原位核对选项：在场即关闭自愈重定位（单字与多段）。multi 在场时按各段核对
 *  文字层全文；blockId 在场时目标页盒内还须有该标注的色块（单字沿用）。 */
interface StrictVerify {
  multi?: MultiAnchor
  blockId?: string
  columnStart?: (root: HTMLElement) => HTMLElement | null
}

/** 锚所在页盒（data-page-root=anchorPage+1，PageColumn 1 基）。 */
function pageRootOf(anchor: LocateAnchor): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-page-root="${(anchor.anchorPage ?? 0) + 1}"]`)
}

/** verifying：等文本层可判后核对（annotation-anchor 唯一 DOM 遍历点；
 *  DOM 异常按验证失败继续轮询；目标 tab 消失即作废（S6）。
 *  F-02 页限定：目标页盒（data-page-root=anchorPage+1，PageColumn 1 基）内查
 *  .textLayer——多页列渲染窗内全局第一=邻页文本层（错误页验证/邻页引文误
 *  命中）；页盒缺席（单页宿主/无页列夹具）回退全局唯一 textLayer。
 *  多段：每轮只读一次文字层全文，各段对它原位核对。 */
async function verifyWhenReady(anchor: LocateAnchor, current: () => boolean, strict?: StrictVerify): Promise<VerifyOutcome> {
  const deadline = Date.now() + LOCATE_TEXT_READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (!current()) return 'stale'
    const pageRoot = pageRootOf(anchor)
    // W3（F-02 门一裁决，F-03 并入落实施）：页盒缺席的回退分支收紧「全局唯一」
    // ——querySelectorAll 断言唯一，>1 不取第一（anchorPage 超界/数据损坏时无法
    // 确定目标页，取第一=邻页误 exact），继续轮询直至超时按 page 层降级 toast
    let textLayer: HTMLElement | null = null
    if (pageRoot !== null) {
      textLayer = pageRoot.querySelector('.textLayer') as HTMLElement | null
    } else {
      const all = document.querySelectorAll('.textLayer')
      textLayer = all.length === 1 ? (all[0] as HTMLElement) : null
    }
    if (textLayer !== null) {
      let verified = false
      try {
        if (strict?.columnStart) {
          verified = pageRoot !== null && strict.columnStart(pageRoot) !== null
        } else if (strict?.multi) {
          verified = partsInPlace(fullTextOf(textLayer), strict.multi) !== null
        } else {
          verified = verifyQuote(textLayer, {
            prefix: anchor.prefixText,
            quote: anchor.quoteText,
            suffix: anchor.suffixText,
            start: anchor.startOffset ?? 0
          }, strict !== undefined) !== null
        }
      } catch {
        verified = false // DOM 结构异常=验证失败（轮询继续，最终按 page 层降级）
      }
      const blockId = strict?.blockId
      if (verified && (blockId === undefined || (pageRoot !== null && annotationElement(pageRoot, blockId) !== null))) {
        return 'exact'
      }
    }
    await sleep(POLL_MS)
  }
  return 'page'
}

/** exact 副作用：滚动目标元素居中+闪烁（AnnotationLayer data-annotation-id 锚；
 *  属性值转义防选择器注入）。[F-UIRES-03 B2] AI 条目滚动面（AI-09 扩展）随
 *  页内 AI 高亮层整删退役——exact 层滚动目标锚唯一=data-annotation-id */
function annotationElement(root: ParentNode, id: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-annotation-id="${id.replace(/(["\\])/g, '\\$1')}"]`)
}

function matchesSingleChar(target: LocateTarget, anchor: LocateAnchor): boolean {
  const row = useReaderStore.getState().tabs[target.paperId]?.annotations.find((a) => a.id === target.annotationId)
  return row !== undefined && row.paperId === target.paperId && row.page === anchor.anchorPage &&
    row.startOffset === anchor.startOffset && row.endOffset === row.startOffset + 1 &&
    row.quoteText === anchor.quoteText && row.prefixText === anchor.prefixText && row.suffixText === anchor.suffixText
}

/** 多段精确回跳的当前标注核对：同篇同页，顶层引文、上下文、起点与各段都同锚一致。 */
function matchingMultiRow(target: LocateTarget, anchor: LocateAnchor, multi: MultiAnchor): Annotation | undefined {
  const row = useReaderStore.getState().tabs[target.paperId]?.annotations.find((a) => a.id === target.annotationId)
  return row !== undefined && row.paperId === target.paperId && row.page === anchor.anchorPage &&
    row.quoteText === anchor.quoteText && row.prefixText === anchor.prefixText && row.suffixText === anchor.suffixText &&
    (anchor.startOffset === undefined || row.startOffset === anchor.startOffset) &&
    sameMultiAnchor(row.multiAnchor, multi) ? row : undefined
}

function flashElement(el: HTMLElement): void {
  ensureFlashStyle()
  // F-05 单容器收敛（INV-34）：只滚最近滚动祖先（更外层滚动面零位移）
  scrollIntoNearestScroller(el, 'center')
  el.classList.add('locate-flash')
  setTimeout(() => el.classList.remove('locate-flash'), FLASH_MS)
}

export async function locateAnchor(target: LocateTarget): Promise<LocateResult> {
  const { paperId, anchor } = target
  const nav = readerNavPorts()
  const tab = useReaderStore.getState().tabs[paperId]
  if (!nav || !tab?.folderId || (target.current && !target.current())) return 'paper'
  const seq = ++locateSeq
  const retry = !target.current && tab.status === 'error'
  if (retry) requestOpenPaper(paperId, tab.folderId)
  let requestId = nav.currentNavigationId()
  const current = (): boolean => {
    const now = useReaderStore.getState().tabs[paperId]
    return seq === locateSeq && nav === readerNavPorts() && requestId === nav.currentNavigationId() &&
      now !== undefined && now.instanceId === tab.instanceId && (now.closing?.phase ?? 'none') === 'none' &&
      (target.current?.() ?? true)
  }
  if (tab.status !== 'ready' && !(await waitOpen(paperId, current, retry))) return 'paper'
  if (!current()) return 'paper'

  // 跨页已经在核准提交段激活。仅页内定位申请进入，不能在等待结束后再抢一次焦点。
  if (!target.current) {
    const admitted = requestReaderTabEntry(paperId, tab.folderId)
    requestId = nav.currentNavigationId()
    if (await admitted !== 'entered') return 'paper'
  }
  const visible = (): boolean => current() && useReaderStore.getState().activeId === paperId &&
    useReaderStore.getState().tabs[paperId]?.status === 'ready'
  if (!visible()) return 'paper'
  // 篇级回到首页；单字不能仅凭相同字符或一个标注 ID 就判定为原处。
  useReaderStore.getState().setPage(anchor?.anchorPage ?? 0)
  if (anchor === null || !anchor.quoteText) return 'paper'
  const multi = anchor.multiAnchor
  const single = anchor.quoteText.length === 1 && multi === undefined
  if (single && !matchesSingleChar(target, anchor)) return 'paper'
  // 多段带 ID 而与当前标注不一致：锚已不代表页上的这条标注，只停在所在页，不提示
  if (multi !== undefined && target.annotationId !== undefined && !matchingMultiRow(target, anchor, multi)) return 'page'
  let strict: StrictVerify | undefined
  if (multi?.version === 2) {
    if (target.annotationId === undefined) return 'page'
    // 等待中可能换页项、改换目标或删行。滚动前重取当前记录与首块，不缓存首次命中。
    strict = { columnStart: root => {
      const row = matchingMultiRow(target, anchor, multi)
      const block = row && annotationElement(root, row.id)
      return block && isCurrentColumnStart(block, root, tab.instanceId, row) ? block : null
    } }
  } else if (single) strict = { blockId: target.annotationId }
  else if (multi !== undefined) strict = { multi }
  const verdict = await verifyWhenReady(anchor, visible, strict)
  if (verdict === 'stale' || !visible()) return 'paper'
  if (verdict === 'exact') {
    if (target.annotationId !== undefined) {
      let el: HTMLElement | null
      if (single || multi !== undefined) {
        const root = pageRootOf(anchor)
        if (!root) return 'page'
        el = strict?.columnStart ? strict.columnStart(root) : annotationElement(root, target.annotationId)
      } else {
        el = annotationElement(document, target.annotationId)
      }
      if (single && (!el || !matchesSingleChar(target, anchor))) return 'page'
      // 多段：目标页盒内没有本标注的色块，只到页，不闪
      if (multi !== undefined && el === null) return 'page'
      if (el) flashElement(el)
    }
    // 多段锚不带 ID（已删历史）：各段吻合也只到页，不闪不提示
    if (multi !== undefined && target.annotationId === undefined) return 'page'
    return 'exact'
  }
  showToast('锚定失效，已定位到所在页', 'info')
  return 'page'
}
