/**
 * [F-FOLDERFLOW-01] ImportDropZone 的导入结果反馈：正常完成时汇总各项计数；
 * 来源失效而中止时提示已入库篇数，不把已成功的部分当作整批完成。
 */
import { ApiClientError } from '../../api/client'
import { IMPORT_PARTIAL } from '@shared/app-error'
import type { ImportResult } from '@shared/ipc/schemas'
import { notifyImportPartial } from '../../shared/figures/import-partial-notice'
import { showToast } from '../../shared/ui/Toast'
import type { ToastKind } from '../../shared/ui/Toast'

/** 意外异常（非 ApiClientError）时的兜底中文消息 */
const IMPORT_FAILED = '导入失败'

/**
 * 结果反馈契约（ImportResult 语义）：
 * - 三项计数全为 0 → 用户取消，静默返回；
 * - 否则 toast 一条汇总（仅列非零项），失败>0 用 error（停留更久），
 *   纯新增用 success，仅重复用 info；
 * - 有新增时回调 onImported 让父级刷新 library.store。
 */
export function reportImportResult(result: ImportResult, onImported: () => void): void {
  const parts: string[] = []
  if (result.imported.length > 0) parts.push(`成功 ${result.imported.length}`)
  if (result.duplicates.length > 0) parts.push(`重复 ${result.duplicates.length}`)
  if (result.failed.length > 0) parts.push(`失败 ${result.failed.length}`)
  if (parts.length === 0) return

  const kind: ToastKind =
    result.failed.length > 0 ? 'error' : result.imported.length > 0 ? 'success' : 'info'
  showToast(`导入完成：${parts.join('，')}`, kind)
  if (result.imported.length > 0) onImported()
}

/** 失败提示：部分中止先单发无载荷通知，随后按原错误面 toast 一次 */
export function reportImportError(e: unknown): void {
  // [F-FOLDERFLOW-01 T6.3] 部分中止（reason=IMPORT_PARTIAL——已有文献入库
  // 但来源夹失效）：单发无载荷通知让 App 提取桥补查已建任务（原发起组件
  // 已卸载时闭包仍可达；无缓存无队列——桥缺席即逝）；其余错误面零变
  if (e instanceof ApiClientError && e.reason === IMPORT_PARTIAL) notifyImportPartial()
  // unwrap 已把 IPC 错误折叠为带中文 message 的 ApiClientError
  // （拖拽面的 none/too-many 拒绝也是 Result 错误——同路折叠为中文 toast）
  showToast(e instanceof ApiClientError ? e.message : IMPORT_FAILED, 'error')
}
