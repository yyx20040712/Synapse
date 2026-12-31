/**
 * [F-VISFB-14] quit-flush —— 退出握手 renderer 侧收口序列（app 组合层面，
 * 可跨 feature 聚合——App.tsx 同层先例；状态机见 evidence/14-impl.report.md
 * §状态机 B3）。
 *
 * 序列（串行 blocks；总时长受 main 侧 QUIT_FLUSH_TIMEOUT_MS 有限超时约束）：
 * ① notes.flushAllNow（逐篇串行立存——INV-141①普通 dirty 转可等待立存；
 *    ②首载门控 gated 篇 no-op 残留 pending，由收口判定呈现）；
 * ② 批注全量挂载句柄 flush（并行——各编辑器独立目标；clean 编辑器 no-op；
 *    句柄返回态 'failed'/'dirty' 计入未落库——INV-141③查态非兑现值）；
 * ②.5 [F-VISFB-63] 悬浮笔记编辑草稿 fire-first commit（入队后由共享等待段
 *    ③ 正道落库；flushing 窗 no-op——pending 保真由末查承接）；
 * ③ 按 pending-writes.ts 的顺序等待离体草稿、全部图和阅读器写入；等待失败
 *    由退出桥按脏处理；
 * ④ 收口后最新 dirty 判定=hasPendingWrites() 同步查态 ∨ 本轮句柄风险
 *    （句柄终态 'failed'/'dirty' 计入——INV-141③）。
 */
import { useNotesStore } from '../features/notes/notes.store'
import { allDraftFlushHandles } from '../features/reader/interact/annotation-draft-registry'
import { fireLineageNoteCommit } from '../features/lineage/lineage-note-draft'
import { runQuitInternal } from './quit-closing-gate'
import { hasPendingWrites, pendingWriteSteps } from './pending-writes'

/**
 * 退出收口：执行全部写面立存并返回「收口后最新 dirty 判定」。
 * true=仍有未落库/未知态（main 侧走 confirm 降级）；false=全部最新值已落库
 * （main 侧直接 destroy 零确认）。异常上抛由调用方（quit-flush-bridge）按
 * stillDirty=true 承接。
 * [F-VISFB-64·回炉 B1] 豁免域=同步域、不跨 await：跨 await 收口链不再外层
 * 整体包裹——①③ 经收口核心路径（notes dispatchSaveNow/写队列 flush 无用户
 * 入口闸）；唯一命中闸点的跨步链=②.5 fireLineageNoteCommit（同步链：handle→
 * closeEdit→updateFloatingNote 的 beginUnitGated 闸点），在其同步调用处就地
 * 包裹。语义红线=closing=true 时一切非收口链用户写拒绝，不受 flush 在途影响。
 */
export async function runQuitFlush(): Promise<boolean> {
  // ① notes 全量立存（串行逐篇——flushAllNow）
  await useNotesStore.getState().flushAllNow()
  // ② 批注挂载句柄全量 flush（并行 await；终态收集）
  const states = await Promise.all(
    allDraftFlushHandles().map((flush) => Promise.resolve().then(() => flush()))
  )
  const annotationHandleDirty = states.some((s) => s !== 'saved' && s !== 'clean')
  // ②.5 [F-VISFB-63] 悬浮笔记编辑草稿 fire-first commit（挂载编辑会话收口入队
  // ——textarea 卸载无 blur 同链〔62 号 d1 定谳〕，入队后由 ③ save 正道落库；
  // flushing 窗 fire no-op：pending 保真由末查承接=main confirm 降级不静默丢）。
  // [F-VISFB-64·回炉 B1] 同步豁免域就地包裹：fire→handle→closeEdit→
  // updateFloatingNote（beginUnitGated 闸点）+草稿快照清空（syncNoteDraftSnapshot(null)）全同步
  runQuitInternal(fireLineageNoteCommit)
  // ②.5–③.5 共享等待段：逐步 await 原 Promise（等待名单与顺序、settle 交接、
  // drain 判据注释单源驻 pending-writes.ts——拒绝不吞，不执行后段）
  for (const step of pendingWriteSteps()) await step
  // ④ 收口后最新 dirty 判定：共同查态（notes/annotations/lineage/noteDraft
  // 判据=hasPendingWrites）或上本轮句柄风险（句柄 'failed'/'dirty' 计入——
  // INV-141③ 查态非兑现值）
  const stillDirty = hasPendingWrites() || annotationHandleDirty
  // 回执只取本末查：Task 4（R23）常态恢复副本退役后，退出不补写副本、不等副本
  // release；握手与超时语义见 ADR-0026
  return stillDirty
}
