/**
 * [F-SLIMB4A-01 拆件；F-VISFB-12] use-text-draft-registry-binding —— 文本控制器
 * 挂载绑定 hook（自 annotation-draft-registry 拆出 2026-11-25：注册表件回归「全部
 * 导出为纯函数、无 React 依赖」，React 例外面=本件；行为零变——语句原样迁驻，
 * annotation-draft-flush/editor 族全量零改即绿）。
 *
 * ── 接口层 ──
 * - export interface TextDraftBindingDeps / TextDraftRetryBinding
 * - export function useTextDraftRegistryBinding(deps): void
 *
 * ── 架构层 ──
 * - reader/interact 域 React 适配件：只 import react、annotation-draft-registry
 *   （注册表函数）与 annotation-draft-retry（[F-CLOSERETRY-01] 重试身份叶子——同样
 *   无 React、不引 store）；唯一消费方 use-annotation-draft。注册表语义（草稿表/
 *   flush 句柄表/写侧守卫/删除侧）见 annotation-draft-registry 头注，重试身份语义见
 *   annotation-draft-retry 头注。
 */
import { useLayoutEffect } from 'react'
import type { Annotation } from '@shared/models/annotation'
import {
  type AnnotationDraftFlush,
  registerDraftFlush,
  saveAnnotationDraft,
  takeAnnotationDraft,
  unregisterDraftFlush,
  type AnnotationDraftRawPreflush
} from './annotation-draft-registry'
import {
  bindAnnotationDraftRetry,
  detachAnnotationDraftRetry,
  type AnnotationDraftKey,
  type DetachedDraftWrite
} from './annotation-draft-retry'
import { notifyDraftIo } from './draft-io-state'

/**
 * [B4-A R1 §11.1] 文本控制器挂载绑定（use-annotation-draft 的注册表接线——
 * 草稿、flush 句柄与文本 target 身份适配；状态机驻控制器）。useLayoutEffect
 * （key=草稿注册表键）：①attach（存活位复位+注册表订阅——StrictMode 重挂回真）
 * ②恢复（H1）卸载草稿命中且≠服务器值→恢复值+态 ③flush 句柄注册（finalize/quit/
 * 切目标收口消费面）④卸载=注销句柄+dispose+按 R1 入表（未尝试 dirty 不入表锚保持）。
 * [F-CLOSERETRY-01] 批注 comment 宿主另注入 retry：③′挂载即绑定重试身份（deps 取
 * 挂载刻的值——固定目标行与写端随闭包冻结）；④′卸载时离体交接（见 cleanup 内注）。
 */
export interface TextDraftBindingDeps {
  /** 草稿注册表键（批注=annotation.id；总评=note:<paperId>）——句柄/草稿表同键；
   *  null=无编辑目标（空态规约：不注册、不恢复） */
  id: string | null
  initial: string
  attach(): void
  getComment(): string
  /** 已知落库值（null=当前显示值来源未落库） */
  getLastSaved(): string | null
  needsVerification?(): boolean
  getState(): 'clean' | 'dirty' | 'saving' | 'saved' | 'failed'
  /** 恢复携带（调用侧置 restored 标志+按值/failed 应用恢复态） */
  applyRestore(comment: string, failed: boolean): void
  wasRestored(): boolean
  flush: AnnotationDraftFlush
  dispose(): void
  /** 卸载即收口（总评 true：离场先关闭单元并无在途写时 fire flush——其空闲计时
   * 随卸载消亡；批注编辑器 false：未尝试 dirty 不入表锚，由切目标/离场挂点承接） */
  closeoutOnUnmount: boolean
  /** [W4 隔离] 带目标身份的宿主卸载收口（仅隔离档启用）：有未落库值时经同一
   *  收口边界（意图任务）立存并登记篇级等待表；常规构建恒 false 零变化 */
  isolationCloseoutOnUnmount?: boolean
  /** 卸载收口体（闭合单元+条件立存） */
  closeout(): void
  /** [B4-A 回炉三 A] 操作层 history 命令的预 flush 准备（controller.flushPendingRaw） */
  rawPreflush?(): AnnotationDraftRawPreflush
  /** 结构事件冻结当前控制器；返回需保留的本地值，无未落库值=null */
  freezeStructure?(): string | null
  /** [F-CLOSERETRY-01] 离体重试绑定（仅批注 comment 宿主注入；总评缺省=不建身份） */
  retry?: TextDraftRetryBinding
}

