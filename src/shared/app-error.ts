/**
 * 统一错误模型 —— 跨 IPC 的唯一错误形状（契约，已冻结）。
 *
 * 规则：
 * - 所有 IPC 响应都是 Result<T>；异常堆栈禁止跨进程（安全 §6.3）
 * - AppErrorCode 是封闭枚举，新增需走 ADR 并在提交说明申报
 * - NotImplementedError 是骨架期的受控占位：每个实例必须携带工单号，
 *   CI 由 scripts/check-tickets.mjs 校验工单号真实存在且为 open（防作弊 K3）
 */

export type AppErrorCode =
  | 'NOT_IMPLEMENTED' // 工单未完成（骨架期受控占位）
  | 'INVALID_REQUEST' // 请求未通过 zod 校验
  | 'NOT_FOUND' // 目标资源不存在
  | 'CONFLICT' // 唯一性冲突（如重复标签）；含跨域挂接冲突（019 触发器域违约映射——F-DBCAMP-01 DB-4/R3）
  | 'DUPLICATE_FILE' // 相同 sha256 的 PDF 已存在
  | 'UNSUPPORTED_FILE' // 非 PDF 或损坏文件
  | 'IO_ERROR' // 本地文件读写失败
  | 'DB_ERROR' // SQLite 错误
  | 'NETWORK_ERROR' // 出网失败（含超时）
  | 'RATE_LIMITED' // 上游限流（429）
  | 'UPSTREAM_ERROR' // 上游返回异常数据
  | 'PARSE_ERROR' // 解析失败（PDF/PDF 元数据/BibTeX 上游 JSON）
  | 'CANCELLED' // 用户取消（如关闭对话框）
  | 'EXPORT_BUSY' // 导出会话单飞：进行中拒绝第二会话（INV-18，AI-03 落地）
  | 'INTERNAL' // 未预期错误（兜底）

/** [F-FOLDERFLOW-01] 导入因来源失效中止，但已有文献入库。仅作为 AppError.reason 传递。 */
export const IMPORT_PARTIAL = 'IMPORT_PARTIAL'

export interface AppError {
  code: AppErrorCode
  /** 面向用户的中文消息（可直接展示） */
  message: string
  /** 可选调试细节（不含堆栈） */
  detail?: string
  /** [F-VISFB-65 单元二] 结构化拒因（同 code 下的细分通道——W-12：Result 信封
   *  =结构化数据序列化，reason 随 error 对象走不丢）。值域=受控串（新增值须
   *  在发射点登记）：'GHOST_FOLDER'=悬浮笔记目标文件夹已删（floating-notes
   *  ghost-folder 拒点唯一发射）；[B4 L1] CONFLICT 下四个 history-unit 拒因
   *  （'HISTORY_STALE'=当前实体与预期端态语义指纹不符、'HISTORY_FOLDER_MISSING'/
   *  'HISTORY_PAPER_MISSING'=恢复目标的文件夹/文献已删、'HISTORY_GRAPH_INVALID'=
   *  最终图结构守卫拒绝——语义注释见发射点 lineage-history-unit.service；值域单源
   *  ＝[用户裁决 R12 / 回炉 W-D2c] HISTORY_UNIT_CONFLICT_REASONS，
   *  src/shared/ipc/lineage-history.schemas）。
   *  在场=串；缺席=键不存在（err() 两形同纪律） */
  reason?: string
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError }

/** 工单号类型别名（真实校验在 tickets/registry，shared 不依赖进程层） */
export type TicketId = string

export function ok<T>(data: T): Result<T> {
  return { ok: true, data }
}

export function err(code: AppErrorCode, message: string, detail?: string): Result<never> {
  return { ok: false, error: detail === undefined ? { code, message } : { code, message, detail } }
}

/** AppErrorCode 全集（toAppError 的结构化识别用；新增码必须同步这里）。
 *  导出+as const satisfies（零行为变更）：tests/contracts/app-error-closure.test.ts
 *  据此做封闭性双向机检——字面量联合 ⟷ AppErrorCode 类型级 Equal + 运行时
 *  全集对账（类型/数组任一侧单边扩码即编译红或测试红，封闭枚举不再靠肉眼） */
export const APP_ERROR_CODES = [
  'EXPORT_BUSY',
  'NOT_IMPLEMENTED',
  'INVALID_REQUEST',
  'NOT_FOUND',
  'CONFLICT',
  'DUPLICATE_FILE',
  'UNSUPPORTED_FILE',
  'IO_ERROR',
  'DB_ERROR',
  'NETWORK_ERROR',
  'RATE_LIMITED',
  'UPSTREAM_ERROR',
  'PARSE_ERROR',
  'CANCELLED',
  'INTERNAL'
] as const satisfies readonly AppErrorCode[]

function asAppErrorCode(v: unknown): AppErrorCode | undefined {
  return typeof v === 'string' && APP_ERROR_CODES.includes(v as AppErrorCode)
    ? (v as AppErrorCode)
    : undefined
}

/** 将任意抛出的异常折叠为 AppError（main 侧 IPC 出口统一使用） */
export function toAppError(e: unknown): AppError {
  if (e instanceof NotImplementedError) {
    return { code: 'NOT_IMPLEMENTED', message: e.message, detail: `工单 ${e.ticket}` }
  }
  if (e instanceof Error) {
    // 结构化域错误（FileStoreError/HttpFetchError 等带 code 字段）：保留 code 与
    // 面向用户的消息——前端要按码分支（取消/重试/提示差异），一律折叠 INTERNAL 会埋掉语义。
    // [F-VISFB-65 单元二] reason（串）随域错误透传（W-12——非串丢弃防任意注入）
    const code = asAppErrorCode((e as { code?: unknown }).code)
    if (code !== undefined) {
      const reason = (e as { reason?: unknown }).reason
      return typeof reason === 'string' ? { code, message: e.message, reason } : { code, message: e.message }
    }
    return { code: 'INTERNAL', message: '发生未预期的内部错误', detail: e.message }
  }
  return { code: 'INTERNAL', message: '发生未预期的内部错误', detail: String(e) }
}

/** 判别帮助：Result 值窄化 */
export function isOk<T>(r: Result<T>): r is { ok: true; data: T } {
  return r.ok
}

/**
 * 受控占位异常：骨架期所有未完成工单的实现体抛出它。
 * 错误消息中包含工单号，npm run tickets:check 会扫描比对注册表。
 */
export class NotImplementedError extends Error {
  readonly ticket: TicketId

  constructor(ticket: TicketId, what?: string) {
    super(
      `[${ticket}] 模块尚未实现${what ? '：' + what : ''}。` +
        '请按文件头部规约完成实现；完成后在 tickets/registry.ts 翻状态。'
    )
    this.name = 'NotImplementedError'
    this.ticket = ticket
  }
}

/**
 * 骨架期对象占位：任何方法/属性访问时才抛 NotImplementedError。
 * 用于服务/仓储工厂——保证 bootstrap 装配不炸、未接线的调用才报"工单未完成"。
 * 实现工单时整体替换为真实对象。
 */
export function unimplementedObject<T extends object>(ticket: TicketId, what: string): T {
  return new Proxy({} as T, {
    get(_target, prop) {
      throw new NotImplementedError(ticket, `${what}.${String(prop)}`)
    }
  })
}
