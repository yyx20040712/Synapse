/**
 * [F-FOLDERFLOW-01 T6.3] 导入部分中止（AppError.reason=IMPORT_PARTIAL）的
 * renderer 内无载荷通知接缝——本件是 renderer 内共享件，非跨进程 src/shared。
 *
 * 发射方=ImportDropZone 的失败反馈（import-feedback，判据=真实 unwrap 折叠出
 * 的 ApiClientError.reason），每次部分中止恰一发；消费方=App 根
 * useFigureExtractionBridge（订阅后走原 runOnce 补查 pending——原发起组件已
 * 换页/卸载时闭包仍可达）。无载荷、无缓存、无新队列：无订阅者时通知即逝
 * （桥挂载沿/importProgress done 沿兜底重驱不受影响），不携带导入结果数据。
 */

type ImportPartialListener = () => void

const listeners = new Set<ImportPartialListener>()

/** 登记一个订阅并返回退订函数。Set 去重：同一回调重复登记只占一位，
 * 任一退订函数调用都会移除该回调。 */
export function subscribeImportPartial(next: ImportPartialListener): () => void {
  listeners.add(next)
  return () => {
    listeners.delete(next)
  }
}

/** 部分中止发射点调用；无订阅者时无分发（按登记时快照逐条分发） */
export function notifyImportPartial(): void {
  for (const cb of [...listeners]) cb()
}
