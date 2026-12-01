/**
 * W7a 删除边界件（F-UNDOHIST-02）：根+代次冻结与提交后同步回调（实读行转
 * 键的纯函数半件在 history-delete-footprint-keys）。回调由服务在「最外层事务
 * 成功返回后、第一次 count/moveToTrash/figureAssets 与 gate.exit 之前」无
 * await 立即调用（cause=delete-entities——冻结 keys→双侧清除＋永久拒绝键
 * 登记）。只做纯读转换，不开第二事务/连接；根不在（NOT_FOUND/并发消失）=
 * 零清零登记。F1：evict 调用包 try/catch，异常→markHistoryFault（进程级终
 * 态锁，resumePublish 不解）；删除事实与双播照常、IPC 返回删除成功——身份/
 * 安装一致性故障不等同于传输故障。
 */
import type { TopicEntityKey } from '../../../shared/history/topic-entity-deps'
import type { EvictionCause } from './topic-history-eviction'
import type { HistoryDeleteFootprintRepo } from '../../db/repos/history-delete-footprint.repo'
import { folderDeleteKeys, freezeKeys, paperDeleteKeys } from './history-delete-footprint-keys'

/** 惰性 coordinator binding（首装 services 先于 coordinator 创建——bootstrap
 *  闭包注入，禁止 assemble 时提前读未初始化 const）。 */
export interface HistoryDeleteEvictBinding {
  currentGeneration(): string | null
  evict(generation: string, cause: EvictionCause): unknown
  markHistoryFault(): void
}

export interface HistoryDeletePort {
  /** 篇删：删除事务内第一条 DELETE 前调用；根不在=零清零登记（null）。 */
  onPaperDelete(paperId: string): (() => void) | null
  /** 夹删：同上（逐篇 P 路＋主题节点＋域标签挂接＋悬浮笔记＋graph meta＋边）。 */
  onFolderDelete(folderId: string): (() => void) | null
}

export function createHistoryDeletePort(repo: HistoryDeleteFootprintRepo, binding: HistoryDeleteEvictBinding): HistoryDeletePort {
  const postCommitEvict = (keys: readonly TopicEntityKey[], generation: string | null): (() => void) | null => {
    if (generation === null) return null
    return () => {
      try {
        binding.evict(generation, { kind: 'delete-entities', keys })
      } catch (error) {
        // F1：不报「删除失败可重试」——保留提交事实、诊断与原双播
        binding.markHistoryFault()
        console.warn(
          '[history-delete-boundary] evict 抛错——historyFault 锁已登记（删除事实保持）',
          error instanceof Error ? error.message : String(error)
        )
      }
    }
  }
  return {
    onPaperDelete(paperId) {
      if (repo.paperRoot(paperId) === null) return null
      return postCommitEvict(freezeKeys([...paperDeleteKeys(repo, paperId)]), binding.currentGeneration())
    },
    onFolderDelete(folderId) {
      if (repo.folderRoot(folderId) === null) return null
      return postCommitEvict(freezeKeys([...folderDeleteKeys(repo, folderId)]), binding.currentGeneration())
    }
  }
}

/** F1 historyFault 锁的隔离接线（W7 返工 F3 修订）：锁读口由组合根直接注入
 *  协调器（createTopicHistoryCoordinator 的 isHistoryFaulted）——入口未登记
 *  拒绝、领域执行面/事务准入复核、已提交账本同号核对三面在协调器内闭合；
 *  原 gate 包装件（只拦新 submit）已由协调器内锁取代删除。快照/确认/取消/
 *  newSession 不锁。 */

