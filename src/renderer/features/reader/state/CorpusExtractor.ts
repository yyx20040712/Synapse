// b3: P7-G
/**
 * [SR2-AI-02] CorpusExtractor —— 全文/图提取器
 *
 * ── 行为层 ──
 * - App 层监听 exportCorpus 事件（useExportCorpusEvents 挂载，AI-04 交付），
 *   收 {type:'extract-request', sessionId, paperId, url, annotations} → 自持
 *   pdfjs 文档生命周期：getDocument(url)→逐页提取→destroy（R2 裁决：不复用
 *   ReaderPage 句柄——句柄在组件 state 模块外不可达；getDocument 无跨调用
 *   缓存；与阅读器挂载态零耦合）
 * - fulltext：全页 getTextContent items 拼接，逐页 invoke export/corpus-item
 *   {kind:'fulltext', page, payload} 回传（页界 \f 拼接归 main 侧落盘——AI-03）
 * - figures：page-N.png（离屏 canvas 全页快照，R7）+anno-<id>.png（归一化
 *   rects 包围盒从页图裁——y 向下同 AnnotationLayer 口径）——anno 图随标注
 *   所在页同批回传；快照分辨率=EXPORT_SNAPSHOT_SCALE 常量单源（v1=2.0——
 *   PDF 矢量放大不失真，多模态 OCR 友好）
 * - annotations 裁剪数据源=事件载荷随请求下发（main 从 repo 取——renderer
 *   无 DB 访问；存储 0 基页码→提取循环 1 基页换算 a.page === n-1）
 * - 背压：每项一 invoke，await ack 后发下一项（禁大 payload 整块）；篇毕
 *   {kind:'complete'}｜失败 {kind:'error', reason}
 * - 事件桥**单向**（R3）：本模块只消费 main→renderer 事件（progress 载荷
 *   忽略——UI 面）；renderer→main 一律常规 invoke（sendItem 注入）
 * - [INV-18] 主进程决定会话和篇序。本件只处理收到的那一篇：加载失败由
 *   settleLoadTask 释放加载任务并保留原错误（F-R3）；加载成功后无论提取结果，
 *   都先等文档释放，再上报 complete 或 error。销毁异常仅记录，不改写提取结果。
 *   主进程收到终局即可继续下一篇，无须猜测渲染进程是否还在清理。
 *
 * ── 接口层 ──
 * - export function createCorpusExtractor(deps): CorpusExtractor（deps 注入
 *   loadDocument/sendItem/createCanvas——测试桩面，模块零 window/pdfjs 静态
 *   依赖；生产组装=useExportCorpusEvents（AI-04），pdfjs 经 lazy dynamic
 *   import）；export const EXPORT_SNAPSHOT_SCALE；export function
 *   cropBoxPixels(rects, width, height)（裁剪包围盒纯数学——单测锚）；
 *   export function settleLoadTask(task)（loadingTask 失败终接纯函数——单测锚，
 *   F-R3：加载失败即 destroy 后重抛，worker 线程不泄漏）
 * - corpusItemReq 载荷契约=schemas.ts corpusItemReqSchema（四 kind 判别联合，
 *   单源——本模块不重复声明形状）
 * - pdfjs-dist 动态 import 白名单成员（INV-16——现行白名单五文件：
 *   PdfDocProvider/PdfPageCanvas/TextLayer/CorpusExtractor/FigureExtractor）；
 *   类型消费循 PdfDocProvider 再导出模式（白名单内惯例）
 *
 * ── 架构层 ──
 * - renderer/features/reader 域（pdfjs 消费惯例域）；零 React 组件面（纯
 *   TS 模块——监听归 App 层 hook）
 * - IPC 契约：preload 的 onExportCorpus 分发 EVENT_CHANNELS.exportCorpus，
 *   提取结果经 export_.corpusItem 返回，由主进程的语料导出服务核对会话和文献后落盘。
 *
 * ── 生命周期层 ──
 * - 不做：取消 UI（v1 极简——会话单飞拒绝归 AI-03）；阅读器句柄复用（R2
 *   废除假设）；对象级图像 XObject 提取（ADR-0011 边界）
 *
 * ── 文化层 ──
 * - 错误反馈两型：提取失败=error 载荷上抛 main 会话（会话 toast 归 AI-04）；
 *   本模块无独立 UI 面
 * - 测试：tests/unit/renderer/corpus-extractor.test.ts 验证逐项背压、标注裁剪、
 *   多篇接续、加载和销毁失败、事件契约与加载任务释放（F-R3）。
 */
