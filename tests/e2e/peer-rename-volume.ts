/**
 * [F-XIMPE2E-01 P3 提交C] 对端改名卷建造 helper——自 w7-snapshot-regular.spec
 * makeRegularVolume 机械迁出（注释随迁）：源实例迁移→种子→真实 UI 导出
 * .synsnap→读 owner_id/sync_key。入参=源实例 launcher、论文 ID、可选导出前
 * 额外种子；W12-E3 §6.1 起调用传缺省 launchRegular（不传旧参数——缺省 launch
 * 不注入 rollout）；常规 app project spec 传 e2e-env launch，不依赖 W7 私有包。
 * 不直接 import .spec.ts。
 */
import { expect, type ElectronApplication } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf } from '../utils/pdf-factory'
import { arrangeDialogs } from '../utils/controlled-dialog'
import { currentAttemptDirIfLinux } from '../utils/controlled-attempt'
import { liveDbScript, seedPaperRow } from './e2e-env'

/** 卷内论文新题（同 id 论文改名——目标旧行被 LWW 更新的实字锚） */
export const PEER_VOLUME_PAPER_TITLE = 'W7R 快照改名'
/** 卷内 LWW 判据时戳：源行 updated_at 严格晚于本地种子行（同值=skippedStale 不更新） */
export const PEER_VOLUME_PAPER_AT = '2027-01-01T00:00:00.000Z'

export async function makePeerRenameVolume(opts: {
  /** 源实例 launcher（迁移跳与导出实例同款——W7 返工 F10 同源口径：不依赖默认 out/） */
  launchSource: (userData: string) => Promise<ElectronApplication>
  paperId: string
  /** 导出前额外种子（真实导出之前执行——P3 C 经此写两端同 ID 节点行） */
  extraSeed?: (userData: string) => Promise<void>
}): Promise<{ file: string; owner: string; syncKey: string; paperTitle: string }> {
  const sourceData = await mkdtemp(join(tmpdir(), 'synapse-w7b-regular-src-'))
  // 第一跳迁移走 launcher 实例（不触 bootstrapMigrations 的默认 out/——F10）
  const migrationApp = await opts.launchSource(sourceData)
  const migrationWin = await migrationApp.firstWindow()
  await expect(migrationWin.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  const sourceBytes = createTinyPdf('W7B REGULAR SRC')
  const { createHash } = await import('node:crypto')
  const sha = createHash('sha256').update(sourceBytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(sourceData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, sourceBytes)
  await seedPaperRow(sourceData, fileRef, sha, PEER_VOLUME_PAPER_TITLE, opts.paperId, {})
  // 卷内 LWW 判据：源行 updated_at 严格晚于本地种子行（同值=skippedStale 不更新）
  await liveDbScript(sourceData, 'run', 'UPDATE papers SET updated_at = ? WHERE id = ?', [PEER_VOLUME_PAPER_AT, opts.paperId])
  if (opts.extraSeed !== undefined) await opts.extraSeed(sourceData)
  const sourceApp = await opts.launchSource(sourceData)
  const sourceDir = currentAttemptDirIfLinux()
  const sourceWin = await sourceApp.firstWindow()
  await expect(sourceWin.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await sourceWin.getByRole('button', { name: '设置', exact: true }).click()
  await sourceWin.getByRole('button', { name: '数据与网络' }).click()
  const volumeFile = join(sourceData, 'w7b-regular.synsnap')
  await arrangeDialogs(sourceApp, sourceDir, { save: volumeFile })
  await sourceWin.getByRole('button', { name: '导出快照到文件' }).click()
  await expect(sourceWin.getByText(/快照已导出/)).toBeVisible({ timeout: 20_000 })
  const keyRow = await liveDbScript(sourceData, 'get', "SELECT value FROM app_meta WHERE key = 'sync_key'") as { value: string }
  const ownerRow = await liveDbScript(sourceData, 'get', "SELECT value FROM app_meta WHERE key = 'owner_id'") as { value: string }
  await sourceApp.close()
  return { file: volumeFile, owner: ownerRow.value, syncKey: keyRow.value, paperTitle: PEER_VOLUME_PAPER_TITLE }
}
