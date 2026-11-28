/**
 * 通道级请求/响应 schema（契约，已冻结）。
 * 命名约定：XxxReq / XxxRes；一律 .strict()；空请求用 VoidReq。
 * 渲染层永不出现在这里出现任何文件路径（安全 §6.3）。
 */
import { z } from 'zod'
import { annotationRectSchema } from '../models/annotation'
import { paperSummarySchema, pagedSchema, paperMetaPatchSchema } from '../models/paper'
import { annotationSchema, annotationInputSchema } from '../models/annotation'
import { noteSchema } from '../models/note'
import { TAG_NAME_MAX, tagSchema, tagColorSchema } from '../models/tag'
import { collectionSchema } from '../models/collection'
import {
  lineageNodeSchema,
  lineageEdgeSchema,
  floatingNoteSchema,
  lineTypeNamesSchema,
  lineageEdgeUpsertSchema
} from '../models/lineage'
import { AI_BUDGET_DEFAULTS, aiBudgetsSchema } from '../models/ai-domain'
import {
  readerAnnotationExpectationSchema,
  readerNoteExpectationSchema
} from './reader-write-expectation.schemas'

/** 空请求（无参数通道） */
export const voidReqSchema = z.object({}).strict()
export type VoidReq = z.infer<typeof voidReqSchema>

// ── library ─────────────────────────────────────────────────────
export const libraryListResSchema = pagedSchema(paperSummarySchema)

export const paperIdReqSchema = z.object({ paperId: z.string().min(1) }).strict()
export type PaperIdReq = z.infer<typeof paperIdReqSchema>

export const updateMetaReqSchema = z
  .object({ paperId: z.string().min(1), patch: paperMetaPatchSchema })
  .strict()
export type UpdateMetaReq = z.infer<typeof updateMetaReqSchema>

export const collectionListResSchema = z.array(collectionSchema)

// ── reader ──────────────────────────────────────────────────────
export const readerOpenResSchema = z
  .object({
    fileUrl: z.string(), // app-file://<paperId>
    fileName: z.string(),
    // 文献名（PaperDetail.title）——标签页可读名单源（缺陷② 2026-08-27：
    // fileName 是 file_ref 内容寻址哈希基名，不可读）
    title: z.string(),
    lastReadPage: z.number().int().min(0)
  })
  .strict()

export const saveAnnotationReqSchema = z
  .object({ paperId: z.string().min(1), annotation: annotationInputSchema })
  .strict()
  .extend({ expected: readerAnnotationExpectationSchema.optional() })

export const updateAnnotationReqSchema = z
  .object({ annotation: annotationSchema })
  .strict()
  .extend({ expected: readerAnnotationExpectationSchema.optional() })

export const annotationIdReqSchema = z
  .object({ annotationId: z.string().min(1) })
  .strict()
  .extend({ expected: readerAnnotationExpectationSchema.optional() })

export const annotationListResSchema = z.array(annotationSchema)

export const saveProgressReqSchema = z
  .object({
    paperId: z.string().min(1),
    page: z.number().int().min(0)
    // [F-TIME-02] 阅读时长搭车载荷 secondsDelta 已随 2026-09-19 用户裁决移除
    // （strict 拒未知字段=旧载荷客户端会被拒；renderer 面同批已改，无跨版本
    // 混跑面——Electron 本地单机应用无服务端兼容义务）
  })
  .strict()
export const trueAckSchema = z.object({ ok: z.literal(true) }).strict()

// ── import_（对话框/拖拽桥分别在 main/preload 侧产生路径，renderer 代码不传路径）──
/**
 * 拖拽导入请求（P7E-02）：paths 由 preload webUtils 桥（apiDrag.importDropped）
 * 解析产生——renderer 不可构造本请求（通道对 renderer 隐藏，INV-07 修订/INV-54）。
 * min(1)/max(100) 是 schema 层第二道数量门（第一道=preload planDroppedImports）。
 * [F-ALIGN-01 D3 2026-10-04] +targetFolderId 必填（三通道 Req 一律必携落点——
 * INV-NEW-2 主锚契约面：null 不达 importOne 落夹；「全部视图=主图」缺省语义
 * 归 renderer 投影单源 LibraryPage）
 */
export const importPathsReqSchema = z
  .object({ paths: z.array(z.string().min(1)).min(1).max(100), targetFolderId: z.string().min(1) })
  .strict()
export type ImportPathsReq = z.infer<typeof importPathsReqSchema>

/**
 * [F-ALIGN-01 D3 2026-10-04] 对话框/文件夹导入请求（fromDialog/fromFolder 两
 * 通道共用）：targetFolderId 必填（导入落点——main 侧单跳落夹建节点，INV-NEW-2）
 */
export const importTargetReqSchema = z.object({ targetFolderId: z.string().min(1) }).strict()
export type ImportTargetReq = z.infer<typeof importTargetReqSchema>

export const importResultSchema = z
  .object({
    imported: z.array(paperSummarySchema),
    duplicates: z.array(z.string()), // 文件名
    failed: z.array(z.object({ fileName: z.string(), reason: z.string() }).strict())
  })
  .strict()
