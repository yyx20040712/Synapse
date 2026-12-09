/**
 * [F-DBCAMP-01 DB-4 / F-STAR-01 A1+A2 / W10-S0] paper-star —— 文献星标切换收口
 * （行首星标钮/行菜单星标项共用链；paper-move.ts 同型）。
 *
 * ── 行为层 ──
 * - 乐观先行（原即时翻转保留）：patchPaperStarred 本地翻转→api.papers.setStarred
 *   明确设值（IPC 派发与结算收口=shared/paper-star-write——K/r 捕获、旧 r 不落值、
 *   多笔相交批末 library.detail 核实；无广播口径——U2 简报裁决⑧不变）
 * - 失败：回滚原值+toast（ApiClientError.message 透传/意外兜底，消息面在写件）
 * - 成功：零重载（本地态即真值——行 tagNames/计数等零关涉）
 *
 * ── 接口层 ──
 * - export async function togglePaperStar(paperId, starred): Promise<void>
 *   （starred=调用面按显示快照推导的目标；同键最近乐观值对旧 props 同目标的
 *   校正见写件目标推导段）
 *
 * ── 架构层 ── / ── 生命周期层 ── / ── 文化层 ──
 * - 本域 store 直取（library feature 内——消费方 PaperRow/PaperRowMenu 宿主）
 */
import { showToast } from '../../shared/ui/Toast'
import { submitPaperStarIntent } from '../../shared/paper-star-write'
import { useLibraryStore } from './library.store'

export async function togglePaperStar(paperId: string, starred: boolean): Promise<void> {
  const displayed = (): boolean | undefined =>
    useLibraryStore.getState().papers.find((p) => p.id === paperId)?.isStarred
  await submitPaperStarIntent({
    paperId,
    requested: starred,
    prev: displayed() ?? false,
    source: {
      id: 'library',
      origin: 'library',
      displayed,
      admits: () => displayed() !== undefined,
      apply: (value) => {
        if (value !== undefined) useLibraryStore.getState().patchPaperStarred(paperId, value)
      },
      notifyFailure: (message) => showToast(message, 'error')
    },
    flip: (target) => useLibraryStore.getState().patchPaperStarred(paperId, target)
  })
}
