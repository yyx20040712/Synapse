/**
 * [W11 片 U] 课题全局历史单一命令装配面（组合根单点）。键面（global-history-
 * shortcuts）与两工具栏（reader/lineage）共用同一 GlobalHistoryContext 与同一
 * runGlobalHistory 入场槽——不创建第二个可写头、不造每控件一个 flight；在途槽
 * 语义（同向 running 并入／同向 unknown 原号核账放行／反向安全拒绝）全部仍在
 * global-history-command（joinKeyboardFlight），本件零复制。context 构造自
 * global-history-shortcuts 迁驻（原内联点退役）——生产端口按键面 S3 原口径：
 * reader=useReaderStore tabs 投影＋共享执行体（与 W2 受控对象同 owner 同键）＋
 * 原号核账口；lineage=lineageGlobalHistoryPort。闭包在每次派发经 getState 读
 * 现时值——命令体首次 await 前的冻结口径不变。
 *
 * 另补一个入口级在途观察（surface flight）：登记每次派发的方向与命令 promise，
 * 供工具栏 aria-busy 与派发后重推导；同向并入（同一 promise）只登记一次。观察
 * 是只读旁路——登记/清除不反改命令行为，键面行为零变化（w8-history-key-routing
 * /w8-reader-flight-slot 两锚原样）。
 */
import { runGlobalHistory, type GlobalHistoryContext } from './global-history-command'
import { runReaderReverseFromTop, reconcileUnresolvedReaderDispatches } from '../../features/reader/state/topic-reader-reverse'
import { useReaderStore } from '../../features/reader/state/reader.store'
import { lineageGlobalHistoryPort } from '../../features/lineage/lineage-global-history-port'

/** 生产命令上下文（单源——键面与两工具栏同参；构造口径=global-history-shortcuts 原内联）。 */
type ReaderTabs = ReturnType<typeof useReaderStore.getState>['tabs']
export const globalHistoryContext: GlobalHistoryContext = {
  reader: {
    captureTabsRef: () => useReaderStore.getState().tabs,
    instanceIn: (tabs: ReaderTabs, paperId: string) => tabs[paperId]?.instanceId,
    currentInstance: (paperId: string) => useReaderStore.getState().tabs[paperId]?.instanceId,
    runFromTop: (top) => runReaderReverseFromTop(top),
    reconcileUnresolved: (direction) => reconcileUnresolvedReaderDispatches(direction)
  },
  lineage: lineageGlobalHistoryPort
}

// ── 入口在途观察（按钮 busy 与派发后重推导；模块级单份，零行为副作用） ──

interface SurfaceFlight {
  direction: 'undo' | 'redo'
  promise: Promise<boolean>
}
let surfaceFlight: SurfaceFlight | null = null
const listeners = new Set<() => void>()

function notifySurfaceChanged(): void {
  for (const listener of [...listeners]) listener()
}

/** 订阅入口在途变化；返回按条目身份退订的函数。 */
export function subscribeGlobalHistorySurface(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 现时入口在途方向（无=null）。 */
export function peekGlobalHistorySurfaceFlight(): { direction: 'undo' | 'redo' } | null {
  return surfaceFlight === null ? null : { direction: surfaceFlight.direction }
}

/**
 * 键面与按钮共用的派发入口（runGlobalHistory 同一入场槽——首次 await 前同步
 * 领取）。派发后在途观察登记；落定（含拒绝 resolve(false) 与 reject）清除——
 * 同 promise 身份守卫防并发覆盖（同向并入=同一 promise 只登记一次）。
 */
export function runGlobalHistorySurface(direction: 'undo' | 'redo'): Promise<boolean> {
  const command = runGlobalHistory(direction, globalHistoryContext)
  if (surfaceFlight === null || surfaceFlight.promise !== command) {
    surfaceFlight = { direction, promise: command }
    notifySurfaceChanged()
    const settleFlight = (): void => {
      if (surfaceFlight !== null && surfaceFlight.promise === command) {
        surfaceFlight = null
        notifySurfaceChanged()
      }
    }
    void command.then(settleFlight, settleFlight)
  }
  return command
}

/** 测试隔离锚：清入口在途观察（生产不调用）。 */
export function resetGlobalHistorySurfaceForTests(): void {
  surfaceFlight = null
}
