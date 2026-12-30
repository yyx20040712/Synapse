/** [F-G0RECLAIM-01] 跑前只报即时余量与核验条件，不签发、不替代预算门或退场检查。 */
import { spawnSync } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { withDirectory } from './g0-archive.mjs'
import { checkG0DiskGates } from './g0-budget.ts'
import { G0_SLOT_COUNT, g0SlotName } from './g0-identity.ts'
import { roundLocations } from './g0-locations.mjs'
import { planCells } from './history-e2e-runner-core.mjs'

const idle = fileURLToPath(new URL('../../scripts/g0_idle.py', import.meta.url))

function freeSlots() {
  const { slots } = roundLocations()
  const privateDir = (st) => st.isDirectory() && st.uid === process.getuid() && (st.mode & 0o7777) === 0o700
  try {
    if (!lstatSync(slots, { throwIfNoEntry: false })) return G0_SLOT_COUNT
    return withDirectory(slots, (fd, base) => {
      if (!privateDir(base)) return null
      let free = 0
      for (let i = 0; i < G0_SLOT_COUNT; i++) {
        // 排他创建只认不存在的槽名。仅查槽根，不打开已有槽或解析旧回执。
        const st = lstatSync(`/proc/self/fd/${fd}/${g0SlotName(i)}`, { throwIfNoEntry: false })
        if (!st) free++
        else if (!privateDir(st) || st.dev !== base.dev) return null
      }
      return free
    })
  } catch {
    return null
  }
}

function visibility() {
  const result = spawnSync('python3', ['-I', idle, '--visibility'], { encoding: 'utf8' })
  if (result.status !== 0) return null
  try {
    const { examined, unavailable } = JSON.parse(result.stdout)
    if (!Number.isSafeInteger(examined) || examined < 1) return null
    const counts = {}
    for (const key of ['status', 'fd', 'locations', 'maps', 'tables']) {
      const n = unavailable[key]
      if (!Number.isSafeInteger(n) || n < 0) return null
      counts[key] = n
    }
    return { examined, unavailable: counts }
  } catch {
    return null
  }
}

export function checkStatus(args) {
  let needed
  if (args.length === 1 && args[0] === 'app') needed = 1
  else if (args.length === 2 && args[0] === '--group') {
    try {
      needed = planCells(args[1]).length
    } catch {
      return null
    }
  } else return null

  const free = freeSlots()
  const shortage = free === null ? null : Math.max(0, needed - free)
  const gates = checkG0DiskGates()
  const disk = gates.ok ? { ok: true, ...gates.value } : { ok: false, reason: gates.reason }
  const report = { slots: { total: G0_SLOT_COUNT, needed, free, shortage }, disk, visibility: visibility() }
  // 资源结果优先，仍一次报告可见性。缺口不等于有进程正在占槽，零缺口也不授予处置权。
  if (free === null || (!disk.ok && disk.reason !== 'disk-low')) return { code: 1, report }
  if (shortage > 0 || !disk.ok) return { code: 3, report }
  if (!report.visibility || Object.values(report.visibility.unavailable).some(n => n > 0)) return { code: 4, report }
  return { code: 0, report }
}
