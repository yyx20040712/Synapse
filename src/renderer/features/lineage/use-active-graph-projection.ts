import { useLayoutEffect } from 'react'
import { subscribeActiveFolder, useActiveFolderId } from '../../app/folder-command-state'
import { useLineageStore } from './lineage.store'

export function useActiveGraphProjection(): string | null {
  // [T6.1-B] 图挂载按已核 C 单点同步（挂载+ctx.folderId 变化沿——picker 成功
  // 仅此一处 setFolder/activate）。同图=既有会话不双取：ready+needsReload=0 时
  // 零 graph IPC——渲染走会话驻留数据（P-2），不论图是否为空（[回炉 W-B2·R-W2]
  // 「ready 空图挂载重取」例外退役：只有悬浮笔记的图也是 ready 会话；后台失效
  // 由 needsReload 置位承接）。其余（loading/error/needsReload/异图）=经
  // setFolder（registry 裁决：复用在途读/单飞和解/重载）。目标≠当前的原 W6b
  // 定稿门退役：显示同步不是课题切换决定（跨夹门在选夹链——真实跨夹才过原门）；
  // 离场会话的未落定写仍由 setFolder 的 flush-first 承接（[F-UNDOHIST-02 W6]
  // 原「被拒 early return 呈现旧投影」随 G 不再是来源夹删除）。
  useLayoutEffect(() => subscribeActiveFolder((ctxFolderId) => {
    const current = useLineageStore.getState()
    if (current.folderId === ctxFolderId && current.status === 'ready' && !current.needsReload) {
      // [B5 设计稿 §2.2/§5.2] 同图 ready 重挂：零 graph IPC，但仍经 registry 的活动投影同步口对活动集合做
      // 恒等防御剪枝（合法集合同值同引用、既有死 id 才移除——不重置 mode、不重取、不双取）
      useLineageStore.getState().syncActiveSession()
      return
    }
    useLineageStore.getState().setFolder(ctxFolderId)
  }), [])

  return useActiveFolderId()
}