export type ImportResult = z.infer<typeof importResultSchema>

/** 导入进度事件（main→renderer 单向推送）。sessionId=会话身份（F-D4，INV-52）：
 *  每次 importFiles/importFolder 调用入口生成一次，该次调用内全部事件同 id——
 *  renderer 订阅回调跨会话迟到过滤锚点（先例=exportProgressEventSchema） */
export const importProgressEventSchema = z
  .object({
    phase: z.enum(['scanning', 'copying', 'extracting', 'done']),
    current: z.number().int().min(0),
    total: z.number().int().min(0),
    fileName: z.string(),
    sessionId: z.string().min(1)
  })
  .strict()
export type ImportProgressEvent = z.infer<typeof importProgressEventSchema>

// ── enrich ──────────────────────────────────────────────────────
export const enrichReqSchema = z.object({ paperId: z.string().min(1) }).strict()

// ── export_（保存路径由 main 侧系统对话框产生）───────────────────────
export const exportSelectionReqSchema = z
  .object({ paperIds: z.array(z.string().min(1)).min(1).max(1000) })
  .strict()

export const exportResSchema = z
  .object({ filePath: z.string(), count: z.number().int().min(1) })
  .strict()

export const reportReqSchema = z.object({ paperId: z.string().min(1) }).strict()

/** P7E-04 剪贴板导出请求：format 枚举单通道（bibtex/csv 同一构建器单源——
 *  INV-56 禁复制第二份序列化）；paperIds min(1)=空选集第二道门（E3） */
export const clipboardReqSchema = z
  .object({ format: z.enum(['bibtex', 'csv']), paperIds: z.array(z.string().min(1)).min(1) })
  .strict()

/** [B3] 引用预览请求：三格式单篇（序列化单源在 main——renderer 不拼第二套
 *  元数据规则；预览文本按设计回传 renderer 展示，复制动作在 renderer 侧） */
export const citationReqSchema = z
  .object({ format: z.enum(['gbt7714', 'apa', 'bibtex']), paperId: z.string().min(1) })
  .strict()

/** [B3] 引用预览回包：单条格式化文本 */
export const citationResSchema = z.object({ text: z.string() }).strict()

export type CitationFormat = z.infer<typeof citationReqSchema>['format']

// ── export_ corpus-item（AI-02：五件套提取回传 renderer→main 常规 invoke）──
/** 逐项回传判别联合（背压：每页/每图一 invoke，await ack 后发下一项） */
export const corpusItemReqSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('fulltext'),
    sessionId: z.string().min(1),
    paperId: z.string().min(1),
    page: z.number().int().min(1),
    payload: z.string()
  }).strict(),
  z.object({
    kind: z.literal('figure'),
    figure: z.enum(['page', 'anno']),
    sessionId: z.string().min(1),
    paperId: z.string().min(1),
    page: z.number().int().min(1),
    annotationId: z.string().min(1).optional(),
    payload: z.string()
  }).strict(),
  z.object({
    kind: z.literal('complete'),
    sessionId: z.string().min(1),
    paperId: z.string().min(1)
  }).strict(),
  z.object({
    kind: z.literal('error'),
    sessionId: z.string().min(1),
    paperId: z.string().min(1),
    reason: z.string()
  }).strict()
])
  .refine(
    (v) =>
      v.kind !== 'figure' ||
      (v.figure === 'anno'
        ? v.annotationId !== undefined
        : v.annotationId === undefined),
    { message: 'anno 图必带 annotationId；page 图不得携带 annotationId' }
  )
export type CorpusItemReq = z.infer<typeof corpusItemReqSchema>

/** 导出会话事件载荷（main→renderer 单向，判别联合；annotations=裁剪数据源随请求下发） */
export const extractRequestEventSchema = z
  .object({
    type: z.literal('extract-request'),
    sessionId: z.string().min(1),
    paperId: z.string().min(1),
    url: z.string().min(1),
    annotations: z
      .array(
        z
          .object({
            id: z.string().min(1),
            rects: z.array(annotationRectSchema)
          })
          .strict()
      )
      .max(5000)
  })
  .strict()
export type ExtractRequestEvent = z.infer<typeof extractRequestEventSchema>

export const exportProgressEventSchema = z
  .object({
    type: z.literal('progress'),
    sessionId: z.string().min(1),
    done: z.number().int().min(0),
    total: z.number().int().min(0),
    phase: z.enum(['preparing', 'streaming', 'finalizing'])
  })
  .strict()
export type ExportProgressEvent = z.infer<typeof exportProgressEventSchema>
export type ExportCorpusEvent = ExtractRequestEvent | ExportProgressEvent

// ── export_ corpus-session（AI-03：五件套导出会话——通道名避开 C-02 的 export/corpus）──
/** 会话发起：paperIds 缺省=全库；目录经 main 侧系统对话框选择（INV-07——ipc 层选，service 收已选 dir） */
export const corpusSessionReqSchema = z
  .object({ paperIds: z.array(z.string().min(1)).min(1).max(1000).optional() })
  .strict()

