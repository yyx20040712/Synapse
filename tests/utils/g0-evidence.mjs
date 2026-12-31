/** [F-G0RECLAIM-01] 本次父层持有的对象才可收尾。调用号只用于找交接记录，不能还原对象。 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { readProcessIdentity } from './test-run-root.mjs'
import { G0_SLOT_COUNT, g0PathsFor, g0SlotName } from './g0-identity.ts'
import { G0_GRANT_BYTES_MAX, G0_RETAINED_BYTES_MAX } from './g0-budget.ts'
import { roundLocations } from './g0-locations.mjs'
import { digest, dirIdentity, entries, newArchive, original, readDoc, receiptStamp, store } from './g0-archive.mjs'
import { prepareAutomatic } from './g0-auto.mjs'

const pending = new WeakMap()
const callPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const slotNames = Array.from({ length: G0_SLOT_COUNT }, (_, i) => g0SlotName(i))

export function snapshot(slots) {
  try {
    return Object.fromEntries(entries(slots).filter(({ name }) => slotNames.includes(name))
      .map(({ name }) => [name, dirIdentity(join(slots, name))]))
  } catch (error) {
    if (error.code === 'ENOENT') return {}
    throw error
  }
}

// 普通轮由 Bash 持有私有管道，收尾进程是它的子进程；历史轮由 runner 自持。
export function beginRound(command, { history = null, parentPid = process.pid, automatic = false } = {}) {
  const locations = roundLocations()
  const { project, slots, archive } = locations
  const parent = readProcessIdentity(parentPid)
  if (!parent || (parentPid !== process.pid && parentPid !== process.ppid)) throw new Error('无法核对本次父进程')
  if ([project, slots].some((base) => archive === base || archive.startsWith(`${base}/`))) throw new Error('档案不得在本项目或槽内')
  const callId = randomUUID()
  const root = join(archive, callId)
  const dir = join(root, 'evidence')
  const control = automatic ? prepareAutomatic() : null
  const sideSlots = snapshot(slots)
  const archiveId = newArchive(root)
  const evidenceId = newArchive(dir)
  const request = { callId, parent, project, projectId: dirIdentity(project), archiveId, evidenceId, sideSlots, command, history }
  if (control) {
    request.controller = readProcessIdentity(process.pid)
    request.keyHash = digest(control.key)
  }
  store(join(dir, 'request.json'), request)
  const context = Object.freeze({ callId })
  pending.set(context, { dir, locations, control, request: structuredClone(request) })
  return context
}

function verify(request, { project, archive }, dir, callId) {
  const parent = request.parent
  if (request.callId !== callId || request.project !== project || !isDeepStrictEqual(request.projectId, dirIdentity(project)) ||
      !isDeepStrictEqual(request.archiveId, dirIdentity(join(archive, callId))) || !isDeepStrictEqual(request.evidenceId, dirIdentity(dir)) ||
      !parent || !isDeepStrictEqual(parent, readProcessIdentity(parent.pid))) throw new Error('交接的项目、父进程或目录身份不符')
  let pid = process.pid
  while (pid > 1 && pid !== parent.pid) {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    pid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
  }
  if (pid !== parent.pid) throw new Error('调用号不属于本进程链')
}

export function claimRound(context) {
  const state = pending.get(context)
  if (!state) throw new Error('不是待收尾的本轮父层对象')
  pending.delete(context)
  const { request, dir, locations } = state
  verify(request, locations, dir, context.callId)
  if (!isDeepStrictEqual(request, readDoc(join(dir, 'request.json')))) throw new Error('本轮父层记录已变化')
  return state
}

function handoff() {
  const callId = process.env.SYNAPSE_E2E_CALL_ID
  if (process.platform !== 'linux' || !callId) return null
  if (!callPattern.test(callId)) throw new Error('非法调用号')
  const locations = roundLocations()
  const dir = join(locations.archive, callId, 'evidence')
  const request = readDoc(join(dir, 'request.json'))
  verify(request, locations, dir, callId)
  if (entries(dir).some(({ name }) => name === 'outcome.json')) throw new Error('本次交接已关闭')
  return { request, dir, locations }
}

export function ledgerDirectory(request, runId) {
  if (!/^lr-\d{8}T\d{6}-[a-f0-9]{6}$/.test(runId)) throw new Error('非法 T2 轮号')
  const { history, project } = request
  const results = join(project, 'test-results')
  const base = history ? join(results, 'history-e2e', history.runId, history.cell.replace(':', '-')) : results
  const dir = join(base, `run-launchlog-${runId}`)
  if (history && (history.t2RunId !== runId || history.roundDir !== dir || history.evidenceDir !== base ||
      history.leafAbs !== join(results, `run-${history.runId}-${history.cell.replace(':', '-')}`))) throw new Error('历史格 T2 或输出叶不符')
  return dir
}

/** 只投影已核身份。不得写 envPatch、nonce 或可用的 owner 句柄。 */
export function linkIssued(owner, t2) {
  if (!owner.issued) return
  const state = handoff()
  if (!state) return
  const { request, dir, locations } = state
  const { runId, root, tmp, xdg, attempts, receiptId, owner: issuer } = owner.grant
  const slot = basename(root.path)
  if (!slotNames.includes(slot) || request.sideSlots[slot] || root.path !== join(locations.slots, slot) || issuer.pid !== process.pid ||
      !isDeepStrictEqual(readProcessIdentity(process.pid), { pid: issuer.pid, starttime: issuer.starttime, bootId: issuer.bootId })) {
    throw new Error('非本次新签发的 G0 目录')
  }
  if (t2 && ledgerDirectory(request, t2.runId) !== t2.dir) throw new Error('非本次 T2 轮目录')
  const grant = { runId, root, tmp, xdg, attempts, receiptId, owner: issuer }
  const paths = g0PathsFor(root.path)
  const stamp = receiptStamp(paths.grant, G0_GRANT_BYTES_MAX)
  store(join(dir, 'issued.json'), { callId: request.callId, slot, grant, t2, stamp })
  return (retained, cliExitCode) => {
    const stamp = retained ? receiptStamp(paths.retained, G0_RETAINED_BYTES_MAX) : null
    store(join(dir, 'retained.json'), { callId: request.callId, runId, retained, cliExitCode, stamp })
  }
}

