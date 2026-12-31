/**
 * [T6.2/F-FOLDERFLOW-01] 单挂 reader 测试的统一进入判定核准端口夹具（reader-entry
 * fixture；20261217-t62 续接授权：仅为原夹具显式补「有身份的签＋核准端口」）。
 *
 * ── 行为层 ──
 * - requestFolderNavigation 同步核准段：先核目标实例仍有效（target.valid()——签在
 *   场、实例一致、非关闭相位），再按题设归属核验（owns——目标篇确属目标夹才核准，
 *   不默认成功），两者都过才同步调用 enter 并回 'entered'；归属不符回 'missing'
 *   （D2 候选据此换下一个），目标失效回 'cancelled'。真实异步等待、串行选择与
 *   主端在途核篇由 folder-reader-* / folder-nav 专测承接，本夹具不做。
 * - currentNavigationId 恒定：同步夹具内无新导航介入；迟到定位判据按「未移动」
 *   放行，序号竞态面归专测。
 *
 * ── 接口层 ──
 * - export function bindReaderEntryFixture(options): () => void——装配并返回解绑
 *   （幂等还原，不留上一装配的判定口）。每次绑定必须显式给出 activeFolderId 与
 *   owns；owns 由调用方按题设篇及夹归属实现（DB 面用 repos 实查，纯组件面用
 *   声明夹比对），缺失即拒绝——本件不提供任何「缺省成功」形态。
 *
 * ── 架构层 ──
 * - 仅经 bindReaderNavigation 装配（同时接上 open-paper-bus 发布端口），不监听
 *   store 自动补身份、不绕过真实写/关/历史、不覆盖 App 组合根原装配
 *   （useViewBridges 仅生产挂载）。测试件用例内/前后置显式调用、显式还原。
 */
import type { FolderContext } from '@shared/history/folder-context'
import type { PaperNavigation } from '../../../src/renderer/app/folder-navigation'
import { revokePendingOpenPaper } from '../../../src/renderer/shared/open-paper-bus'
import { bindReaderNavigation, readerNavPorts } from '../../../src/renderer/features/reader/reader-navigation'
import type { SqliteDb } from '../../../src/main/db/connection'

/**
 * 篇实库归属读取（papers.folder_id 原始列——repo PaperRow 的显式列清单不含夹列，
 * 归属核验与 seedPaper 写入同源）。owns 用它实现「按实属核验」而非声明放行。
 */
export function paperFolderId(db: SqliteDb, paperId: string): string | null {
  const row = db.prepare('SELECT folder_id FROM papers WHERE id = ?').get(paperId) as { folder_id: string } | undefined
  return row?.folder_id ?? null
}

export interface ReaderEntryFixtureOptions {
  /** 当前已核夹（端口 activeFolderId 只读投影——同夹候选筛选与激活判据） */
  activeFolderId: string | null
  /** 题设归属核验：目标篇确属目标夹才核准（返回 false=确证缺失/错属→'missing'） */
  owns(paperId: string, targetFolderId: string): boolean
  /** enter 上下文的课题身份（缺省 default / 夹具代次——ctx.folderId 恒取核准目标夹） */
  workspaceId?: string
  generation?: string
  folderEpoch?: number
}

/** 装配同步核准端口（一次绑定一次解绑；解绑同时撤发布端口与判定口） */
export function bindReaderEntryFixture(options: ReaderEntryFixtureOptions): () => void {
  const ports = {
    requestFolderNavigation: (target: PaperNavigation) => {
      if (!target.valid()) return Promise.resolve('cancelled' as const)
      if (!options.owns(target.paperId, target.targetFolderId)) {
        return Promise.resolve('missing' as const)
      }
      const ctx: FolderContext = {
        workspaceId: options.workspaceId ?? 'default',
        generation: options.generation ?? 'reader-entry-fixture',
        folderId: target.targetFolderId,
        folderEpoch: options.folderEpoch ?? 0
      }
      target.enter(ctx, () => true)
      return Promise.resolve('entered' as const)
    },
    currentNavigationId: () => 1,
    canLeaveEditor: () => true,
    activeFolderId: () => options.activeFolderId
  }
  return bindReaderNavigation(ports)
}

/** 独立历史宿主没有 App。只允许已开篇在本夹定位，归属与实例仍由真实数据判断。 */
export function bindHistoryReader(db: SqliteDb, generation: string, folderId = '__main__'): () => void {
  if (readerNavPorts() !== null) throw new Error('阅读器导航已装配')
  const release = bindReaderEntryFixture({
    activeFolderId: folderId,
    generation,
    owns: (id, target) => target === folderId && paperFolderId(db, id) === target
  })
  const owner = readerNavPorts()
  return () => {
    if (readerNavPorts() !== owner) return
    revokePendingOpenPaper()
    release()
  }
}