/** 会话终局 resolve（终局=manifest 已写或明确失败；篇级失败见 errorCount） */
export const corpusSessionResSchema = z
  .object({ dir: z.string(), fileCount: z.number().int().min(0), errorCount: z.number().int().min(0) })
  .strict()
export type CorpusSessionRes = z.infer<typeof corpusSessionResSchema>

// ── ai_sensor（AI-06 伴随进程文件协议 ai-sensor/* + AI-07 回灌导入器
//    ai-notes/*——域归属=ai_sensor 域，2026-08-27 用户裁决 ADR-0017）────────
/** request-read 响应：jobId（幂等：同篇 pending 在则返回既有 jobId） */
export const aiReadJobResSchema = z.object({ jobId: z.string().min(1) }).strict()
export type AiReadJobRes = z.infer<typeof aiReadJobResSchema>

/** status.json 消费面（running=新鲜度判定输出，单源在 ai-sensor.service——消费方不双写阈值） */
export const sensorStatusSchema = z
  .object({
    state: z.string(), // 工具侧自由文本自述，应用永不按值分支（ADR-0015 §1）
    currentPaper: z.string().nullable(),
    role: z.string().nullable(),
    updatedAt: z.string(),
    heartbeatAt: z.string(),
    running: z.boolean()
  })
  .strict()
export type SensorStatus = z.infer<typeof sensorStatusSchema>

/** status 通道响应：null=status.json 不存在=工具从未运行（N06-4） */
export const aiSensorStatusResSchema = sensorStatusSchema.nullable()

/** observe 通道响应：六态状态机判定事实单源（AI-08 票面消费面——主控裁决
 *  方向 B，2026-08-27）。status=null=status.json 不存在（与 aiStatus 语义一致）；
 *  hasPendingJob/productExists/archivedExists=06 服务侧 per-paper fs 事实聚合 */
export const observeResSchema = z
  .object({
    status: sensorStatusSchema.nullable(),
    hasPendingJob: z.boolean(),
    productExists: z.boolean(),
    archivedExists: z.boolean()
  })
  .strict()
export type ObserveRes = z.infer<typeof observeResSchema>

/** ai-notes/import 响应：部分成功三桶（AI-07——消费方 08 按钮 toast 汇总呈现） */
export const aiNotesImportResSchema = z
  .object({
    imported: z.array(z.string()),
    skipped: z.array(z.string()),
    errors: z.array(z.object({ paperId: z.string(), reason: z.string() }).strict())
  })
  .strict()
export type AiNotesImportRes = z.infer<typeof aiNotesImportResSchema>

/** zcode-link/detect 响应（AI-10 设置页联动五态——四呈现态+error）。
 *  status=null=not-found/skill-missing 态（未触协议）或工具从未运行；running
 *  判定单源=06 readStatus；overwrite=技能目录在但 SKILL.md 缺（覆盖型确认事实源）；
 *  reason 仅 error 态（readStatus 损坏上抛或 fs 异常的中文原文） */
export const zcodeLinkDetectResSchema = z
  .object({
    state: z.enum(['zcode-not-found', 'found-skill-missing', 'installed-idle', 'running', 'error']),
    status: sensorStatusSchema.nullable(),
    overwrite: z.boolean(),
    reason: z.string().optional()
  })
  .strict()
export type ZcodeLinkDetectRes = z.infer<typeof zcodeLinkDetectResSchema>

/** zcode-link/install 响应：fileCount=复制落地文件数（目录不计） */
export const zcodeLinkInstallResSchema = z.object({ fileCount: z.number().int().min(1) }).strict()
export type ZcodeLinkInstallRes = z.infer<typeof zcodeLinkInstallResSchema>

// ── lineage（LG-01 脉络图：全图读——[F-BAKRET-01] lineage/import 草稿导入
//    响应 schema 随导入链退役删除，用户裁决 2026-09-30）────────────────────
/** F-LG14 含金量摘要（lineage/graph 逐文献节点）：citedByCount null=从未抓到；
 *  venueTier null=未映射；0=值非缺（判别 === null）。
 *  venueTier 值域=VenueTier 三档（映射单源 shared/venue-tier.ts，受锁常量零改）。
 *  [F-LGRAPH-01②U4] +venue/+impactFactor（卡 L3/详情面板同源——W-r2-1 证据链：
 *  papers.venue[001 DDL NOT NULL DEFAULT '']/papers.impact_factor[迁移 012 列]
 *  既有列透传，零新 DB 面零新抓取面；optional+nullable=缺席省略语义——
 *  L3 三字段数据缺席整字段省略渲染（mockup §3.4），null/'' 同缺） */
export const lineagePaperMetricsSchema = z
  .object({
    citedByCount: z.number().int().nullable(),
    venueTier: z.enum(['T1', 'T2', 'T3']).nullable(),
    venue: z.string().nullable().optional(),
    impactFactor: z.number().nullable().optional()
  })
  .strict()
export type LineagePaperMetrics = z.infer<typeof lineagePaperMetricsSchema>

/** [F-FOLDER-01] lineage/graph 请求：folderId 缺省=全图并集（既有行为零变）；
 *  提供=只取该图节点/边子图（图切换器数据源——W4 改写面） */