import type { Result } from '../../../../shared/app-error'
import type { CorpusItemReq, ExportCorpusEvent, ExtractRequestEvent } from '../../../../shared/ipc/schemas'
import type { AnnotationRect } from '../../../../shared/models/annotation'

/** 全页快照分辨率（v1=2.0——PDF 矢量可放大；变更=INTERFACE 版本号联动） */
export const EXPORT_SNAPSHOT_SCALE = 2.0

// ── pdfjs 形状契约（结构类型——仅提取面所需子集；测试桩同形）──────────
export interface PdfjsTextItem {
  str?: string
}
export interface PdfjsPageLike {
  getTextContent(): Promise<{ items: PdfjsTextItem[] }>
  getViewport(params: { scale: number }): { width: number; height: number }
  render(params: { canvasContext: unknown; viewport: unknown }): { promise: Promise<void> }
}
export interface PdfjsDocumentLike {
  readonly numPages: number
  getPage(pageNumber: number): Promise<PdfjsPageLike>
  destroy(): Promise<void>
}
export type LoadDocument = (url: string) => Promise<PdfjsDocumentLike>

/** 回传端点（生产=window.api.export_.corpusItem；Result 折叠错误=failed 路径） */
export type SendItem = (item: CorpusItemReq) => Promise<Result<void>>

/** 渲染画布抽象（生产=HTMLCanvasElement 封装；测试桩记录尺寸） */
export interface RenderCanvas {
  readonly width: number
  readonly height: number
  readonly ctx: CanvasRenderingContext2DLike
  /** 底层绘制源（生产=canvas 元素；drawFrom 的 drawImage 源参——桩为占位值） */
  readonly source: CanvasImageSourceLike
  /** 从源画布裁剪绘制（anno 包围盒） */
  drawFrom(src: RenderCanvas, box: { sx: number; sy: number; sw: number; sh: number }): void
  toPngBase64(): string
}
/** CanvasImageSource 结构别名（node 测试环境无 DOM lib 类型——生产=canvas 元素） */
export type CanvasImageSourceLike = unknown
export interface CanvasRenderingContext2DLike {
  // pdfjs render 只需要可调用的 2D 上下文（形状不校验方法集——render 桩/真实现同构）
  [key: string]: unknown
}
export type CreateCanvas = (width: number, height: number) => RenderCanvas

export interface CorpusExtractor {
  /** 事件入口（extract-request 触发提取；progress 载荷忽略——UI 面非本模块职责） */
  handleEvent(e: ExportCorpusEvent): void
}

/** 归一化 rects → 像素包围盒（y 向下——AnnotationLayer rectStyle 同口径） */
export function cropBoxPixels(
  rects: readonly AnnotationRect[],
  width: number,
  height: number
): { sx: number; sy: number; sw: number; sh: number } {
  let x0 = Number.POSITIVE_INFINITY
  let y0 = Number.POSITIVE_INFINITY
  let x1 = Number.NEGATIVE_INFINITY
  let y1 = Number.NEGATIVE_INFINITY
  for (const r of rects) {
    x0 = Math.min(x0, r.x)
    y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.w)
    y1 = Math.max(y1, r.y + r.h)
  }
  return { sx: x0 * width, sy: y0 * height, sw: (x1 - x0) * width, sh: (y1 - y0) * height }
}

/** 生产画布（DOM HTMLCanvasElement——renderer 沙箱内合法 API） */
function createDomCanvas(width: number, height: number): RenderCanvas {
  const el = document.createElement('canvas')
  el.width = width
  el.height = height
  const ctx = el.getContext('2d')
  if (ctx === null) throw new Error('canvas 2d context 获取失败')
  return {
    width,
    height,
    ctx: ctx as unknown as CanvasRenderingContext2DLike,
    source: el,
    drawFrom(src, box) {
      ctx.drawImage(
        src.source as CanvasImageSource,
        box.sx,
        box.sy,
        box.sw,
        box.sh,
        0,
        0,
        box.sw,
        box.sh
      )
    },
    toPngBase64(): string {
      const dataUrl = el.toDataURL('image/png')
      return dataUrl.slice('data:image/png;base64,'.length)
    }
  }
}

/** worker 只配一次（与 PdfCanvas 模块级设置同值幂等——两消费点独立初始化均安全） */
let workerConfigured = false

/** pdfjs loadingTask 形状契约（终接清理面——生产=PDFDocumentLoadingTask） */
export interface PdfjsLoadTaskLike<T> {
  readonly promise: Promise<T>
  destroy(): Promise<void>
}