/** [F-CLOSERETRY-01] 重试身份绑定面：固定目标行与固定写端在挂载刻冻结（重试不读换
 *  目标后的 props、不重放失效代际）；课题/写代际/文本代际由叶子在绑定时记下 */
export interface TextDraftRetryBinding {
  target: Annotation
  /** 固定写端：批注现有 flush 写端（autosaveComment→篇链→writeTask；隔离档收口） */
  write: DetachedDraftWrite
  /** 该篇当前 tab 实例（缺席=不建身份——fail-closed） */
  tabInstanceId(): string | undefined
  /** 身份落位回执：挂载=K（hook 写端口派发时据此绑定身份）、卸载=null */
  onBound(key: AnnotationDraftKey | null): void
}

export function useTextDraftRegistryBinding(deps: TextDraftBindingDeps): void {
  useLayoutEffect(() => {
    const d = deps
    const id = d.id
    if (id === null) return
    d.attach()
    const entry = takeAnnotationDraft(id)
    if (entry !== null && (entry.comment !== d.initial || d.needsVerification?.())) {
      d.applyRestore(entry.comment, entry.failed)
    }
    const retry = d.retry
    const retryKey = retry === undefined ? null : bindAnnotationDraftRetry({ target: retry.target, instanceId: retry.tabInstanceId(), write: retry.write })
    if (retry !== undefined) retry.onBound(retryKey)
    const freezeStructure = d.freezeStructure
    const rawPreflush = d.rawPreflush?.()
    registerDraftFlush(
      id,
      (options) => d.flush(options),
      rawPreflush,
      freezeStructure === undefined ? undefined : () => freezeStructure()
    )
    // [Task 8 / A] 该篇挂载控制器集合变化（挂载/卸载）后发布只读通知
    const paperId = rawPreflush?.paperId
    if (paperId !== undefined) notifyDraftIo(paperId)
    return () => {
      // 先闭合单元+条件立存（链任务不随卸载消亡），再销毁控制器。
      // [W4 隔离] 带目标身份的宿主卸载收口：有未落库值时经同一收口边界立存
      // （意图任务登记篇级等待表供高亮等待）；总评 closeoutOnUnmount 语义不变
      // 已尝试的前稿可能已提交。即使用户把正文改回旧基线，也要交接当前稿。
      const unconfirmed = d.needsVerification?.() === true
      const outstanding = d.getComment() !== d.getLastSaved() || unconfirmed
      if (d.closeoutOnUnmount || (d.isolationCloseoutOnUnmount === true && outstanding)) {
        d.closeout()
      }
      unregisterDraftFlush(id)
      d.dispose()
      // 卸载注册（R1）：已尝试未落盘（failed/saving）或恢复携带的草稿入表；
      // 未尝试 dirty 不入（锁定锚语义保持）
      const state = d.getState()
      const attempted = state === 'failed' || state === 'saving'
      const residual = outstanding && (unconfirmed || attempted || d.wasRestored())
      if (residual) saveAnnotationDraft(id, d.getComment(), unconfirmed || state === 'failed')
      // [F-CLOSERETRY-01] 离体交接：有残留正文才留下重试身份（基线=控制器最后已知
      // 落库值）；clean/saved/未尝试 dirty 卸载=撤本身份（迟到回执无归属）
      if (retry !== undefined) {
        detachAnnotationDraftRetry(retryKey, residual ? d.getLastSaved() : null)
        retry.onBound(null)
      }
      if (paperId !== undefined) notifyDraftIo(paperId)
    }
    // 依赖=草稿注册表键：target 变更换控制器——整段重挂（deps 其余成员随 key 闭包稳定）
  }, [deps.id])
}
