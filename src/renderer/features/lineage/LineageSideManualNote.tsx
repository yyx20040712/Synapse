// b3: P7-H
/**
 * LineageSideManualNote —— 侧板全文笔记分节（LG-04 交付件→[F-UIRES-03 B2]
 * 「四删三立」更名：原「人工笔记」节名退役，文件名/组件名/testid 不变；
 * C-03 notes/get 数据面复用——只读呈现，数据零迁移=INV-101 域不变）。
 *
 * 行为：选中节点 paperId 驱动惰性取数（notes/get→Note|null）；loading/
 * error+重试/空态（null=「暂无全文笔记」非错误——INV-02 列表型）/
 * contentMd 纯文本呈现（md 不渲染只展示）。stale 守卫
 * 同 LineageSideAiNotes（请求序号）。全文笔记没有原文锚，按 D9 只从公式按钮
 * 请求回到原篇编辑，侧板不持有草稿或写入入口。
 *
 * [W10-N] 已确认写回显（notes-authority 发布单点）按课题/篇轻量失效：订阅先于
 * 初读关漏沿窗；命中本篇→推进本地读号尾随重读（在飞旧成功与旧错误一律不发布，
 * 重读保留已存正文不置 loading）；换篇解绑旧键、递增读实例、重开首拉；离场退订
 * 零迟到 DOM 写。侧板只见已存正文（notes/get 只读事实源），pending 草稿不进本节。
 */
import { useEffect, useState } from 'react'
import { api, unwrap } from '../../api/client'
import { RetryButton } from '../../shared/ui/RetryButton'
import { NoteFormulaPreview } from '../../shared/NoteFormulaPreview'
import type { FormulaSelection } from '../../shared/note-formula'
import { subscribePaperNoteInvalidation } from '../../shared/paper-note-invalidation'
import type { Note } from '@shared/models/note'

type Phase = 'loading' | 'ready' | 'error'

/**
 * R2-LG11 浅色化（浅色严谨板）：h4 accent 左缘条；总评内容=条目卡
 * 同款（白底+沿用淡描边——与 AI 条目卡视觉同域）；文本系亮面
 * token；testid/文案零改。
 */
const NOTE_CARD = {
  background: 'var(--panel)',
  borderColor: 'var(--note-border)'
} as const

export function LineageSideManualNote(props: {
  paperId: string
  onEditFormula?(target: FormulaSelection): void
}): JSX.Element {
  const { paperId, onEditFormula } = props
  const [note, setNote] = useState<Note | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [message, setMessage] = useState('')
  const [retryTick, setRetryTick] = useState(0)

  useEffect(() => {
    let seq = 0
    // [W10-N] 读体=原取数与 stale 守卫；seq 语义推广：初读 mySeq=0，每次失效
    // 推进 seq 重读——在飞旧成功/旧错误因 seq 不等一律不发布（原换篇守卫同型）
    const load = (): void => {
      const mySeq = seq
      unwrap(api.notes.get({ paperId }))
        .then((data) => {
          if (seq !== mySeq) return
          setNote(data)
          setPhase('ready')
        })
        .catch((e: unknown) => {
          if (seq !== mySeq) return
          setMessage(e instanceof Error ? e.message : String(e))
          setPhase('error')
        })
    }
    // [W10-N] 订阅先于初读：订阅前已提交的写由初读取到，订阅后的提交由失效
    // 重读覆盖——漏沿窗闭合。重读不置 loading（已存正文保留至新值抵达）
    const unsubscribe = subscribePaperNoteInvalidation(paperId, () => {
      seq += 1
      load()
    })
    setPhase('loading')
    load()
    return () => {
      seq += 1
      unsubscribe()
    }
  }, [paperId, retryTick])

  return (
    <section data-testid="lineage-side-manual-note" className="flex flex-col gap-1">
      {/* [UI01] 分节标题=局部标题（正文档、常规字重、墨色）——写法见 LineageSidePanel 引用节 */}
      <h4
        className="m-0 pl-1.5 text-xs"
        style={{ color: 'var(--ink)', borderLeft: '3px solid var(--accent)' }}
      >
        全文笔记
      </h4>
      {phase === 'loading' && <p className="m-0" style={{ color: 'var(--text-dim)' }}>全文笔记加载中…</p>}
      {phase === 'error' && (
        <div
          role="alert"
          data-testid="lineage-side-note-error"
          className="flex items-center gap-2 rounded border px-2 py-1"
          style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
        >
          <span>全文笔记加载失败：{message}</span>
          {/* [F-UIRES-02 批 B R2] 文字重试钮→共享 RetryButton（data-action
              受锁锚透传） */}
          <RetryButton dataAction="retry" onClick={() => setRetryTick((t) => t + 1)} />
        </div>
      )}
      {phase === 'ready' &&
        (note === null ? (
          <p className="m-0" style={{ color: 'var(--text-dim)' }}>暂无全文笔记</p>
        ) : (
          /* [UI01] 总评正文=笔记正文（正文档墨色），与阅读器笔记输入同档 */
          <p className="m-0 min-w-0 whitespace-pre-wrap rounded border px-2 py-1 text-xs" style={{ ...NOTE_CARD, color: 'var(--text)' }}>
            <NoteFormulaPreview source={note.contentMd} onEdit={note.paperId === paperId && onEditFormula
              ? inner => onEditFormula({ source: note.contentMd, inner }) : undefined} />
          </p>
        ))}
    </section>
  )
}
