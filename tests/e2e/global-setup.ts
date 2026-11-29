/**
 * e2e globalSetup——两件清理薄壳：
 * 1. [F-EVCTX-01] test-results/run-* 分 run 产物修剪（纯逻辑=tests/utils/
 *    e2e-output-prune.ts——背景与保留 10 依据见该件头注）。
 * 2. [2026-11-30 EDQUOT 事故] /tmp synapse-* 一次性 userData 陈旧回收（纯逻辑=
 *    tests/utils/e2e-userdata-sweep.ts——泄漏机制与 24h 阈值依据见该件头注；
 *    B5 快照 openItem⑥ 挂账缺陷在此闭合）。
 * 纪律：清理故障禁阻塞 e2e——全程 try/catch+console.warn 不抛出。
 * 本件非 .test/.spec 后缀——vitest include 与 playwright testDir 双不拾。
 */
import { tmpdir } from 'node:os'
import { pruneRunDirs, PRUNE_KEEP } from '../utils/e2e-output-prune'
import { sweepStaleUserData } from '../utils/e2e-userdata-sweep'

export default async function globalSetup(): Promise<void> {
  try {
    // playwright 运行 cwd=repo 根（npm run test:e2e 脚本链）——相对路径基准成立
    await pruneRunDirs('test-results', PRUNE_KEEP)
  } catch (err) {
    console.warn('[F-EVCTX-01] test-results run-* 修剪失败（不阻塞 e2e 运行）', err)
  }
  try {
    const r = await sweepStaleUserData(tmpdir())
    console.log(
      `[e2e-userdata-sweep] /tmp synapse-* 过期清扫：swept=${r.swept.length} failed=${r.failed.length}` +
        (r.failed.length > 0 ? `（未删：${r.failed.join(',')}）` : '')
    )
  } catch (err) {
    console.warn('[e2e-userdata-sweep] 过期清扫失败（不阻塞 e2e 运行）', err)
  }
}