/**
 * 取 settle 后文档；加载失败即销毁 loadingTask（终止其专属 worker 线程）后
 * 原样重抛——失败路径 task 句柄不可达则 worker 泄漏（F-R3 排查 P6 实锤）。
 * 成功路径不调 destroy（doc.destroy 归 extractPaper finally——与
 * PdfDocProvider 句柄生命周期语义一致）；destroy 自身拒绝被吞并（原错误优先）。
 */
export async function settleLoadTask<T>(task: PdfjsLoadTaskLike<T>): Promise<T> {
  try {
    return await task.promise
  } catch (err) {
    await task.destroy().catch(() => undefined)
    throw err
  }
}

/**
 * 生产文档加载器（pdfjs lazy 动态 import——调用时才加载，测试注入桩不触发；
 * pdfjs-dist 白名单第三成员的运行时消费点 INV-16）。worker 必须先配置：
 * 未打开过 PDF 时 PdfCanvas 未加载，pdfjs 会回退默认 worker 路径（出网
 * 风险——CSP 拦截后提取失败）；worker 本地打包与 PdfCanvas 同源（ADR-0002）。
 * 加载失败经 settleLoadTask 终接 loadingTask（F-R3——失败也终止 worker）。
 */
export async function loadPdfDocument(url: string): Promise<PdfjsDocumentLike> {
  const [{ getDocument, GlobalWorkerOptions }, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  ])
  if (!workerConfigured) {
    GlobalWorkerOptions.workerSrc = (workerModule as { default: string }).default
    workerConfigured = true
  }
  const task = getDocument(url)
  return settleLoadTask(task) as unknown as Promise<PdfjsDocumentLike>
}

export function createCorpusExtractor(deps: {
  loadDocument: LoadDocument
  sendItem: SendItem
  createCanvas?: CreateCanvas
}): CorpusExtractor {
  const createCanvas = deps.createCanvas ?? createDomCanvas

  async function extractPaper(req: ExtractRequestEvent): Promise<void> {
    const base = { sessionId: req.sessionId, paperId: req.paperId }
    /** 回传+ack 校验单点（折叠错误→throw→failed 路径——多调用面共用） */
    const sendChecked = async (item: CorpusItemReq): Promise<void> => {
      const ack = await deps.sendItem(item)
      if (!ack.ok) throw new Error('回传被拒绝（会话侧错误）')
    }
    const doc = await deps.loadDocument(req.url)
    try {
      for (let n = 1; n <= doc.numPages; n += 1) {
        const page = await doc.getPage(n)
        const text = (await page.getTextContent()).items
          .map((i) => i.str ?? '')
          .join('')
        await sendChecked({ ...base, kind: 'fulltext', page: n, payload: text })

        const viewport = page.getViewport({ scale: EXPORT_SNAPSHOT_SCALE })
        const pageCanvas = createCanvas(viewport.width, viewport.height)
        await page.render({ canvasContext: pageCanvas.ctx, viewport }).promise
        await sendChecked({
          ...base,
          kind: 'figure',
          figure: 'page',
          page: n,
          payload: pageCanvas.toPngBase64()
        })

        // rect.page 0 基存储 → 提取 1 基换算；跨页标注只裁当页 rects（bbox 单源=rect）
        for (const anno of req.annotations) {
          const pageRects = anno.rects.filter((r) => r.page === n - 1)
          if (pageRects.length === 0) continue
          const box = cropBoxPixels(pageRects, viewport.width, viewport.height)
          const annoCanvas = createCanvas(box.sw, box.sh)
          annoCanvas.drawFrom(pageCanvas, box)
          await sendChecked({
            ...base,
            kind: 'figure',
            figure: 'anno',
            page: n,
            annotationId: anno.id,
            payload: annoCanvas.toPngBase64()
          })
        }
      }
    } finally {
      // INV-18：主进程收到本篇结果即可派下一篇。先释放文档，失败也不覆盖原提取结果。
      try {
        await doc.destroy()
      } catch (destroyErr) {
        console.warn('CorpusExtractor destroy 失败（已忽略）', destroyErr)
      }
    }
    // INV-13：complete 被拒也进入原错误上报路径。
    await sendChecked({ ...base, kind: 'complete' })
  }

  async function runExtraction(req: ExtractRequestEvent): Promise<void> {
    try {
      await extractPaper(req)
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e)
      try {
        await deps.sendItem({ sessionId: req.sessionId, paperId: req.paperId, kind: 'error', reason })
      } catch (sendErr) {
        console.error('CorpusExtractor error 上报失败', sendErr)
      }
    }
  }

  return {
    handleEvent(e: ExportCorpusEvent): void {
      if (e.type === 'extract-request') void runExtraction(e)
    }
  }
}
