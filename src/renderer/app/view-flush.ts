/**
 * [F-VISFB-15 ①面3] 视图路由离场 flush —— 离场 'reader' 的挂载编辑器草稿立存。
 * [F-VISFB-63] 离场 'lineage' 的悬浮笔记编辑草稿 fire-first commit 同挂点
 * 扩面（各自独立 if——两域互不隶属）。
 *
 * 挂载编辑器恒属 ACTIVE tab（AnnotationLayer 只随活动篇渲染）——视图路由离场
 * 'reader'（Rail 点击/跨页事件桥两入口，经 App.changeView 单点收口）时
 * fire-first 消费 allDraftFlushHandles() 全量句柄：un-attempted dirty
 * （<1.5s 空闲窗内值〔B4-A R1 节拍〕——INV-141④「未尝试 dirty 不入表」锚面）随 ReaderPage
 * 卸载无恢复面的丢值由 flush 预防（非入表——锚不动）；不阻路由（零新增用户
 * 可见等待）；失败承接=句柄 failed→卸载注册承接重挂载重试（12 号机制）+写
 * 路径 markTabDirty 观测面（fireAllDraftFlushes 单源）。
 * 挂点位=视图**状态变更点**（非 ReaderPage 卸载 cleanup——switchTo 课题切换
 * =reload 弃改面〔INV-50 显式弃改，票面裁零触碰〕，卸载 cleanup 会把 flush
 * 误覆盖到该面）。
 * [F-VISFB-63] lineage 面：未 blur 草稿驻 LineageFloatingNotes 组件态——
 * 切走随组件卸载丢值（textarea 卸载无 blur 同链，62 号 d1）；fire commit
 * 入队后的承接=[B4 L2 §2.5 #30/§9.3] 拖拽两态有界收口（态一有界 settle/态二 await
 * 句柄——落位数据写落原会话，组件卸载不丢布局意向）；随后有未落定写的会话 fire
 * flush（不等回执不阻路由——§2.5 #30「离场先提交并 fire flush」）；历史/U/focusSet
 * 保留（返回既有会话不重建）；flushing 窗 fire
 * no-op=登记边界（T10）。若已接纳正文或清空仍需在原图可见时交付，只等它派发；
 * 已派发的命令、普通队列和阅读器写链均不阻塞路由。
 */
import type { ViewId } from './Rail'
import { fireAllDraftFlushes } from '../features/reader/interact/annotation-draft-registry'
import { fireLineageNoteCommit } from '../features/lineage/lineage-note-draft'
import { lineageRegistry } from '../features/lineage/lineage-session-registry'
import { awaitLineageForwardWrites } from '../features/lineage/lineage-forward-exit'

/** 视图切换包装：离场 'reader'/'lineage' 先立存再落 view 状态（App 组合根单点消费） */
export function switchViewWithFlush(from: ViewId, to: ViewId, setView: (v: ViewId) => void): void {
  if (from === 'reader' && to !== 'reader') {
    fireAllDraftFlushes()
  }
  // [F-VISFB-63] 离场 'lineage'：悬浮笔记编辑草稿收口（独立 if——同形并列）
  if (from === 'lineage' && to !== 'lineage') {
    fireLineageNoteCommit()
    // [B4 L2 §9.3] 拖拽两态有界收口→落位写落原会话→fire flush（不等回执不阻路由）
    void (async () => {
      await Promise.all(lineageRegistry.sessions().map((entry) => lineageRegistry.awaitDragSettle(entry.key)))
      await Promise.all(
        lineageRegistry
          .sessions()
          .filter((entry) => entry.data.queue.length > 0 || entry.data.inflight !== null)
          .map((entry) => entry.lane.save())
      )
      await awaitLineageForwardWrites()
    })()
    const handoff = lineageRegistry.entry(lineageRegistry.activeFolder())?.lane.noteHandoff()
    if (handoff) {
      void handoff.then((sent) => { if (sent) setView(to) })
      return
    }
  }
  setView(to)
}
