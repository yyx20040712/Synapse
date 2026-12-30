import { userInfo } from 'node:os'
import { join } from 'node:path'
import { realpathSync } from 'node:fs'
import { g0BaseFor } from './g0-identity.ts'
import { digest } from './g0-archive.mjs'

// [F-G0RECLAIM-01] 与 G0 签发一样，路径不由子环境、命令参数或收口回执指定。
export function roundLocations() {
  const { uid, homedir } = userInfo()
  const project = realpathSync(process.cwd())
  const root = join(homedir, 'synapse-archive', 'scripts-audits', 'g0-rounds')
  // 会话只分组，不授予处置权。终端无会话标识时仍单轮留证，close 不得枚举全局目录。
  const id = process.env.ZCODE_SESSION_ID
  const session = id ? digest(`${project}\0${id}`) : null
  return { project, archive: session ? join(root, 'sessions', session) : root, slots: g0BaseFor(uid), session }
}
