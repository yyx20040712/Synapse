// b3: P7-H
/**
 * LineageSideFragments —— 侧板片段笔记分节（[F-UIRES-03 B2] 交付件，
 * LineageSidePanel 三节新序第②节；「四删三立」新立节）。
 *
 * 行为：选中节点 paperId 驱动惰性取数（api.reader.listAnnotations 直连
 * window.api——renderer→api 分层合法，LineageSideAiNotes 直连 ai_sensor 同型
 * 先例）；**全量 annotations 不按 kind/comment 过滤**（与阅读器 ReaderNotesPanel
 * 片段节同域同名同序——INV-101 域不变，数据留库直读零迁移）；排序=
 * sortByDocumentOrder（@shared/annotation-order 单源）。loading/error+重试
 * （role=alert+RetryButton，同型先例）/空态；stale 守卫=请求序号（LineageSideAiNotes
 * 模式——选中节点切换后晚到旧响应丢弃）。
 * 与阅读器共用 shared/FragmentEntry，不引 reader/panels。kind 色点=COLOR_SWATCH
 * 自 reader/anchors/annotation-style 跨域受控例外〔check-quality COMPOSITION_ROOT_ALLOW
 * ——色点单源，ai-note-style 同型〕。无空引文分支（锚字段必填=INV-102）。
 * UI04 回查只由 Ctrl＋左键或条目 Enter 上抛，Space 和重复 Enter 不触发。
 *
 * [W10-F] reader 批注已承认变化（本窗失效口按课题/篇发布）轻量重读：订阅先于
 * 初读关漏沿窗；命中本篇→推进本地读号尾随重读（在飞旧成功与旧错误一律不发布，
 * 重读保留已存条目不置 loading）；换篇解绑旧键、递增读实例、重开首拉；离场退订
 * 零迟到 DOM 写。listAnnotations 只读事实源，重读零业务记录；键来自失效口，
 * 数组不跨域交接（发布侧=reader-fragment-projection 只读投影）。
 */
import { useEffect, useState } from 'react'
import { api, unwrap } from '../../api/client'
import { RetryButton } from '../../shared/ui/RetryButton'
import { FragmentEntry, FragmentList } from '../../shared/FragmentEntry'
import type { AnnotationFormulaTarget } from '../../shared/note-formula'
import { subscribePaperFragmentInvalidation } from '../../shared/paper-fragment-invalidation'
import type { Annotation } from '@shared/models/annotation'
import { sortByDocumentOrder } from '@shared/annotation-order'
import { COLOR_SWATCH } from '../reader/anchors/annotation-style'

type Phase = 'loading' | 'ready' | 'error'

/** 条目卡（白底淡描边——侧板三节同域视觉，LineageSideAiNotes 同款） */
const NOTE_CARD = {
  background: 'var(--panel)',
  borderColor: 'var(--note-border)'
} as const

export function LineageSideFragments(props: {
  paperId: string
  onLocate(a: Annotation): void
  onEditFormula?(target: AnnotationFormulaTarget, annotation: Annotation): void
}): JSX.Element {
  const { paperId, onLocate, onEditFormula } = props
  const [annotations, setAnnotations] = useState<Annotation[] | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [message, setMessage] = useState('')
  /** 请求序号 stale 守卫 + 重试计数（retryTick 变化即重发） */
  const [retryTick, setRetryTick] = useState(0)

  useEffect(() => {
    let seq = 0
    // [W10-F] 读体=原取数与 stale 守卫；seq 语义推广：初读 mySeq=0，每次失效
    // 推进 seq 重读——在飞旧成功/旧错误因 seq 不等一律不发布（原换篇守卫同型）
    const load = (): void => {
      const mySeq = seq
      unwrap(api.reader.listAnnotations({ paperId }))
        .then((data) => {
          if (seq !== mySeq) return
          setAnnotations(data)
          setPhase('ready')
        })
        .catch((e: unknown) => {
          if (seq !== mySeq) return
          setMessage(e instanceof Error ? e.message : String(e))
          setPhase('error')
        })
    }
    // [W10-F] 订阅先于初读：订阅前已提交的写由初读取到，订阅后的提交由失效
    // 重读覆盖——漏沿窗闭合。重读不置 loading（已存条目保留至新值抵达）
    const unsubscribe = subscribePaperFragmentInvalidation(paperId, () => {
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
    <section data-testid="lineage-side-fragments" className="flex flex-col gap-1">
      {/* [UI01] 分节标题=局部标题（正文档、常规字重、墨色）——写法见 LineageSidePanel 引用节；
          条目三行与阅读器 FragmentNotesList 同档：页码、类型、引文与批注都用正文档，
          用颜色区分信息层次 */}
      <h4
        className="m-0 pl-1.5 text-xs"
        style={{ color: 'var(--ink)', borderLeft: '3px solid var(--accent)' }}
      >
        片段笔记
      </h4>
      {phase === 'loading' && <p className="m-0" style={{ color: 'var(--text-dim)' }}>片段笔记加载中…</p>}
      {phase === 'error' && (
        <div
          role="alert"
          data-testid="lineage-side-fragments-error"
          className="flex items-center gap-2 rounded border px-2 py-1"
          style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
        >
          <span>片段笔记加载失败：{message}</span>
          <RetryButton dataAction="retry" onClick={() => setRetryTick((t) => t + 1)} />
        </div>
      )}
      {phase === 'ready' &&
        (annotations === null || annotations.length === 0 ? (
          <p className="m-0" style={{ color: 'var(--text-dim)' }}>暂无片段笔记</p>
        ) : (
          <FragmentList>
            {sortByDocumentOrder(annotations).map((a) => (
              <FragmentEntry key={a.id} annotation={a} color={COLOR_SWATCH[a.color]} style={NOTE_CARD}
                onLocate={onLocate} onEditFormula={onEditFormula && (target => onEditFormula(target, a))} />
            ))}
          </FragmentList>
        ))}
    </section>
  )
}
