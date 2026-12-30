/**
 * [F-TESTSYS-01 G0] tests/utils/g0-owner.ts 单测（费用/占槽/失效＋入口分支）。
 *
 * 手段：夹具 baseDir（mkdtemp）＋注入 statfs 盘面读数——签发/占槽/收口的 owner 侧
 * 全真（真实 mkdir 排他、真实 link 发布、真实 fd 持有），零真实 base 依赖、不填盘
 * （规格 §1：自有微型夹具＋注入盘面读数）。消费侧规范槽位验证（readLiveG0Grant
 * 对 /var/tmp/sg0-<uid> 的硬门）由合成注入单测 g0-identity.test.ts 与仓外探针
 * t3-g0-g2/g3 覆盖。win32 早退（proc/chmod 不可移植），跨平台入口分支用注入
 * platform 验证。注入只走 deps 参数，不给运行时留环境变量放宽分支。
 */
import { chmodSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { issueG0Owner } from '../utils/g0-owner'
import { checkG0Admission, checkG0DiskGates, totalG0SlotsCost, G0_DEDICATED_FREE_MIN_BYTES, G0_SYSTEM_TMP_FREE_MIN_BYTES } from '../utils/g0-budget'
import type { G0VerifiedGrant } from '../utils/g0-identity'

const EXT4_FREE = 16 * 1024 * 1024 * 1024
const ext4 = () => ({ type: 0xef53, bsize: 4096, bavail: Math.floor(EXT4_FREE / 4096) })
const gates = (ded: number, tmp: number, type = 0xef53) => (p: string) => p === '/tmp'
  ? { type: 0x01021994, bsize: 4096, bavail: Math.floor(tmp / 4096) }
  : { type, bsize: 4096, bavail: Math.floor(ded / 4096) }
const GI = 1024 ** 3
const MI = 1024 ** 2

const dirs: string[] = []
const handles: Array<{ close: () => void }> = []
afterEach(() => {
  for (const h of handles.splice(0)) {
    try {
      h.close()
    } catch {
      /* 已关闭 */
    }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function fixtureBase(tag: string): string {
  const d = mkdtempSync(join(tmpdir(), `t3g0-${tag}-`))
  dirs.push(d)
  return d
}

/** 16 槽预算矩阵用的合成 grant（路径指向夹具，预算观察不验身份） */
function fakeGrant(slotPath: string): G0VerifiedGrant {
  const st = lstatSync(slotPath)
  const sig = { path: slotPath, real: slotPath, dev: st.dev, ino: st.ino, uid: process.getuid?.() ?? 0, mode: st.mode }
  return {
    runId: 'a'.repeat(32),
    root: sig,
    tmp: { ...sig, path: join(slotPath, 'tmp'), ino: st.ino + 1 },
    xdg: { ...sig, path: join(slotPath, 'xdg'), ino: st.ino + 2 },
    attempts: { ...sig, path: join(slotPath, 'attempts'), ino: st.ino + 3 },
    owner: { pid: process.pid, starttime: 1, bootId: 'b'.repeat(36), rootFd: -1, receiptFd: -1 },
    receiptId: { dev: st.dev, ino: st.ino + 9 }
  }
}
const isWin = process.platform === 'win32'
const itLinux = isWin ? it.skip : it

describe('G0 签发入口分支', () => {
  it('非 Linux 显式拒绝（unsupported）', () => {
    const r = issueG0Owner({ platform: () => 'win32' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('unsupported')
  })
  itLinux('部分字段硬拒（incomplete-env）', () => {
    const r = issueG0Owner({
      statfs: ext4,
      env: { SYNAPSE_G0_ROOT: '/var/tmp/sg0-1000/r00' } as unknown as NodeJS.ProcessEnv
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('incomplete-env')
  })
  itLinux('完整但无效字段硬拒（重入校验失败即拒，不另签一轮掩盖）', () => {
    const env = {
      SYNAPSE_G0_ROOT: '/var/tmp/sg0-999999/r00', SYNAPSE_G0_RUN_ID: 'zz', SYNAPSE_G0_NONCE: 'yy',
      TMPDIR: '/x', TEMP: '/x', TMP: '/x', XDG_CONFIG_HOME: '/y'
    }
    const r = issueG0Owner({ statfs: ext4, env: env as unknown as NodeJS.ProcessEnv })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(['foreign-credential', 'identity-mismatch']).toContain(r.reason)
  })
})

describe('G0 占槽（mkdir 排他语义）', () => {
  itLinux('连续签发依次占 r00/r01；槽内三目录 0700 齐备；回执 0600 单链', () => {
    const base = fixtureBase('slots')
    const r1 = issueG0Owner({ baseDir: base, statfs: ext4 })
    expect(r1.ok).toBe(true)
    if (!r1.ok) return
    expect(r1.value.grant.root.path).toBe(join(base, 'r00'))
    expect(r1.value.issued).toBe(true)
    for (const d of ['tmp', 'xdg', 'attempts']) {
      const st = lstatSync(join(base, 'r00', d))
      expect(st.isDirectory()).toBe(true)
      expect(st.mode & 0o7777).toBe(0o700)
    }
    const rc = lstatSync(join(base, 'r00', 'grant.json'))
    expect(rc.isFile()).toBe(true)
    expect(rc.nlink).toBe(1)
    expect(rc.mode & 0o777).toBe(0o600)
    const r2 = issueG0Owner({ baseDir: base, statfs: ext4 })
    expect(r2.ok && r2.value.grant.root.path.endsWith('r01')).toBe(true)
    r1.value.retain('单测收口 r00')
    if (r2.ok) r2.value.retain('单测收口 r01')
  })
  itLinux('16 槽满→budget-exhausted；不造后缀/不换盘', () => {
    const base = fixtureBase('full')
    for (let i = 0; i < 16; i++) mkdirSync(join(base, `r${String(i).padStart(2, '0')}`), { mode: 0o700 })
    const r = issueG0Owner({ baseDir: base, statfs: ext4 })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('budget-exhausted')
    expect(readdirSync(base).filter((n) => /^r\d\d$/.test(n)).length).toBe(16)
  })
  itLinux('base 权限不符/是链接→foreign-credential 即停不接管', () => {
    const base = fixtureBase('bad')
    const foreign = join(base, 'b1')
    mkdirSync(foreign, { mode: 0o777 })
    // T3 基线修复（umask 无关）：mkdirSync 的 mode 受进程 umask 相交，验收环境
    // umask 077 会把 0o777 夹成 0o700、负控前提失效；显式 chmod 复位宽权限。
    chmodSync(foreign, 0o777)
    const r1 = issueG0Owner({ baseDir: foreign, statfs: ext4 })
    expect(r1.ok).toBe(false)
    if (!r1.ok) expect(r1.reason).toBe('foreign-credential')
    const link = join(base, 'b2')
    symlinkSync(foreign, link)
    const r2 = issueG0Owner({ baseDir: link, statfs: ext4 })
    expect(r2.ok).toBe(false)
    if (!r2.ok) expect(r2.reason).toBe('foreign-credential')
  })
  itLinux('主控裁决 a（T3 停点）：Singleton 三固定名 symlink 零费用不跟随；其它名 symlink 仍拒', () => {
    const base = fixtureBase('singleton')
    const slot = join(base, 'r00')
    mkdirSync(slot, { mode: 0o700 })
    mkdirSync(join(slot, 'tmp'), { recursive: true, mode: 0o700 })
    symlinkSync('/elsewhere/lock', join(slot, 'tmp', 'SingletonLock'))
    const okScan = totalG0SlotsCost(base)
    expect(okScan.ok).toBe(true)
    const foreign = join(slot, 'tmp', 'OtherLink')
    symlinkSync('/elsewhere/x', foreign)
    expect(totalG0SlotsCost(base)).toMatchObject({ ok: false, reason: 'measurement-unknown' })
  })
  itLinux('签发中断留空壳：空壳在场时新签发取下一槽且空壳计 1', () => {
    const base = fixtureBase('shell')
    mkdirSync(join(base, 'r00'), { mode: 0o700 })
    const r = issueG0Owner({ baseDir: base, statfs: ext4 })
    expect(r.ok === true && r.value.grant.root.path.endsWith('r01')).toBe(true)
    expect(readdirSync(join(base, 'r00')).length).toBe(0)
    expect(r.ok === true && readdirSync(base).filter((n) => /^r\d\d$/.test(n)).length).toBe(2)
    if (r.ok) r.value.retain('单测收口')
  })
})

describe('G0 失效与记名保留', () => {
  itLinux('retain 写一次 retained.json（≤4KiB、0600、字段齐、不吐 nonce、零退出字段）；凭据句柄转 spent；fd 收口', () => {
    const base = fixtureBase('retain')
    const r = issueG0Owner({ baseDir: base, statfs: ext4 })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const h = r.value
    const rootFd = h.grant.owner.rootFd
    const receiptFd = h.grant.owner.receiptFd
    const rt = h.retain('单测健康收口')
    expect(rt.ok).toBe(true)
    if (!rt.ok) return
    const rec = rt.value
    expect(rec.schema).toBe('synapse-g0-retained/1')
    expect(rec.rootPath).toBe(h.grant.root.path)
    expect(rec.reason).toBe('单测健康收口')
    expect(typeof rec.costBytes).toBe('number')
    expect('nonce' in rec).toBe(false)
    const rp = join(base, 'r00', 'retained.json')
    const st = lstatSync(rp)
    expect(st.size).toBeLessThanOrEqual(4096)
    expect(st.mode & 0o777).toBe(0o600)
    const text = readFileSync(rp, 'utf-8')
    expect(text).not.toMatch(/"nonce"\s*:/)
    expect(text).not.toMatch(/"(exit|exitCode|signal|exited)"\s*:/)
    expect(h.retain('二次收口')).toMatchObject({ ok: false, reason: 'spent' })
    expect(() => fstatSync(rootFd)).toThrow()
    expect(() => fstatSync(receiptFd)).toThrow()
  })
  itLinux('环境变量：tmp/xdg 下发字段指向本轮槽内目录且 HOME 不在内', () => {
    const base = fixtureBase('patch')
    const r = issueG0Owner({ baseDir: base, statfs: ext4 })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const p = r.value.envPatch
    const root = r.value.grant.root.path
    expect(p.SYNAPSE_G0_ROOT).toBe(root)
    expect(p.TMPDIR).toBe(join(root, 'tmp'))
    expect(p.TEMP).toBe(join(root, 'tmp'))
    expect(p.TMP).toBe(join(root, 'tmp'))
    expect(p.XDG_CONFIG_HOME).toBe(join(root, 'xdg'))
    expect(p.HOME).toBeUndefined()
    const runId = p.SYNAPSE_G0_RUN_ID ?? ''
    const nonce = p.SYNAPSE_G0_NONCE ?? ''
    expect(/^[0-9a-f]{32}$/.test(runId)).toBe(true)
    expect(/^[0-9a-f]{32}$/.test(nonce)).toBe(true)
    expect(runId).not.toBe(nonce)
    r.value.retain('单测收口')
  })
})

describe('G0 预算门（注入盘面读数）', () => {
  it('低盘门：等阈值通过；两块盘各低 1B 分别 disk-low；tmpfs/未知魔数/抛错 measurement-unknown', () => {
    expect(checkG0DiskGates({ statfs: gates(G0_DEDICATED_FREE_MIN_BYTES, G0_SYSTEM_TMP_FREE_MIN_BYTES) }).ok).toBe(true)
    const d1 = checkG0DiskGates({ statfs: gates(G0_DEDICATED_FREE_MIN_BYTES - 1, G0_SYSTEM_TMP_FREE_MIN_BYTES) })
    expect(d1).toMatchObject({ ok: false, reason: 'disk-low' })
    const t1 = checkG0DiskGates({ statfs: gates(G0_DEDICATED_FREE_MIN_BYTES, G0_SYSTEM_TMP_FREE_MIN_BYTES - 1) })
    expect(t1).toMatchObject({ ok: false, reason: 'disk-low' })
    expect(checkG0DiskGates({ statfs: gates(GI * 20, GI * 8, 0x01021994) })).toMatchObject({ ok: false, reason: 'measurement-unknown' })
    expect(checkG0DiskGates({ statfs: gates(GI * 20, GI * 8, 0x1234) })).toMatchObject({ ok: false, reason: 'measurement-unknown' })
    expect(checkG0DiskGates({ statfs: () => { throw new Error('EIO') } })).toMatchObject({ ok: false, reason: 'measurement-unknown' })
  })
  itLinux('低盘签发拒：disk-low 且零新建', () => {
    const base = fixtureBase('low')
    const r = issueG0Owner({ baseDir: base, statfs: gates(G0_DEDICATED_FREE_MIN_BYTES - 1, G0_SYSTEM_TMP_FREE_MIN_BYTES) })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('disk-low')
    expect(existsSync(base) ? readdirSync(base).filter((n) => /^r\d\d$/.test(n)).length : 0).toBe(0)
  })
  itLinux('单槽可用到 1 GiB 前一块，16 槽仍共享 8 GiB；任一达到上限即拒绝', () => {
    const base = fixtureBase('budget-boundary')
    const issued = issueG0Owner({ baseDir: base, statfs: ext4 })
    expect(issued.ok).toBe(true)
    if (!issued.ok) return
    const { grant } = issued.value
    try {
      const receipt = join(grant.root.path, 'grant.json')
      const { budget } = JSON.parse(readFileSync(receipt, 'utf8'))
      // 每槽只计一个文件，以 st_blocks 的 512 B 为最小步长，不实际填盘。
      const sample = (own: number, peer = 0) => checkG0Admission(grant, {
        statfs: ext4,
        readdir: () => ['grant.json'],
        lstat: (p) => {
          if (!p.endsWith('/grant.json')) return lstatSync(p)
          const file = lstatSync(receipt)
          file.blocks = (p === receipt ? own : peer) / 512
          return file
        }
      })
      expect(sample(GI - 512)).toMatchObject({ ok: true, value: { slotBytes: GI - 512 } })
      expect(sample(GI)).toMatchObject({ ok: false, reason: 'budget-exhausted' })
      for (let i = 1; i < 16; i++) mkdirSync(join(base, `r${String(i).padStart(2, '0')}`), { mode: 0o700 })
      expect(sample(512 * MI - 512, 512 * MI)).toMatchObject({ ok: true, value: { totalBytes: 8 * GI - 512 } })
      expect(sample(512 * MI, 512 * MI)).toMatchObject({ ok: false, reason: 'budget-exhausted' })
      expect(budget).toMatchObject({ perSlotReservedBytes: GI, totalReservedBytes: 8 * GI })
    } finally {
      issued.value.retain('单测收口')
    }
  })
  itLinux('16 槽合计预留与单槽门：注入读数下分别拒绝（预算源恒 pilot-unmeasured）', () => {
    const base = fixtureBase('admission')
    for (let i = 0; i < 15; i++) mkdirSync(join(base, `r${String(i).padStart(2, '0')}`), { mode: 0o700 })
    const r = issueG0Owner({ baseDir: base, statfs: ext4 })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const grant = fakeGrant(r.value.grant.root.path)
    const slotList = Array.from({ length: 16 }, (_, i) => `r${String(i).padStart(2, '0')}`)
    const ownSlot = grant.root.path
    const dirLike = (ino: number) => ({ isDirectory: () => true, isSymbolicLink: () => false, isFile: () => false, dev: grant.root.dev, ino, blocks: 8, mode: 0o700, uid: 0 })
    const fileLike = (blocks: number) => ({ isDirectory: () => false, isSymbolicLink: () => false, isFile: () => true, dev: grant.root.dev, ino: 1, blocks, mode: 0o600, uid: 0 })
    const slotRe = /\/r\d\d$/
    const big = Math.floor(GI / 512) + 1
    const vSlot = checkG0Admission(grant, {
      lstat: (p: string) => (p === base || slotRe.test(p) ? dirLike(100 + (Number(p.slice(-2)) || 0)) : fileLike(big)),
      readdir: (p: string) => (p === base ? slotList : p === ownSlot ? ['blob'] : [])
    })
    expect(vSlot).toMatchObject({ ok: false, reason: 'budget-exhausted' })
    const mid = Math.floor((570 * MI) / 512)
    const small = Math.floor((100 * MI) / 512)
    const vTotal = checkG0Admission(grant, {
      lstat: (p: string) => (p === base || slotRe.test(p) ? dirLike(100 + (Number(p.slice(-2)) || 0)) : p.startsWith(ownSlot + '/') ? fileLike(small) : fileLike(mid)),
      readdir: (p: string) => (p === base ? slotList : ['blob'])
    })
    expect(vTotal).toMatchObject({ ok: false, reason: 'budget-exhausted' })
    const vBad = checkG0Admission(grant, {
      readdir: (p: string) => { if (p === ownSlot) throw new Error('EIO'); return [] }
    })
    expect(vBad).toMatchObject({ ok: false, reason: 'measurement-unknown' })
    const vReal = checkG0Admission(grant)
    expect(vReal.ok).toBe(true)
    if (vReal.ok) expect(vReal.value.budgetSource).toBe('pilot-unmeasured')
    expect(JSON.stringify(totalG0SlotsCost(base)).includes('pilot-unmeasured')).toBe(false)
    r.value.retain('单测收口')
  })
})

describe('G0 导入面纪律', () => {
  it('供给模块导入零盘访问副作用（夹具在导入前后状态不变）', async () => {
    const base = fixtureBase('import')
    const before = existsSync(base)
    await import('../utils/g0-owner')
    await import('../utils/g0-identity')
    await import('../utils/g0-budget')
    expect(existsSync(base)).toBe(before)
    expect(readdirSync(base).length).toBe(0)
  })
})
