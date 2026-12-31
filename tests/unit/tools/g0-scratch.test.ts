// [F-G0RECLAIM-01] 导出目录与模拟主目录各自新建，不能从名称推断它们属于本轮。
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeForSnapshot } from '../../utils/e2e-first-failure'
import { buildRoundSummary } from '../../utils/e2e-round-summary'
import { finishRound } from '../../utils/g0-finish.mjs'
import { G0_ENV_RUN_ID } from '../../utils/g0-identity'
import { newCaseDirectory } from '../../utils/g0-scratch'
import { verifyFixtureSensitivity } from '../../e2e/helpers/lineage-disk-guard'
import { file, json, seedRound, wrapper } from './g0-evidence-fixture'

let root: string
vi.mock('../../e2e/e2e-env', () => ({}))
vi.mock('../../utils/g0-locations.mjs', () => ({
  roundLocations: () => ({ project: join(root, 'repo'), archive: join(root, 'archive'), slots: join(root, 'slots') })
}))

describe.skipIf(process.platform !== 'linux')('G0 独立用例目录', () => {
  beforeEach(() => {
    root = mkdtempSync('/tmp/g0sc-')
    mkdirSync(join(root, 'repo/test-results'), { recursive: true })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })

  async function prepare(kind: 'corpus' | 'lineage' | 'zcode') {
    const f = await seedRound(root, 'pass', process.ppid, [process.pid])
    vi.stubEnv('TMPDIR', f.grant.tmp.path)
    vi.stubEnv(G0_ENV_RUN_ID, f.grant.runId)
    const attachments: Array<{ name: string; contentType: string; body?: Buffer }> = []
    const path = await newCaseDirectory(kind, { testId: 'case', retry: 0, attachments })
    mkdirSync(join(path, 'child'))
    writeFileSync(join(path, 'child/marker'), '保留原断言的输出')
    const finish = () => {
      f.input.records[0]!.attachments.push(...attachments)
      file(join(f.results, 'round-summary-input-latest.json'), encodeForSnapshot(f.input))
      file(join(f.results, 'round-summary-latest.json'), buildRoundSummary(f.input))
      const result = finishRound(f.context, { wrapper })
      expect(result.check.complete).toBe(true)
      expect(result.action).toBe('retain')
      return result
    }
    return { ...f, path, attachments, finish }
  }

  it('旧根监测哨兵不是应用 profile，实际探针目录随本题登记后整槽可核实', async () => {
    const f = await prepare('lineage')
    const facts = await verifyFixtureSensitivity({ testId: 'case', retry: 0, attachments: f.attachments })
    expect(facts.snapshotDetectsRemove).toBe(true)
    expect(f.attachments).toHaveLength(2)
    const entry = JSON.parse(f.attachments[1]!.body!.toString())
    expect(dirname(entry.dir.path)).toBe(f.grant.tmp.path)
    expect(basename(entry.dir.path)).toMatch(/^synapse-t4b-sentinel-/)
    expect(f.finish().check.bound).toBe(true)
  })

  it.each([['corpus', 'synapse-aicorpus-out-'], ['lineage', 'synapse-ff02-g4-out-'], ['zcode', 'zcode-home-']] as const)(
    '%s：创建位置及原有前缀不变，只有实际登记的独立目录可归属', async (kind, prefix) => {
      const f = await prepare(kind)
      expect(dirname(f.path)).toBe(f.grant.tmp.path)
      expect(basename(f.path).startsWith(prefix)).toBe(true)
      expect(f.finish().check.bound).toBe(true)
    })

  it.each(['未登记同前缀', '错调用号', '错轮', '错题', '错重试', '重复登记', '替换', '越界', '冒用 profile'])('%s：不认领，不改原结论', async mode => {
    const f = await prepare('corpus')
    expect(f.attachments).toHaveLength(1)
    const entry = f.attachments[0]!
    const doc = JSON.parse(entry.body!.toString())
    if (mode === '未登记同前缀') mkdtempSync(join(f.grant.tmp.path, 'synapse-aicorpus-out-'))
    if (mode === '错调用号') doc.callId = 'unrelated'
    if (mode === '错轮') doc.runId = 'old'
    if (mode === '错题') doc.caseId = 'other'
    if (mode === '错重试') doc.retry++
    if (mode === '重复登记') f.attachments.push(entry)
    if (mode === '替换') {
      renameSync(f.path, join(root, 'original'))
      mkdirSync(f.path, { mode: 0o700 })
    }
    if (mode === '越界') doc.dir.path = join(root, basename(f.path))
    if (mode === '冒用 profile') {
      renameSync(f.path, join(root, 'original'))
      doc.dir = json(`${f.aDir}.json`).userData
    }
    entry.body = Buffer.from(JSON.stringify(doc))
    expect(f.finish().check.bound).toBe(false)
  })
})