export function recordWrapper(wrapper) {
  const state = handoff()
  if (!state?.request.history) throw new Error('不是历史父轮')
  store(join(state.dir, 'wrapper.json'), wrapper)
}

// manifest 会随下一题追加、随下一轮替换。每个首案单独保留当时的指针和正文。
export function copyFirst({ dir, request }, hash, runId) {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('非法首败键')
  const source = join(request.project, 'test-results', 'first-failure-latest')
  const manifest = original(join(source, 'manifest.json'))
  const index = JSON.parse(manifest)
  if (index.runId !== runId || !index.cases.some((c) => c.hash === hash && c.runId === runId)) throw new Error('首败指针不属本轮')
  const from = join(source, 'cases', hash)
  const to = join(dir, 'first', hash)
  for (const name of entries(from)) {
    if (name.name === 'attachments' && name.isDirectory()) {
      for (const entry of entries(join(from, 'attachments'))) {
        store(join(to, 'attachments', entry.name), original(join(from, 'attachments', entry.name)))
      }
    } else {
      store(join(to, name.name), original(join(from, name.name)))
    }
  }
  store(join(to, 'manifest.json'), manifest)
}

export function preserveFirstFailure(hash) {
  const state = handoff()
  if (!state) return
  const issued = readDoc(join(state.dir, 'issued.json'))
  if (issued.grant.owner.pid !== process.pid || !issued.t2) throw new Error('首败没有本次签发关联')
  copyFirst(state, hash, issued.t2.runId)
}
