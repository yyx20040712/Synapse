/**
 * [W9⑥] lineage-note-draft-identity —— 悬浮笔记写的来源语境与运行时草稿身份
 * （w9-impl-plan §3.1 第四条：用户草稿、原样重读、恢复副本不能按函数名分类
 * ——同一写入口按显式来源语境分派，不按调用方函数名判定）。
 *
 * ── 来源语境（同步写点携带；隔离路由据此分派）──
 * - 'user'：用户创建/编辑/拖动的同步提交（submitDraft/createNoteAt/use-note-drag
 *   在调用 noteOps 前包裹）→隔离接纳（W1 单元）；
 * - 'residual'：卸载残稿交接（settleNoteDraftResidual——收口写，非新用户输入）
 *   →按**捕获时**图代/结构失效代结算（至多按原意图一次）；
 * - 'recovery-replay'：W7c 恢复重放建笔记（use-note-draft-restore-ctl）→**不**
 *   走隔离（原业务写经既有 B8 链发生，不生成第二条用户记录/旧代定位）。
 * - 无语境（null）：一切未知调用方保持既有 B8 行为（不隔离——只停已接形状的
 *   recorder push；未接形状不换游标）。豁免域（quit 收口 ②.5）经同步包裹自然
 *   携带 'user'——语境不跨 await，重入嵌套恢复外层。
 *
 * ── 运行时草稿身份（快照给恢复层仍投影原 schema——shared/recovery 不改）──
 * setNoteDraftSnapshot 置位（真实编辑落快照）时随捕获 {workspace,folderId,图代,
 * 结构失效代,noteId,revision,source}；残稿交接据此核对 owner 会话身份与冻结
 * originInstance/epoch——跨代相同 id/text 不共用身份；清快照即清身份。
 */
export type LineageNoteWriteSource = 'user' | 'residual' | 'recovery-replay'

export interface NoteWriteSourceContext {
  source: LineageNoteWriteSource
  /** 捕获时图会话代（residual=原编辑会话代；user/recovery 不携带——user 由
   *  lane 自会话现值冻结，recovery 不入隔离） */
  sessionGeneration?: number
  /** 捕获时图结构失效代（residual 原意图 epoch——已推进=交接拒绝不覆盖） */
  epochAtCapture?: number
  /** 捕获时工作区（residual 比对——已切工作区不代旧工作区发写） */
  workspaceId?: string
  /** [W9⑥-B1 返工] 捕获时图域（residual 冻结 folderId 的来源——不取执行时
   *  gesture.row.folderId 现值：跨图/换代同 id 时行属于他图/新代，不是原 owner） */
  folderId?: string
}

let current: NoteWriteSourceContext | null = null

/** 同步包裹写点：语境只在 fn() 同步执行期有效（不跨 await；嵌套恢复外层） */
export function runWithNoteWriteSource<T>(ctx: NoteWriteSourceContext, fn: () => T): T {
  const prev = current
  current = ctx
  try {
    return fn()
  } finally {
    current = prev
  }
}

/** 现值读（noteOps 三动作接纳段读取；null=无语境=既有 B8 行为） */
export function currentNoteWriteSource(): NoteWriteSourceContext | null {
  return current
}

/** 运行时草稿身份（单槽——恰一编辑会话；null=无草稿或已清） */
export interface NoteDraftIdentity {
  workspaceId: string
  folderId: string
  sessionGeneration: number
  epoch: number
  noteId: string
  revision: number
  source: LineageNoteWriteSource
}

let identity: NoteDraftIdentity | null = null

/** 身份捕获/清除（setNoteDraftSnapshot 单写点调用——快照与身份同生共死） */
export function captureNoteDraftIdentity(next: NoteDraftIdentity | null): void {
  identity = next
}

/** 残稿交接读（settleNoteDraftResidual——null=身份缺席：退回既有 B8 交接，不
 *  借 owner 现值伪造原代身份〔跨代不共用身份〕） */
export function noteDraftIdentity(): NoteDraftIdentity | null {
  return identity
}
