/**
 * [T6.2 F6 后段专用] f6-graph-entry-fixture —— 手注门后状态的单笔准入 helper。
 *
 * ── 为什么需要 ──新进入链（app/folder-navigation drain）对跨夹意图先 D1 只读
 * 检查（checkDeparture 调用 readFolderWork），再同步末查
 * （hasPendingNavigationWork）。旧 F6 夹具案先建立旧凭证再手注
 * 待写，两查都按现值拒绝——旧确认不许可继续写。本 helper 只在各件「明确手注的
 * 门后状态」后段安装：真门负例断言完成、手注之后、点击之前，把两个入口各替换
 * 一笔（checkDeparture→'enter'、hasPendingNavigationWork→false），允许一笔通过；
 * select/CAS、切换、写入仍走真实生产链，前门负例与自然干净正例照旧走真判据。
 *
 * ── 纪律 ──两 spy 各须恰调用一次（assertUsedExactlyOnce 锁进用例）；restore
 * 幂等——真实激活后立刻调用，finally 后备兜底；两 mock 均为 Once 形，即使漏
 * restore 也不会放行第二笔。缺桥负例、真实待写负例与不手注门后状态的正例一律
 * 不得使用本 helper。
 */
import { expect, vi } from 'vitest'
import * as folderWork from '../../../src/renderer/app/folder-work'

export interface F6EntryGrant {
  /** 还原两个入口（真实激活后立刻调用；幂等——finally 可重复调用兜底） */
  restore(): void
  /** 锁两 spy 各恰调用一次（restore 之前调用——还原会清除计数） */
  assertUsedExactlyOnce(): void
}

/** 安装单笔准入：checkDeparture→'enter' ＋ hasPendingNavigationWork→false（各恰一次） */
export function grantF6EntryOnce(): F6EntryGrant {
  const departure = vi.spyOn(folderWork, 'checkDeparture').mockResolvedValueOnce('enter')
  const pending = vi.spyOn(folderWork, 'hasPendingNavigationWork').mockReturnValueOnce(false)
  let restored = false
  return {
    restore(): void {
      if (restored) return
      restored = true
      departure.mockRestore()
      pending.mockRestore()
    },
    assertUsedExactlyOnce(): void {
      expect(departure, 'F6 单笔准入：checkDeparture 恰调用一次').toHaveBeenCalledTimes(1)
      expect(pending, 'F6 单笔准入：hasPendingNavigationWork 恰调用一次').toHaveBeenCalledTimes(1)
    }
  }
}
