import { userInfo } from 'node:os'
import { join } from 'node:path'
import { realpathSync } from 'node:fs'
import { g0BaseFor } from './g0-identity.ts'

// [F-G0RECLAIM-01] 与 G0 签发一样，路径不由子环境、命令参数或收口回执指定。
export function roundLocations() {
  const { uid, homedir } = userInfo()
  return {
    project: realpathSync(process.cwd()),
    archive: join(homedir, 'synapse-archive', 'scripts-audits', 'g0-rounds'),
    slots: g0BaseFor(uid)
  }
}