export const lineageGraphReqSchema = z.object({ folderId: z.string().min(1).optional() }).strict()
export type LineageGraphReq = z.infer<typeof lineageGraphReqSchema>

/** lineage/graph 响应：全图单读+含金量 join（库空=空数组/空表，合法态非错误；
 *  模型单源=shared/models/lineage——paperMetrics 键=paperId，主题节点不入表
 *  [F-LG14 载荷扩展：加字段向后兼容]。[T3-P5] nodes=lineageOrder 序（INV-75
 *  读面唯一保证）+lineTypeNames 恰 6 行（[F-LGRAPH-01②U8] 色行名——四组
 *  lineTypes 体系随 kind 退役）。
 *  [F-FOLDER-01] +pubNos（键=paperId，值=库级派生编号 INV-92——图内节点号
 *  与库号同源单一真相源，catalogNo 退役接替；主题节点无键）。
 *  [A1a] +tagNames（键=paperId，值=文献库标签名组[名序]——卡标签行换源读链：
 *  两源未通根因修复，用户标签全在文献库域；主题节点/无标签文献无键） */
export const lineageGraphResSchema = z
  .object({
    nodes: z.array(lineageNodeSchema),
    edges: z.array(lineageEdgeSchema),
    paperMetrics: z.record(z.string(), lineagePaperMetricsSchema),
    lineTypeNames: lineTypeNamesSchema,
    pubNos: z.record(z.string(), z.number().int()),
    tagNames: z.record(z.string(), z.array(z.string())),
    /** [F-VISFB-61] 悬浮笔记图域行集（folderId 域隔离——服务端按请求域过滤；
     *  无 paper_id；62 号 UI 消费面） */
    floatingNotes: z.array(floatingNoteSchema)
  })
  .strict()
export type LineageGraphRes = z.infer<typeof lineageGraphResSchema>

// ── lineage 写四通道（LG-03 交互编辑：编辑会话暂存+点保存批量落库）────
/** [F-ALIGN-01] lineage/patch-node 请求（D1 通道拆分——2026-10-04 对齐批单元一）：
 *  旧节点写通道（upsert 整行形态）随脉络手动建点路径全退役删除（节点唯一来源=入库/移动
 *  两路——INV-NEW-1；新建形态在本 schema 结构性不可表达：id 必填+白名单外
 *  字段 strict 拒）。载荷=既有节点编辑 patch（合并语义：未携带字段保留——
 *  service 层 {...existing, ...patch} 合并落笔，非整行替换）；month/slot
 *  归一沿承 D-I-1（patch 触发组变=目标组 max+1，显式 slot 主权透写）。
 *  白名单=x/y/year/month/slot/title 六编辑字段——核心想法字段已随
 *  [A3 F-CONTRACTA-01 2026-10-04] 核心想法域全退役删除（语义由
 *  全文笔记 notes.contentMd 承接——对齐批临时含入面兑现）；tags 已随
 *  [A1b F-CONTRACTA-01 2026-10-04] 标签域退役删除（标签唯一源=文献库域）。
 *  folderId/paperId/created/updated 不可 patch（id=定位键；folderId=移动
 *  语义归 papers/move-folder；paperId=身份）。x/y/month null=清除语义
 *  （自动布局/未定月框）。
 *  [RR1/d1-N2] 值域单源注记：本 schema 为非派生链——patch 白名单窄化重写
 *  （id 必填+strict 需独立形状，不能自 lineageNodeUpsertSchema omit/
 *  extend 派生），year/month/slot 的 int/min/max 与 models/lineage 节点
 *  schema 人工对齐——漂移风险由 schemas.test 值域负锚锚定（month 13/slot
 *  -1 拒等在档）。 */
export const lineagePatchNodeReqSchema = z
  .object({
    id: z.string().min(1),
    x: z.number().nullable().optional(),
    y: z.number().nullable().optional(),
    year: z.number().int().nullable().optional(),
    month: z.number().int().min(1).max(12).nullable().optional(),
    slot: z.number().int().min(0).nullable().optional(),
    title: z.string().optional()
  })
  .strict()
export type LineagePatchNodeReq = z.infer<typeof lineagePatchNodeReqSchema>

/** remove-node/remove-edge 共用形（tags attach/detach 复用同 schema 先例） */
export const lineageIdReqSchema = z.object({ id: z.string().min(1) }).strict()
export type LineageIdReq = z.infer<typeof lineageIdReqSchema>

/** lineage/upsert-edge 请求：{from,to,label?,dashed?,color?,id?,via?}（守卫宿主
 *  =LG-01 service upsertEdge——IPC 只透传零守卫，拒绝 reason 经 CONFLICT 域错误
 *  透传 renderer toast；[F-LGRAPH-01②U8] kind/sub 退役——manual 单基型恒落库
 *  +视觉字段内联 dashed/color（缺省归一 repo：false/色板首色）；
 *  id 可选=F-LG15 label 后编辑更新语义（缺省=新建——既有新建载荷形状不变）；
 *  [F-LINEAGE-02] via 可选=手动调线路点（缺省不进载荷；不变量 ①②③校验在
 *  service 写面 validateLineageVia）。
 *  [F-CONSOL-02] 本 schema=models lineageEdgeUpsertSchema 派生；差异字段仅
 *  （edge：from/to 键名+label 可选）——规则单源 models */
