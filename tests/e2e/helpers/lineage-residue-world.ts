/**
 * [Task 4 Q1/Q2] lineage-residue-world —— 残稿世界的启动、取证与收口（tests-only）。
 *
 * 每个世界独占一个数据目录与应用进程：seedResidueWorld 建库迁移并种入锚文献，不预置任何旧文件；
 * 真实 launch 后先等真实库页，再装 Q0 观察器，然后才进图。同一函数两条路线，由 folder 区分：
 * - 无 folder（主图，Q1）：firstWindow 后先把视口钉到 B5_WIDE（1280×800：E07 原截图名所标尺寸，
 *   也是 E08 原后半的 WIDE 钉）；armRetryWatch 挂本件页面侧只读监听后 openResidueWorld 进主图；
 *   收口交 finishRetryWorld（先撤触发器，再 Q0 收口）。
 * - 带 folder（非主夹，Q2）：先 visitMainGraphFirst 走「从未选夹的库页进主图」的真路径并回库页，
 *   再 openResidueWorld 选夹进图；收口交 finishResidue。Q2 现行只有 C1/C2 非故障格，不装触发器，
 *   本件也不做触发器清理。
 * 截图经 testInfo.outputPath 落用例输出目录，文件名＝label-名（不标尺寸：窗口随显示大小变化）。
 * 各步骤与 Q0 迹线的标量证据在收尾时作为一份 application/json 附件落 testInfo，不写仓外目录；
 * 附件失败只告警，不改测试结论。
 * finally 不吞原失败：世界未开成时关应用的二次失败同样只告警。
 * 依赖单向：本件 → lineage-residue-retry → lineage-residue-journey → lineage-residue-observe；
 * retry 不反向依赖本件，不成环。
 */
import type { TestInfo } from '@playwright/test'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import { launch } from '../e2e-env'
import { B5_WIDE } from './lineage-b5-fixtures'
import {
  libraryReady, openResidueWorld, seedResidueWorld, visitMainGraphFirst, type ResidueFolder
} from './lineage-residue-journey'
import { type EvidenceSink, finishResidue, observeResidue, type ResidueWorld } from './lineage-residue-observe'
import { armRetryWatch, finishRetryWorld } from './lineage-residue-retry'

/**
 * 开一个残稿世界并把 j 交给 body。label 用短名：数据目录前缀、截图文件名与证据附件名都用它。
 * 原失败在 catch 重抛；收尾的二次失败不盖原失败。
 */
export async function runResidueWorld(
  label: string, info: TestInfo, body: (j: ResidueWorld) => Promise<void>, folder?: ResidueFolder
): Promise<void> {
  const lines: string[] = []
  const evidence: EvidenceSink = (stage, details) => { lines.push(JSON.stringify({ stage, ...details })) }
  const folderId = folder?.id ?? MAIN_GRAPH_ID
  evidence('world', { label, folderId, route: folder === undefined ? 'main' : 'folder-warm' })
  const userData = await seedResidueWorld(label, folder)
  const app = await launch(userData)
  let j: ResidueWorld | undefined
  let first: unknown
  try {
    const win = await app.firstWindow()
    // 主图路线恢复原既有视口钉：E07 原截图名标 1280×800，E08 原后半钉 WIDE（同值）。
    if (folder === undefined) await win.setViewportSize(B5_WIDE)
    j = {
      app, win, userData, folderId, graphName: folder?.name ?? '主图', evidence,
      shot: async (name) => { await win.screenshot({ path: info.outputPath(`${label}-${name}.png`) }) }
    }
    await libraryReady(j)
    await observeResidue(j)
    if (folder === undefined) {
      await armRetryWatch(j)
      await openResidueWorld(j)
    } else {
      await visitMainGraphFirst(j)
      await openResidueWorld(j, folder)
    }
    await body(j)
  } catch (error) {
    first = error
    throw error
  } finally {
    if (j !== undefined) {
      if (folder === undefined) await finishRetryWorld(j, first)
      else await finishResidue(j, first)
    } else await app.close().catch((e: unknown) => console.warn(`[e2e] 残稿世界 ${label} 未开成，关应用再失败（原失败照常上抛）`, e))
    await info.attach(`${label}-evidence`, { body: `[${lines.join(',\n')}]`, contentType: 'application/json' })
      .catch((e: unknown) => console.warn(`[e2e] 残稿世界 ${label} 证据附件失败（不改测试结论）`, e))
  }
}
