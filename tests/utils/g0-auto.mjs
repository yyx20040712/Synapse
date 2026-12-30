/** [F-G0RECLAIM-01] 仅本次父层持有一次性凭据；不从命令参数、会话号或磁盘回执恢复。 */
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { digest, original, readDoc, withDirectory } from './g0-archive.mjs'

const idle = fileURLToPath(new URL('../../scripts/g0_idle.py', import.meta.url))
const dispose = fileURLToPath(new URL('../../scripts/g0_dispose.py', import.meta.url))

export function prepareAutomatic() {
  const key = randomUUID()
  const result = spawnSync('python3', ['-I', idle, '--baseline'], { encoding: 'utf8' })
  // 无法取样时不豁免任何进程，沿用完整停用检查。
  if (result.status === 0) {
    try {
      return { key, baseline: JSON.parse(result.stdout) }
    } catch {
      console.error('[G0] 跑前进程记录无效，按无基线核验')
    }
  } else console.error('[G0] 无法取得跑前进程记录，按无基线核验')
  return { key, baseline: null }
}

export function disposeVerified({ control, dir, locations }, plan) {
  const archive = dirname(dir)
  const decisionHash = digest(original(join(dir, 'decision.json')))
  return withDirectory(locations.slots, slots => withDirectory(archive, root => {
    const child = spawnSync('python3', ['-I', dispose], {
      input: JSON.stringify({ key: control.key, plan, decisionHash }),
      stdio: ['pipe', 'pipe', 'pipe', slots, root], encoding: 'utf8'
    })
    if (child.error) throw child.error
    if (child.status !== 0) throw new Error(child.stderr.trim() || '未取得处置结果')
    const progress = JSON.parse(child.stdout)
    if (!progress.error && !progress.recordError && !isDeepStrictEqual(progress, readDoc(join(archive, 'result.json')))) {
      throw new Error('处置结果与落盘记录不一致')
    }
    return progress
  }))
}