export const lineageUpsertEdgeReqSchema = lineageEdgeUpsertSchema
  .omit({ fromNode: true, toNode: true })
  .extend({
    from: z.string().min(1),
    to: z.string().min(1),
    label: z.string().optional()
  })
  .strict()
export type LineageUpsertEdgeReq = z.infer<typeof lineageUpsertEdgeReqSchema>

/** [B4 L1 D2 §5.4] lineage/upsert-line-types 请求：{folderId, names}——色行名
 *  按 folder 存储（键 `lineTypeNames:<folderId>`；原纯 names 数组载荷退役）。
 *  names 恰 6 行强校验 schema 单源=models/lineage lineTypeNamesSchema（ipc/
 *  schemas 仅派生，模型字段定义禁二次定义）；Res=names 数组（models
 *  lineTypeNamesSchema——空名归一后回显，service 写边界） */
export const lineageUpsertLineTypesReqSchema = z
  .object({ folderId: z.string().min(1), names: lineTypeNamesSchema })
  .strict()
export type LineageUpsertLineTypesReq = z.infer<typeof lineageUpsertLineTypesReqSchema>

// ── export_ corpus（C-02：md 语料导出——ADR-0011 v1.1 口径）──────────
/** 单篇语料导出（与 reportReq 同形：目标文献 id）。
 *  [F-LIBUI-01 ⑨] corpusSetReq/Res 已随 export/corpus-set 通道退役删除
 *  （用户 D4 裁决 2026-09-29） */
export const corpusReqSchema = z.object({ paperId: z.string().min(1) }).strict()

// ── tags ────────────────────────────────────────────────────────
export const tagWithCountSchema = tagSchema.extend({ paperCount: z.number().int().min(0) })
/** [F-TAGS-02 / F-DBCAMP-01 DB-1 U4] tags/list 请求：folderId 必填（无「全域
 *  并集」消费面——lineageGraphReqSchema :306 形态参考但必填非 optional；
 *  通道数不变 Req 形状变——api-surface pin 62 恒定） */
export const tagListReqSchema = z.object({ folderId: z.string().min(1) }).strict()
// [T4 小挂账] 标签名上限=TAG_NAME_MAX 单源（models/tag——渲染层四输入点 maxLength 同源）；
// [F-TAGS-02 / DB-1 U4] +folderId 域参（tags 按文件夹完全隔离——2026-10-08 晨裁决）
export const tagNameReqSchema = z
  .object({ folderId: z.string().min(1), name: z.string().min(1).max(TAG_NAME_MAX) })
  .strict()
export const attachTagReqSchema = z
  .object({ paperId: z.string().min(1), tagId: z.string().min(1) })
  .strict()
export const detachTagReqSchema = attachTagReqSchema
/** P7E-01 标签生命周期三请求（delete） */
export const tagIdReqSchema = z.object({ tagId: z.string().min(1) }).strict()
/** P7E-01 rename（name 与 upsert 同界：min(1) 拦不住纯空格，service 层再 trim 判空；
 *  [T4 小挂账] 上限=TAG_NAME_MAX 单源（models/tag） */
export const renameTagReqSchema = z
  .object({ tagId: z.string().min(1), name: z.string().min(1).max(TAG_NAME_MAX) })
  .strict()
/** P7E-01 merge（source===target 的业务拒绝在 service——zod 表达不了跨字段） */
export const mergeTagReqSchema = z
  .object({ sourceId: z.string().min(1), targetId: z.string().min(1) })
  .strict()
/** [F-TAGS-01] setColor（color=六位小写 hex 或 null=恢复默认——schema 单源
 *  models/tag tagColorSchema；小写正规化防御在 service 同口径不双标） */
export const tagSetColorReqSchema = z
  .object({ tagId: z.string().min(1), color: tagColorSchema })
  .strict()

// ── notes ───────────────────────────────────────────────────────
// [A2 F-CONTRACTA-01 2026-10-04] title 停用：noteSaveReq 收紧为
// paperId+contentMd 两项（原 title 项与 NOTE_TITLE_MAX 界常量随字段退役）
export const noteGetResSchema = noteSchema.nullable()
export const noteSaveReqSchema = z
  .object({ paperId: z.string().min(1), contentMd: z.string() })
  .strict()
  .extend({ expected: readerNoteExpectationSchema.optional() })
export const noteIdReqSchema = z.object({ noteId: z.string().min(1) }).strict()

// ── workspaces（R1-WS1 课题域——ADR-0018 库级分目录；路径永不跨 IPC）────
// [T3-P2] paperCount=课题文献计数（课题弹层「N 篇」/课题管理页卡片数据源——一课题一库，
// main 侧逐课题库 COUNT 注入 list 返回；[B5 C 2026-11-25] 状态条消费面随整删退役——用户裁决，设计稿外）
export const workspaceItemSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    createdAt: z.string().min(1),
    paperCount: z.number().int().min(0)
  })
  .strict()
