/**
 * [F-NOTEFOCUS-01] P2 提交② 笔记 DOM 焦点迹（页内探针——lineage-notes.spec E13 探针
 * 同型缩样：创建前安装，捕获 focusin（捕获阶段）、编辑器 textarea 挂载身份（挂载序号
 * 写 data 属性）、节点身份与 spinner 在场）。只观察不注入：监听/观察器驻页内，用例
 * 结束随窗口消亡；断言面=真实 DOM 事件与真实节点身份。
 */
import type { Page } from '@playwright/test'

export interface NoteFocusEvent {
  /** focusin 目标最近 .tl-note 容器的 data-note-id（容器外=null） */
  noteId: string | null
  /** 目标 class（可聚焦控件判别的真实文本） */
  cls: string
  /** 目标是否为笔记编辑器 textarea */
  editor: boolean
}

export interface NoteDomTraceRead {
  focusins: NoteFocusEvent[]
  /** 编辑器 textarea 挂载序（挂载序号=节点身份；重挂=新序） */
  mounts: number[]
  /** 当前聚焦的编辑器挂载序号（未聚焦编辑器=0） */
  focusedMount: number
}

/** 页内迹状态形状（evaluate 序列化面） */
interface TracePageState {
  focusins: NoteFocusEvent[]
  mounts: number[]
  focusedMount: number
  seq: number
}

/** 安装（先于创建动作调用；幂等面=window.__noteDomTrace 覆盖即换新迹） */
export async function installNoteDomTrace(win: Page): Promise<void> {
  await win.evaluate(() => {
    const state: TracePageState = { focusins: [], mounts: [], focusedMount: 0, seq: 0 }
    const g = window as unknown as { __noteDomTrace?: TracePageState }
    g.__noteDomTrace = state
    const editorOf = (el: Element | null): HTMLTextAreaElement | null =>
      el instanceof HTMLTextAreaElement && el.classList.contains('tl-note-input') ? el : null
    document.addEventListener(
      'focusin',
      (e) => {
        const t = e.target
        const editor = t instanceof Element ? editorOf(t) : null
        const note = t instanceof Element ? t.closest('.tl-note') : null
        state.focusins.push({
          noteId: note instanceof Element ? (note.getAttribute('data-note-id') ?? null) : null,
          cls: t instanceof Element ? t.getAttribute('class') ?? '' : '',
          editor: editor !== null
        })
        if (editor !== null) state.focusedMount = Number(editor.getAttribute('data-nf-mount') ?? 0)
      },
      true
    )
    const take = (ta: HTMLTextAreaElement): void => {
      state.seq += 1
      ta.setAttribute('data-nf-mount', String(state.seq))
      state.mounts.push(state.seq)
    }
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (n instanceof HTMLTextAreaElement && n.classList.contains('tl-note-input')) take(n)
          else if (n instanceof Element) {
            for (const ta of n.querySelectorAll<HTMLTextAreaElement>('textarea.tl-note-input')) take(ta)
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true })
  })
}

/** 读迹快照 */
export async function readNoteDomTrace(win: Page): Promise<NoteDomTraceRead> {
  return win.evaluate(() => {
    const g = window as unknown as { __noteDomTrace?: TracePageState }
    const state = g.__noteDomTrace
    return {
      focusins: state?.focusins ?? [],
      mounts: state?.mounts ?? [],
      focusedMount: state?.focusedMount ?? 0
    }
  })
}

/** 该笔记 id 在迹内出现过的编辑器 focusin 次数 */
export function countEditorFocusins(trace: NoteDomTraceRead, noteId: string): number {
  return trace.focusins.filter((f) => f.editor && f.noteId === noteId).length
}
