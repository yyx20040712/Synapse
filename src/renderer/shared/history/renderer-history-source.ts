/**
 * [T6.3-B / T6.4] 历史意图（含显式定稿）的已核实活动夹读口。生产装配在活动夹唯一状态源
 * （library.store 的 ctx）构造完成后注入同步只读 getter；本件不保存第二份
 * 上下文——读取值恒等于注入口当时的 store 现值：同夹重核同值、真实换装后
 * 为新值、未核实或装配缺失为 null。历史意图在同步接纳点调用本口读取并冻结
 * 当次值进请求信封，此后同原件复用不改签。
 *
 * null=无已核实活动夹——调用面必须在分配请求号之前拒绝（strict 契约顶层
 * 必填；不得默认主图、不得借历史版本代请求号）。活动夹的真实性、归属与
 * 时效由 main 入口、领域接纳和最外层事务复核，renderer 只经本口传 store
 * 现值。普通写桥迁移后可复用同一读口。
 */
import type { FolderContext } from '../../../shared/history/folder-context'

let readActiveFolderContext: (() => FolderContext | null) | null = null

/** 生产装配注入（活动夹唯一状态源构造完成后一次安装；重复安装以最后一次为准）。 */
export function installRendererHistorySourceReader(read: () => FolderContext | null): void {
  readActiveFolderContext = read
}

/** 意图接纳刻同步读取（零 IPC、零等待）；未安装读口或未核实=null。 */
export function currentRendererHistorySource(): FolderContext | null {
  return readActiveFolderContext?.() ?? null
}

/** 同一次选择可重新核实；离开再回到同夹则有新的切夹序号。 */
export function sameFolderContext(a: FolderContext | null, b: FolderContext): boolean {
  return a !== null && a.workspaceId === b.workspaceId && a.generation === b.generation &&
    a.folderId === b.folderId && a.folderEpoch === b.folderEpoch
}