export type WorkspaceItem = z.infer<typeof workspaceItemSchema>

/** 课题名长度上限（单一真相源：schema 校验与 WS2 输入框 maxLength 同源消费——TAG_NAME_MAX 同型） */
export const WORKSPACE_NAME_MAX = 40

export const workspaceListResSchema = z
  .object({
    items: z.array(workspaceItemSchema),
    currentId: z.string().min(1)
  })
  .strict()

export const workspaceCreateReqSchema = z
  .object({ name: z.string().min(1).max(WORKSPACE_NAME_MAX) })
  .strict()

export const workspaceCreateResSchema = z.object({ id: z.string().min(1) }).strict()

export const workspaceRenameReqSchema = z
  .object({ id: z.string().min(1), name: z.string().min(1).max(WORKSPACE_NAME_MAX) })
  .strict()

export const workspaceSwitchReqSchema = z.object({ id: z.string().min(1) }).strict()

// ── settings ────────────────────────────────────────────────────
/** 界面缩放三档（R2-SET1）：small=100% 现状零迁移；数值映射单源=UI_SCALE（CSS 变量 --ui-scale 消费） */
export const uiScaleSchema = z.enum(['small', 'medium', 'large'])
export type UiScale = z.infer<typeof uiScaleSchema>
export const UI_SCALE: Record<UiScale, number> = { small: 1, medium: 1.1, large: 1.25 }

// AI 域 13 通道 schema=ai-schemas.ts——U2 接线 api-surface 时直引
export const appSettingsSchema = z
  .object({
    contactEmail: z.string().email(), // 开放 API 礼貌池标识
    // 主题两档（B1 暗色退役）：枚举 light/sepia，默认 light；存量
    // settings.json theme:'dark'/'system' 由 settings.service 读侧迁移为 light
    theme: z.enum(['light', 'sepia']).default('light'),
    uiScale: uiScaleSchema.default('small'),
    // [F-DBCAMP-01 DB-2 U1] AI 域预算档（默认值单源=AI_BUDGET_DEFAULTS）。
    // [R6] default 用函数形+structuredClone——每次 parse 独立深副本，防 parse
    // 输出共享模块常量引用被消费方原地污染（显式防御；zod 值形 default 在
    // 3.25 实测亦隔离，函数形=契约自证不依赖 zod 版本行为）
    // [U2 挂账④] 值形 default 深隔离=zod 3.25.76 内建行为（2026-10-10 U1 回炉探针实证）；structuredClone 逐 parse 为显式防御双层
    aiBudgets: aiBudgetsSchema.default(() => structuredClone(AI_BUDGET_DEFAULTS))
  })
  .strict()
export type AppSettings = z.infer<typeof appSettingsSchema>

export const netDiagItemSchema = z
  .object({
    host: z.string(),
    ok: z.boolean(),
    latencyMs: z.number().int().min(-1) // -1 表示超时/失败
  })
  .strict()
export const netDiagResSchema = z.array(netDiagItemSchema)

// ── folders（[F-FOLDER-01] 文件夹域——models/folder 单源；通道四条+papers 移动）──
export {
  folderSchema,
  folderCreateReqSchema,
  folderRenameReqSchema,
  folderDeleteReqSchema,
  paperMoveReqSchema
} from '../models/folder'

// ── papers（[F-UIRES-01 批 B] 文献域删除载荷；[F-DBCAMP-01 DB-1 U2 / F-STAR-01]
//    星标切换载荷——models/paper 单源）──
export { paperDeleteReqSchema, paperSetStarredReqSchema } from '../models/paper'

// ── snapshot（[F-DBCAMP-01 DB-3 U2] 快照导出面五通道——syncKey 本库密钥显形=
//    §13.9-1 b 案已裁：用户显式打开设置页面才可见，经 preload 白名单桥取）──
/** get-sync-key 响应：bundle=`<owner_id>:<sync_key>`（36+1+64=101 字符——QR 载荷） */
export const syncKeyInfoResSchema = z
  .object({
    ownerId: z.string().min(1),
    syncKey: z.string().min(1),
    bundle: z.string().min(1)
  })
  .strict()
export type SyncKeyInfo = z.infer<typeof syncKeyInfoResSchema>

/** export-to-file 响应：落盘路径（main 系统对话框产生——INV-07）+卷序号+九表行数
 *  （table_counts 键集=导出面九表，闸①锁定语义——服务侧保证，schema 记整数计数） */
export const snapshotExportResSchema = z
  .object({
    filePath: z.string(),
    snapshotSeq: z.number().int().min(1),
    tableCounts: z.record(z.string(), z.number().int().min(0))
  })
  .strict()
export type SnapshotExportRes = z.infer<typeof snapshotExportResSchema>

/** import-peer-key 请求：bundle=`<uuid>:<64-hex>`（正则校验在 service——形态
 *  锚=shared/models/app-meta OWNER_ID_PATTERN） */
