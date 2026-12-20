// b3: B5 wave C
/**
 * [B5 设计稿 §2.4/§3.2/§6.1/§6.2/§6.3/§10.3——wave C 2026-11-25] LineageWriteErrorAlert —— 写失败单告警
 * （按失败源分流），挂稳定 Page 外壳：LineageToolbar 内=横滚容器的兄弟节点，edit/browse/focus 三模式可达
 * （R4——取代 B4「只在 edit 可见」的旧限制）。
 *
 * ── 行为层 ──
 * - 一条告警、按源分流：投影单源=lineage-write-failure writeErrorAlert（§2.4 表）——本件零第二错误态、
 *   零 IPC、不另立 source 判别。
 *   · save：普通队列仅重试保存；图正向写按原失败身份显示重试、重读或放弃入口，
 *     结果未知只可重交原件，重试与放弃均不代替用户定稿；
 *   · history-undo／history-redo：方向文案＋「历史栈未变化，重按撤销/重做即可重试」——无保存重试
 *     （重试入口=重按原方向命令，不能经 finalize 绕过原命令）；
 *   · 缺源非法态：显示原始真实消息、无任何重试钮（UI fail closed）。
 * - 非 error 相位不渲染（clean/dirty/saving 无告警）。
 * - 过期历史丢弃出口与来源无关（较早的 stale 标记仍合法时，save 与 history 告警都可带；两者含义不同，
 *   不由一个按钮兼任）：出口本体=LineageStaleHistoryDrop 按 staleHistoryAtTop 自判。
 * - graph load error 是另一型告警（LineagePageBody 的 role=alert＋lineage-load-retry），不与本件合并。
 *
 * ── 接口层 ── export function LineageWriteErrorAlert(): JSX.Element | null
 *
 * ── 架构层 ── 受控件：读 store 活动投影三字段；重试经 store 动作（registry 单一写路径）。
 * 受控锚：data-testid=lineage-save-error（沿用——减少数据面 e2e 迁移）、role=alert。
 */
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { RetryButton } from '../../shared/ui/RetryButton'
import { noteDraftSnapshot } from './lineage-note-draft'
import type { ForwardWrite } from './lineage-forward-state'
import { useLineageStore } from './lineage.store'
import { LineageStaleHistoryDrop } from './LineageStaleHistoryDrop'
import { writeErrorAlert } from './lineage-write-failure'

function ForwardActions({ issue }: { issue: ForwardWrite }): JSX.Element {
  const [opened, setOpened] = useState<{ issue: ForwardWrite; snapshot: ReturnType<typeof noteDraftSnapshot> } | null>(null)
  const close = (): void => setOpened(null)
  const snapshot = noteDraftSnapshot()
  const draft = issue.action === 'text' && snapshot?.noteId === issue.noteId ? snapshot.text : null
  const mayDiscard = issue.kind !== 'unknown' && issue.kind !== 'reload'
  const reviewing = draft !== null ? '查看未保存正文' : '放弃本次创建'
  return (
    <>
      {issue.kind !== 'conflict' && (
        <button type="button" data-testid="lineage-save-retry" onClick={() => {
          const store = useLineageStore.getState()
          if (store.forwardWrite === issue) store.retrySave()
        }}>
          {issue.kind === 'reload' ? '重新读取' : issue.kind === 'unknown' ? '重试原操作' : '重试保存'}
        </button>
      )}
      {(draft !== null || (issue.action === 'create' && mayDiscard)) && (
        <button type="button" data-testid="lineage-review-write" onClick={() => setOpened({ issue, snapshot })}>{reviewing}</button>
      )}
      {opened?.issue === issue && createPortal(
        <Dialog open title={reviewing} onClose={close} actions={
          <>
            <Button variant="ghost" size="sm" onClick={close}>{mayDiscard ? '取消' : '关闭'}</Button>
            {mayDiscard && <Button variant="danger" size="sm" onClick={() => {
              close()
              if (opened.snapshot === noteDraftSnapshot()) void useLineageStore.getState().discardForwardWrite(issue)
            }}>放弃并重新读取</Button>}
          </>
        }>
          {draft !== null && <textarea className="w-full" rows={6} readOnly aria-label="未保存正文" value={opened.snapshot?.text ?? draft} />}
          <p>{mayDiscard ? '放弃后将从数据库重新读取，当前未保存的修改不能恢复。' : '提交结果尚未确认。请先复制需要的正文，重试可能执行原操作。'}</p>
        </Dialog>, document.body
      )}
    </>
  )
}

export function LineageWriteErrorAlert(): JSX.Element | null {
  const saveStatus = useLineageStore((s) => s.saveStatus)
  const lastWriteError = useLineageStore((s) => s.lastWriteError)
  const lastWriteErrorSource = useLineageStore((s) => s.lastWriteErrorSource)
  const issue = useLineageStore((s) => s.forwardWrite)
  const reverseUnknown = useLineageStore((s) => s.reverseUnknown)
  const alert = writeErrorAlert({
    saveStatus, lastWriteError, lastWriteErrorSource, reverseUnknown, forwardUnknown: issue?.kind === 'unknown'
  })
  if (alert.kind !== 'alert') return null
  return (
    <div className="lg-save-error" role="alert" data-testid="lineage-save-error">
      <span className="lg-save-error-text">{alert.text}</span>
      {alert.retrySave && (issue && issue.kind !== 'pending'
        ? <ForwardActions issue={issue} />
        : <RetryButton testId="lineage-save-retry" onClick={() => useLineageStore.getState().retrySave()} />)}
      {alert.dropStale && <LineageStaleHistoryDrop />}
    </div>
  )
}
