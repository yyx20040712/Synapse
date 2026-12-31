/**
 * save-status —— 保存状态推导（纯函数，显示诚实性契约的单一推导点）。
 *
 * [SR-NOTE-01 / F-VISFB-13 / R21] 保存中、失败、待写、落定按顺序判定。
 * 落定只改变操作可用性，不能广播成功，也不代表当前文件夹已定稿。
 * detectSaveFailed 仍按周期终点的 savedAt 推进判断（INV-04）。
 */
export const SAVE_LABEL = {
  saved: '', pending: '待保存', saving: '保存中', failed: '保存失败', unknown: '结果待确认'
} as const
export const SAVE_PAPER = '保存本篇'
export const SAVE_COMMAND = '保存'

/** 空闲状态没有播报文字；pending 来自 store 中尚未写入的草稿镜像。 */
export const NOTE_SAVE_LABEL = {
  saved: SAVE_LABEL.saved, saving: SAVE_LABEL.saving, failed: SAVE_LABEL.failed, dirty: '未保存'
} as const

export function deriveSaveStatus(saving: boolean, saveFailed: boolean, pending: boolean): string {
  const state = deriveSaveUiState(saving, saveFailed, pending)
  return state === 'saving' ? `${SAVE_LABEL.saving}…` : NOTE_SAVE_LABEL[state]
}

/**
 * [F-VISFB-13] 四态钮规范态（§0-2 锁定裁决的机器形态——SaveStateButton 消费）：
 * dirty=彩色可点（点击即存）/saved=灰色 disabled/saving=spinner 禁用/
 * failed=红+短文本「重试」可点。状态和文案分开，不能按文字判定是否可以保存。
 */
export type SaveUiState = 'dirty' | 'saving' | 'saved' | 'failed'

/**
 * [F-VISFB-13] 编辑器草稿态（use-annotation-draft 的 SaveState 结构对齐联合
 * ——本文件驻 renderer/shared 不 import feature，防分层倒挂；两处联合须同步改）
 */
export type EditorSaveState = 'clean' | 'dirty' | 'saving' | 'saved' | 'failed'

/** [F-VISFB-13] notes 轴四态推导（deriveSaveUiState 同优先级：saving > failed > dirty > saved） */
export function deriveSaveUiState(saving: boolean, saveFailed: boolean, pending: boolean): SaveUiState {
  if (saving) return 'saving'
  if (saveFailed) return 'failed'
  if (pending) return 'dirty'
  return 'saved'
}

/**
 * [B4-A R2 §10.1] 保存对象聚合输入（IO 轴 + U 轴分列——INV-187「定稿≠落库」）：
 * - busy：finalize/flush/history 在途（普通写 saving 不置 busy——§10.4）
 * - error：无在途时的可重试 IO 错误（annotations 失败残留/notes saveFailed）
 * - pending：待写（queue/草稿 pending——Q 面；无在途时可点保存收口）
 * - unfinalized：自最近一次显式保存后有新编辑/undo/redo（灰点轴——不表示
 *   queue 非空；即使 Q0 也可点）
 */
export interface SaveAggregateInput {
  busy: boolean
  error: boolean
  pending: boolean
  unfinalized: boolean
}

/**
 * [B4-A R2 §10.1] IO+U→SaveUiState 单源（保存钮/命令状态消费）：
 * - saving：有 finalize/flush/history 在途；
 * - failed：无在途且有可重试 IO 错误；
 * - dirty：无在途无 IO 错误且 unfinalized=true——即使 Q0 也可点（idle-flush
 *   落库后仍 dirty）；pending 面（Q1 无在途）并入 dirty 可点档（保存=收口）；
 * - saved：unfinalized=false 且无 IO 工作——禁用。
 * 优先级 saving > failed > dirty > saved（与既有四态钮族一致）。
 */
export function aggregateSaveUiState(input: SaveAggregateInput): SaveUiState {
  if (input.busy) return 'saving'
  if (input.error) return 'failed'
  if (input.unfinalized || input.pending) return 'dirty'
  return 'saved'
}

/** [F-VISFB-13] failed 态显式无障碍名单源（可见文字「重试」开头形——WCAG 2.5.3 label-in-name） */
export const RETRY_A11Y = '重试——上次保存失败'

/** [F-VISFB-13] 四态钮视图模型（钮呈现单源——组件禁散落 if-else 态逻辑）：
 *  R21：普通态和禁用态都用保存命令及软盘；在途用 spinner，失败保留重试。 */
export interface SaveButtonView {
  /** 皮肤变体（theme-buttons.css .syn-btn-<variant> 类单源） */
  variant: 'primary' | 'secondary' | 'danger'
  disabled: boolean
  /** spinner 呈现（saving 格图形编码——在场时 icon 不渲染） */
  spinner: boolean
  icon: 'save' | 'retry'
  /** 按钮文本（成功后保留命令名，不播报结果） */
  text: string
  /** 态语可见性：false=sr-only（A4）；failed=true（短文本「重试」可点重试） */
  visibleText: boolean
  /** 悬停提示（title 与态语义同源；aria/title 保留=§0-2——title/aria-label
   *  恒同源单值：F-UIRES-02 批 B 同源条款+failed 态可见文字「重试」开头形） */
  title: string
}

/** [F-VISFB-13] 四态→钮视图推导（纯函数 O(1)，无重同步计算——状态切换反馈 ≤100ms 判据的地基） */
export function deriveSaveButtonView(state: SaveUiState): SaveButtonView {
  switch (state) {
    case 'dirty':
      return { variant: 'primary', disabled: false, spinner: false, icon: 'save', text: SAVE_COMMAND, visibleText: false, title: '立即保存' }
    case 'saving':
      return { variant: 'secondary', disabled: true, spinner: true, icon: 'save', text: SAVE_LABEL.saving, visibleText: false, title: SAVE_LABEL.saving }
    case 'saved':
      return { variant: 'secondary', disabled: true, spinner: false, icon: 'save', text: SAVE_COMMAND, visibleText: false, title: SAVE_COMMAND }
    case 'failed':
      return { variant: 'danger', disabled: false, spinner: false, icon: 'retry', text: '重试', visibleText: true, title: RETRY_A11Y }
  }
}

/** 周期结束失败判定（单一判定点，纯函数锁定）：saving true→false 的终点帧按
 *  savedAt 是否推进裁决（INV-04：失败不推进 savedAt）；非终点帧返回 null
 *  （不动失败态——savedAt 前进来源含合并落地，不能证明本面板周期成功） */
export function detectSaveFailed(
  prevSaving: boolean,
  saving: boolean,
  prevSavedAt: string | null,
  savedAt: string | null
): boolean | null {
  if (!prevSaving || saving) return null
  return prevSavedAt === savedAt
}