export const importPeerKeyReqSchema = z.object({ bundle: z.string().min(1) }).strict()
export type ImportPeerKeyReq = z.infer<typeof importPeerKeyReqSchema>

export const importPeerKeyResSchema = z.object({ ownerId: z.string().min(1) }).strict()

/** 已导入对端密钥行（importedAt=导入时刻 ISO） */
export const peerKeyItemSchema = z
  .object({ ownerId: z.string().min(1), importedAt: z.string().min(1) })
  .strict()
export type PeerKeyItem = z.infer<typeof peerKeyItemSchema>

export const listPeerKeysResSchema = z.object({ peers: z.array(peerKeyItemSchema) }).strict()
export type ListPeerKeysRes = z.infer<typeof listPeerKeysResSchema>

export const removePeerKeyReqSchema = z.object({ ownerId: z.string().min(1) }).strict()
export type RemovePeerKeyReq = z.infer<typeof removePeerKeyReqSchema>

export const removePeerKeyResSchema = z.object({ removed: z.boolean() }).strict()

// ── snapshot 导入合并面（[F-DBCAMP-01 DB-3 U3] snapshot 域第 6 通道
//    import-from-file——设计 §13.2 六闸+拒收可见性；简报③-1）─────────────
/** 拒收原因码枚举单源（§13.2 逐字十码——renderer 中文映射共用本导出） */
export const SNAPSHOT_IMPORT_REJECT_REASONS = [
  'self_reimport',
  'struct_invalid',
  'version_mismatch',
  'schema_newer',
  'hmac_fail',
  'decrypt_fail',
  'seq_stale',
  'seq_conflict',
  'hash_mismatch',
  'counts_mismatch'
] as const
export type SnapshotImportRejectReason = (typeof SNAPSHOT_IMPORT_REJECT_REASONS)[number]

/** 六闸应用统计（A7 首例 entity/id 随 stats 供 toast 展示——明细数组不上 Res，
 *  量级与通道面约束〔③-6 首例需求与 ③-1 Res 形状的票内对账，自裁申报在档〕） */
export const snapshotImportStatsSchema = z
  .object({
    inserted: z.number().int().min(0),
    updated: z.number().int().min(0),
    skippedStale: z.number().int().min(0),
    skippedRevive: z.number().int().min(0),
    deleted: z.number().int().min(0),
    a7Conflicts: z.number().int().min(0),
    /** [B4 L1 §7.5] 段三「删事件代际被活行超越」计数——可选键=仅命中时在场
     *  （零值不占 Res 形状；a7First* 同型） */
    skippedSuperseded: z.number().int().min(0).optional(),
    a7FirstEntity: z.string().min(1).optional(),
    a7FirstId: z.string().min(1).optional()
  })
  .strict()
export type SnapshotImportStats = z.infer<typeof snapshotImportStatsSchema>

/** import-from-file 响应：rejected 时 reason 必携、ownerId/snapshotSeq=自称值
 *  （struct_invalid 不可解析则缺省）；applied 且幂等 no-op 出口时 noop=true+
 *  stats 全零（闸③ a 分支——整卷零副作用） */
export const snapshotImportResSchema = z
  .object({
    outcome: z.enum(['applied', 'rejected']),
    reason: z.enum(SNAPSHOT_IMPORT_REJECT_REASONS).optional(),
    ownerId: z.string().optional(),
    snapshotSeq: z.number().int().optional(),
    noop: z.boolean().optional(),
    stats: snapshotImportStatsSchema.optional()
  })
  .strict()
export type SnapshotImportRes = z.infer<typeof snapshotImportResSchema>

// ── folders.changed / lineage.changed 事件（[F-FOLDER-01] main→renderer 单向；
//    载荷=空对象——纯失效通知（renderer 重拉 folders.list/lineage.graph），
//    不携带数据防双真相）──────────────────────────────────────────
export const foldersChangedEventSchema = z.object({}).strict()
export type FoldersChangedEvent = z.infer<typeof foldersChangedEventSchema>
export const lineageChangedEventSchema = z.object({}).strict()
export type LineageChangedEvent = z.infer<typeof lineageChangedEventSchema>

// ── system（外链经守卫后由系统浏览器打开）──────────────────────────
export const openExternalReqSchema = z.object({ url: z.string().min(1).max(2048) }).strict()

/** 退出拦截 dirty 上报（TABS-04：renderer 聚合信号变化沿 push 到 main 缓存）。
 *  [F-FOLDER-01] +lineagePending（可选缺省=false——旧载荷零破坏）：renderer
 *  脉络写队列 pending 信号（INV-91 S1 队列闸单源——folders/papers.move 写
 *  与 lineage autosave 队列 pending 单点互斥的 main 侧判定源） */
export const setQuitDirtyReqSchema = z
  .object({ dirty: z.boolean(), lineagePending: z.boolean().optional() })
  .strict()

// ── system window-control（R2-SH3 frameless 标题栏：action 枚举只住此处——
//    renderer 经 api-surface 类型推导复用，禁手写第二份）────────────────
export const windowControlActionSchema = z.enum(['minimize', 'maximize-toggle', 'close', 'get-state'])
export type WindowControlAction = z.infer<typeof windowControlActionSchema>

