/**
 * [W8/S4] 阅读器页面挂载边界（lineage-page-presence 同型）。课题历史成功结算的
 * reader 定位读取该边界分流：已挂=直接 locateAnchor 一次；未挂=沿
 * requestOpenPaperAnchored → useViewBridges → ReaderPage 落地消费（闩锁/实时
 * 事件按同一请求对象领取一次）——仍只 locate 一次。
 */
let mountedCount = 0

export function readerPageMounted(): void {
  mountedCount += 1
}

export function readerPageUnmounted(): void {
  mountedCount = Math.max(0, mountedCount - 1)
}

export function isReaderPageMounted(): boolean {
  return mountedCount > 0
}