export const windowControlReqSchema = z.object({ action: windowControlActionSchema }).strict()
export type WindowControlReq = z.infer<typeof windowControlReqSchema>

/** maximize 状态推送（main→renderer 单向：win.on('maximize'/'unmaximize') 沿） */
export const windowStateEventSchema = z.object({ maximized: z.boolean() }).strict()
export type WindowStateEvent = z.infer<typeof windowStateEventSchema>

// ── [F-VISFB-14] 退出握手 flush 面（main→renderer 事件 + renderer→main 回执）──
/** 退出握手 flush 请求事件（main→renderer 单向）：requestId=本次握手关联键
 *  （迟到回执按 id 丢弃——超时降级后不误伤后续握手） */
export const quitFlushEventSchema = z.object({ requestId: z.string().min(1) }).strict()
export type QuitFlushEvent = z.infer<typeof quitFlushEventSchema>

/** [F-VISFB-64] 退出握手中止事件（main→renderer 单向）：C→I（用户取消确认）时
 *  发出；requestId=epoch 水线——bridge 废止不超过该 id 的活动 epoch 并解冻用户
 *  写（迟到 abort 不误伤后续关闭序列，设计稿 §④ W-03 A 层） */
export const quitFlushAbortEventSchema = z.object({ requestId: z.string().min(1) }).strict()
export type QuitFlushAbortEvent = z.infer<typeof quitFlushAbortEventSchema>

/** 退出握手 flush 回执（renderer→main invoke）：stillDirty=收口后最新 dirty
 *  判定（INV-141：fulfilled≠已落库——收口后一律查态，非任一 promise 兑现值） */
export const quitFlushReportReqSchema = z
  .object({ requestId: z.string().min(1), stillDirty: z.boolean() })
  .strict()

export const windowControlResSchema = z.object({ ok: z.literal(true), maximized: z.boolean() }).strict()
export type WindowControlRes = z.infer<typeof windowControlResSchema>

// ── figures（[F-VISFB-43] 图表提取管线——renderer 提取+IPC 回存；蓝本=00B）──
/** 消费面清单项（协议 URL 由 renderer 拼 app-file://<paperId>/figures/<figureId>） */
export const figureItemSchema = z
  .object({
    figureId: z.string().min(1),
    page: z.number().int().min(1),
    width: z.number().int().min(1),
    height: z.number().int().min(1)
  })
  .strict()
export type FigureItem = z.infer<typeof figureItemSchema>

/** job 三态视图（缺席=null——「从未提取」与「提取过零资产」可区分，failed≠empty） */
export const figureJobViewSchema = z
  .object({
    status: z.enum(['pending', 'ready', 'failed']),
    excess: z.number().int().min(0),
    failedCount: z.number().int().min(0)
  })
  .strict()
export type FigureJobView = z.infer<typeof figureJobViewSchema>

export const figuresListResSchema = z
  .object({ figures: z.array(figureItemSchema), job: figureJobViewSchema.nullable() })
  .strict()
export type FiguresListRes = z.infer<typeof figuresListResSchema>

/** 桥件提取输入（pending 单集——App 提取桥启动/事件沿重拉） */
export const figuresPendingItemSchema = z
  .object({ paperId: z.string().min(1), sha256: z.string().min(1) })
  .strict()
export const figuresPendingResSchema = z.object({ jobs: z.array(figuresPendingItemSchema) }).strict()
export type FiguresPendingRes = z.infer<typeof figuresPendingResSchema>

/** 会话开单（null=非 pending/无单——桥件跳过该篇） */
export const figuresBeginResSchema = z
  .object({ token: z.string().min(1), sha256: z.string().min(1) })
  .strict()
  .nullable()
export type FiguresBeginRes = z.infer<typeof figuresBeginResSchema>

/** 逐资产分笔回存（bytes=PNG；digest=sha256(bytes) hex64——42 storeFigure 守卫对齐） */
export const figureStoreReqSchema = z
  .object({
    token: z.string().min(1),
    digest: z.string().length(64),
    bytes: z.instanceof(Uint8Array),
    page: z.number().int().min(1),
    width: z.number().int().min(1),
    height: z.number().int().min(1),
    ctmX: z.number(),
    ctmY: z.number(),
    ctmW: z.number().min(1e-6),
    ctmH: z.number().min(1e-6)
  })
  .strict()
export const figureStoreResSchema = z
  .object({ stored: z.boolean(), figureId: z.string().nullable(), reason: z.string().nullable() })
  .strict()
export type FigureStoreRes = z.infer<typeof figureStoreResSchema>

/** 会话终结（failed=renderer 侧失败计数——与服务端聚合相加后落账） */
export const figuresCompleteReqSchema = z
  .object({ token: z.string().min(1), excess: z.number().int().min(0), failed: z.number().int().min(0) })
  .strict()
export const figuresCompleteResSchema = z.object({ status: z.enum(['ready', 'failed']) }).strict()
export type FiguresCompleteRes = z.infer<typeof figuresCompleteResSchema>
