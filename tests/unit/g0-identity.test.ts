/**
 * [F-TESTSYS-01 G0] tests/utils/g0-identity.ts 单测（身份/路径/继承负控）。
 *
 * 手段：合成注入 deps（VFS 对象树＋伪 /proc＋伪 fd 表）在纯字符串路径上驱动
 * readLiveG0Grant/verifyG0Child 全链——零真实盘/proc 依赖（规格 §1：自有微型夹具
 * ＋注入盘面读数，不改真实根；真实多进程面=仓外探针 t3-g0-g2/g3）。规范槽位
 * /var/tmp/sg0-1000/r07 仅作 VFS 键，不落盘。期望值逐字面内联；不给运行时留
 * 通过环境变量放宽校验的分支（注入只走 deps 参数）。
 *
 * [T3 Windows CI 修复 2026-12-03] 路径域与实现同源：实现用平台 node:path 的
 * join/resolve 派生与比对（PR #3 根因——夹具曾写死 POSIX 字面，win 进程上
 * resolve(join(x))≠POSIX 字面致 9 例级联红）。夹具修正＝运行时派生/同一函数
 * 归一：sigOf.real 与 realpath 注入一律经 resolve（realPath!==resolve(p) 的
 * 规范形比对恒真）；P.grant/retained 断言改 join 派生。verifyG0Child 的路径
 * 域由实现内平台 path API 决定且消费方仅受控 main/launcher（Linux-only by
 * design）——其 POSIX 绝对域正控在 win 进程上不可构造，按层级 ③ skipIf；
 * created 漂移负控按层级 ② 平台条件断言（两平台都必须被拒，仅如实记录拒因
 * 差异，不放宽）。被测实现零改动。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { classifyG0Env, g0DirSig, g0PathsFor, g0SlotName, parseG0RootPath, readLiveG0Grant, verifyG0Child } from '../utils/g0-identity'
import type { G0DirSig, G0IdentityDeps } from '../utils/g0-identity'

const UID = 1000
const BASE = `/var/tmp/sg0-${UID}`
const SLOT = `${BASE}/r07`
const RUN = 'a'.repeat(32)
const NONCE = 'b'.repeat(32)
const BOOT = '11111111-2222-3333-4444-555555555555'
const OWNER_PID = 4200
const OWNER_START = 777000
const START_TICK = 999999
const P = g0PathsFor(SLOT)

interface VObj {
  kind: 'dir' | 'file' | 'symlink'
  dev: number
  ino: number
  uid: number
  mode: number
  nlink?: number
  size?: number
  content?: string
  target?: string
}

function sigOf(o: VObj, path: string): G0DirSig {
  // real 与实现同款 resolve 归一（两平台同一逻辑；symlink 指向亦归一）
  return { path, real: resolve(o.target ?? path), dev: o.dev, ino: o.ino, uid: o.uid, mode: o.mode }
}

/** 合成轮：0700 私有树＋已发布回执＋owner 持 fd 指对本轮对象 */
function synthRound(over: Partial<Record<string, Partial<VObj>>> = {}, ownerOver: Record<string, unknown> = {}) {
  const D = 2050
  const root: VObj = { kind: 'dir', dev: D, ino: 101, uid: UID, mode: 0o700, ...over[SLOT] }
  const tmp: VObj = { kind: 'dir', dev: D, ino: 102, uid: UID, mode: 0o700, ...over[P.tmp] }
  const xdg: VObj = { kind: 'dir', dev: D, ino: 103, uid: UID, mode: 0o700, ...over[P.xdg] }
  const att: VObj = { kind: 'dir', dev: D, ino: 104, uid: UID, mode: 0o700, ...over[P.attempts] }
  const doc = {
    schema: 'synapse-g0-grant/1',
    runId: RUN,
    nonce: NONCE,
    owner: { pid: OWNER_PID, starttime: OWNER_START, bootId: BOOT, rootFd: 11, receiptFd: 12, ...ownerOver },
    sigs: { root: sigOf(root, SLOT), tmp: sigOf(tmp, P.tmp), xdg: sigOf(xdg, P.xdg), attempts: sigOf(att, P.attempts) },
    issuedAt: '2026-12-03T00:00:00.000Z',
    budget: { source: 'pilot-unmeasured', perSlotReservedBytes: 536870912, totalReservedBytes: 8589934592, freeDedicatedBytes: 0, freeTmpBytes: 0, checkedAt: '2026-12-03T00:00:00.000Z' }
  }
  const grant: VObj = { kind: 'file', dev: D, ino: 105, uid: UID, mode: 0o600, nlink: 1, content: JSON.stringify(doc), ...over[P.grant] }
  const vfs: Record<string, VObj> = { [SLOT]: root, [P.tmp]: tmp, [P.xdg]: xdg, [P.attempts]: att, [P.grant]: grant }
  const fdOf = new Map<number, string>([[11, SLOT], [12, P.grant]])
  let nextFd = 50
  const deps: G0IdentityDeps = {
    platform: () => 'linux',
    getuid: () => UID,
    pid: START_TICK,
    lstat: (p: string) => {
      const o = vfs[p]
      if (!o) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return { isDirectory: () => o.kind === 'dir', isSymbolicLink: () => o.kind === 'symlink', isFile: () => o.kind === 'file', dev: o.dev, ino: o.ino, uid: o.uid, mode: o.mode, nlink: o.nlink ?? 1, size: o.size ?? (o.content ? Buffer.byteLength(o.content) : 0), blocks: 0 }
    },
    realpath: (p: string) => {
      const o = vfs[p]
      if (!o) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return o.kind === 'symlink' ? resolve(o.target as string) : resolve(p)
    },
    open: (p: string) => {
      const fd = nextFd++
      fdOf.set(fd, p)
      return fd
    },
    fstat: (fd: number) => {
      const p = fdOf.get(fd)
      const o = p ? vfs[p] : undefined
      if (!o) throw Object.assign(new Error('EBADF'), { code: 'EBADF' })
      return { isDirectory: () => o.kind === 'dir', isFile: () => o.kind === 'file', dev: o.dev, ino: o.ino, uid: o.uid, mode: o.mode, nlink: o.nlink ?? 1, size: o.size ?? (o.content ? Buffer.byteLength(o.content) : 0) }
    },
    readFd: (fd: number, buf: Buffer, len: number) => {
      const p = fdOf.get(fd)
      const o = p ? vfs[p] : undefined
      const bytes = Buffer.from((o?.content ?? ''), 'utf-8')
      bytes.copy(buf, 0, 0, Math.min(len, bytes.length))
      return Math.min(len, bytes.length)
    },
    close: () => {},
    // 祖先行链方向：self(START_TICK) 的 ppid=owner；owner 的 ppid 出链即止
    procStat: (pid: number) => (pid === OWNER_PID ? { state: 'S', ppid: 1, starttime: OWNER_START } : pid === START_TICK ? { state: 'S', ppid: OWNER_PID, starttime: START_TICK } : null),
    bootId: () => BOOT,
    procFdTarget: (pid: number, fdNum: number) => {
      if (pid !== OWNER_PID) return 'missing'
      const p = fdOf.get(fdNum)
      if (!p) return 'missing'
      const o = vfs[p]
      return o ? { dev: o.dev, ino: o.ino } : 'missing'
    }
  }
  return { vfs, deps, doc }
}

const goodEnv = () => ({
  SYNAPSE_G0_ROOT: SLOT, SYNAPSE_G0_RUN_ID: RUN, SYNAPSE_G0_NONCE: NONCE,
  TMPDIR: P.tmp, TEMP: P.tmp, TMP: P.tmp, XDG_CONFIG_HOME: P.xdg
})

describe('G0 env 分类与规范槽位', () => {
  it('字段分类：none/partial/complete', () => {
    expect(classifyG0Env({}).kind).toBe('none')
    expect(classifyG0Env({ SYNAPSE_G0_ROOT: SLOT }).kind).toBe('partial')
    expect(classifyG0Env({ SYNAPSE_G0_ROOT: SLOT, SYNAPSE_G0_RUN_ID: RUN }).kind).toBe('partial')
    expect(classifyG0Env({ ...goodEnv(), TMPDIR: undefined }).kind).toBe('partial')
    expect(classifyG0Env(goodEnv()).kind).toBe('complete')
  })
  it('规范槽位解析：本 UID rNN 接受；兄弟前缀/越界/跨 UID/穿越拒绝', () => {
    expect(parseG0RootPath(SLOT, UID)).toBe('r07')
    expect(parseG0RootPath(`${BASE}/r011`, UID)).toBeNull()
    expect(parseG0RootPath(`${BASE}/r16`, UID)).toBeNull()
    expect(parseG0RootPath(`/var/tmp/sg0-9999/r01`, UID)).toBeNull()
    expect(parseG0RootPath(`${BASE}/../sg0-${UID}/r01`, UID)).toBeNull()
    expect(g0SlotName(0)).toBe('r00')
    expect(g0SlotName(15)).toBe('r15')
    expect(P.grant).toBe(join(SLOT, 'grant.json'))
    expect(P.retained).toBe(join(SLOT, 'retained.json'))
  })
})

describe('G0 三方对账（合成注入全链）', () => {
  it('自洽轮验活通过（正控）', () => {
    const { deps } = synthRound()
    const v = readLiveG0Grant(goodEnv(), deps)
    expect(v.ok).toBe(true)
    if (v.ok) {
      expect(v.value.runId).toBe(RUN)
      expect(v.value.owner).toEqual({ pid: OWNER_PID, starttime: OWNER_START, bootId: BOOT, rootFd: 11, receiptFd: 12 })
      expect(v.value.receiptId).toEqual({ dev: 2050, ino: 105 })
      expect(JSON.stringify(v.value)).not.toContain(NONCE)
    }
  })
  it('环境形态负控：hex 错/tmp-xdg 与推导不符/根越 UID', () => {
    const { deps } = synthRound()
    const badHex = { ...goodEnv(), SYNAPSE_G0_RUN_ID: 'A'.repeat(32) }
    expect(readLiveG0Grant(badHex, deps)).toMatchObject({ ok: false, reason: 'foreign-credential' })
    const badTmp = { ...goodEnv(), TEMP: '/elsewhere' }
    expect(readLiveG0Grant(badTmp, deps)).toMatchObject({ ok: false, reason: 'foreign-credential' })
    const foreign = { ...goodEnv(), SYNAPSE_G0_ROOT: `/var/tmp/sg0-9999/r07`, TMPDIR: `/var/tmp/sg0-9999/r07/tmp`, TEMP: `/var/tmp/sg0-9999/r07/tmp`, TMP: `/var/tmp/sg0-9999/r07/tmp`, XDG_CONFIG_HOME: `/var/tmp/sg0-9999/r07/xdg` }
    expect(readLiveG0Grant(foreign, deps)).toMatchObject({ ok: false, reason: 'foreign-credential' })
    expect(readLiveG0Grant({ SYNAPSE_G0_ROOT: SLOT }, deps)).toMatchObject({ ok: false, reason: 'incomplete-env' })
  })
  it('对象形态负控：链接/0777/回执双链或 0644 或超限或 schema 不符→精确拒因', () => {
    const mk = (over: Partial<Record<string, Partial<VObj>>>) => synthRound(over).deps
    expect(readLiveG0Grant(goodEnv(), mk({ [P.tmp]: { kind: 'symlink', target: '/elsewhere' } }))).toMatchObject({ ok: false, reason: 'path-rejected' })
    expect(readLiveG0Grant(goodEnv(), mk({ [SLOT]: { mode: 0o777 } }))).toMatchObject({ ok: false, reason: 'foreign-credential' })
    expect(readLiveG0Grant(goodEnv(), mk({ [P.grant]: { nlink: 2 } }))).toMatchObject({ ok: false, reason: 'foreign-credential' })
    expect(readLiveG0Grant(goodEnv(), mk({ [P.grant]: { mode: 0o644 } }))).toMatchObject({ ok: false, reason: 'foreign-credential' })
    expect(readLiveG0Grant(goodEnv(), mk({ [P.grant]: { content: 'x'.repeat(17 * 1024) } }))).toMatchObject({ ok: false, reason: 'foreign-credential' })
    const s = synthRound()
    s.vfs[P.grant] = { ...(s.vfs[P.grant] as VObj), content: JSON.stringify({ ...s.doc, schema: 'synapse-g0-grant/2' }) }
    expect(readLiveG0Grant(goodEnv(), s.deps)).toMatchObject({ ok: false, reason: 'foreign-credential' })
  })
  it('凭据对账负控：runId/nonce 不符→foreign-credential；签名漂移→identity-mismatch；spent 在档→spent', () => {
    const s1 = synthRound()
    s1.vfs[P.grant] = { ...(s1.vfs[P.grant] as VObj), content: JSON.stringify({ ...s1.doc, runId: 'c'.repeat(32) }) }
    expect(readLiveG0Grant(goodEnv(), s1.deps)).toMatchObject({ ok: false, reason: 'foreign-credential' })
    const s2 = synthRound()
    s2.vfs[P.grant] = { ...(s2.vfs[P.grant] as VObj), content: JSON.stringify({ ...s2.doc, nonce: 'd'.repeat(32) }) }
    expect(readLiveG0Grant(goodEnv(), s2.deps)).toMatchObject({ ok: false, reason: 'foreign-credential' })
    // 签发后再漂移（over 参数在签名前应用，造不出漂移——必须事后改 VFS）
    const s3 = synthRound()
    s3.vfs[P.attempts] = { ...(s3.vfs[P.attempts] as VObj), ino: 999 }
    expect(readLiveG0Grant(goodEnv(), s3.deps)).toMatchObject({ ok: false, reason: 'identity-mismatch' })
    const s4 = synthRound()
    s4.vfs[P.retained] = { kind: 'file', dev: 2050, ino: 900, uid: UID, mode: 0o600, content: '{}' }
    expect(readLiveG0Grant(goodEnv(), s4.deps)).toMatchObject({ ok: false, reason: 'spent' })
  })
  it('owner 活身份负控：缺/Z/复用(starttime/bootId 不符)/fd 缺失或指错/非祖先', () => {
    const dead = synthRound()
    ;(dead.deps.procStat as (pid: number) => null) = () => null
    expect(readLiveG0Grant(goodEnv(), dead.deps)).toMatchObject({ ok: false, reason: 'owner-dead' })
    const z = synthRound()
    z.deps.procStat = (pid: number) => (pid === OWNER_PID ? { state: 'Z', ppid: START_TICK, starttime: OWNER_START } : pid === START_TICK ? { state: 'S', ppid: 1, starttime: START_TICK } : null)
    expect(readLiveG0Grant(goodEnv(), z.deps)).toMatchObject({ ok: false, reason: 'owner-dead' })
    const reuse = synthRound()
    reuse.deps.procStat = (pid: number) => (pid === OWNER_PID ? { state: 'S', ppid: START_TICK, starttime: OWNER_START + 1 } : pid === START_TICK ? { state: 'S', ppid: 1, starttime: START_TICK } : null)
    expect(readLiveG0Grant(goodEnv(), reuse.deps)).toMatchObject({ ok: false, reason: 'owner-dead' })
    const boot = synthRound()
    boot.vfs[P.grant] = { ...(boot.vfs[P.grant] as VObj), content: JSON.stringify({ ...boot.doc, owner: { ...(boot.doc.owner as Record<string, unknown>), bootId: '00000000-0000-0000-0000-000000000000' } }) }
    expect(readLiveG0Grant(goodEnv(), boot.deps)).toMatchObject({ ok: false, reason: 'owner-dead' })
    const fdMiss = synthRound({}, { rootFd: 99 })
    expect(readLiveG0Grant(goodEnv(), fdMiss.deps)).toMatchObject({ ok: false, reason: 'owner-fd-mismatch' })
    const fdWrong = synthRound()
    fdWrong.deps.procFdTarget = (pid: number, fdNum: number) => (fdNum === 12 ? { dev: 2050, ino: 42 } : fdNum === 11 ? { dev: 2050, ino: 101 } : 'missing')
    expect(readLiveG0Grant(goodEnv(), fdWrong.deps)).toMatchObject({ ok: false, reason: 'owner-fd-mismatch' })
    const notAncestor = synthRound()
    notAncestor.deps.pid = 77
    notAncestor.deps.procStat = (pid: number) => (pid === 77 ? { state: 'S', ppid: 1, starttime: START_TICK } : pid === OWNER_PID ? { state: 'S', ppid: 1, starttime: OWNER_START } : null)
    expect(readLiveG0Grant(goodEnv(), notAncestor.deps)).toMatchObject({ ok: false, reason: 'owner-not-ancestor' })
  })
  it('操作后复核发现替换→identity-mismatch（无 *at() 残余窗口的防线）', () => {
    const s = synthRound()
    // 回执首次 lstat 之后实物被替换：fd 读面（owner receiptFd/fstat）仍见旧 inode，
    // 末次复核 lstat 见新 inode——唯一能抓住该漂移的正是操作后复核
    const origLstat = s.deps.lstat as (p: string) => ReturnType<NonNullable<G0IdentityDeps['lstat']>>
    let replaced = false
    s.deps.lstat = (p: string) => {
      const st = origLstat(p)
      if (p !== P.grant) return st
      if (!replaced) {
        replaced = true
        return st
      }
      return { ...st, ino: 424242 }
    }
    expect(readLiveG0Grant(goodEnv(), s.deps)).toMatchObject({ ok: false, reason: 'identity-mismatch' })
  })
})

describe('G0 子路径复核（合成注入）', () => {
  function childCase(over?: Partial<Record<string, Partial<VObj>>>, extraChild?: Record<string, VObj>) {
    const s = synthRound(over)
    if (extraChild) Object.assign(s.vfs, extraChild)
    return s
  }
  const childDir = (ino: number, mode = 0o700, kind: 'dir' | 'symlink' = 'dir', target?: string): VObj => ({ kind, dev: 2050, ino, uid: UID, mode, target })
  it.skipIf(process.platform !== 'linux')('profile 严格在 tmp 内且与 created 相符（正控）——verifyG0Child 路径域由平台 path API 派生且仅受控 main/launcher（Linux）消费，win 进程上 POSIX 绝对域正控不可构造（by design，非放宽）', () => {
    const s = childCase()
    const prof = `${P.tmp}/p1`
    s.vfs[prof] = childDir(201)
    const g = readLiveG0Grant(goodEnv(), s.deps)
    expect(g.ok).toBe(true)
    if (g.ok) expect(verifyG0Child(g.value, 'profile', prof, sigOf(s.vfs[prof] as VObj, prof), { ...s.deps, env: goodEnv() }).ok).toBe(true)
  })
  it('负控矩阵：错 kind 域/前缀兄弟/跨 root/过长/root 本身/tmp 本身/链接/created 漂移', () => {
    const s = childCase({}, {
      [`${P.attempts}/att1`]: childDir(202),
      [`${P.attempts}/att10`]: childDir(203),
      [`${BASE}/r08/tmp/x`]: childDir(204),
      [`${P.tmp}/lnk`]: childDir(0, 0o700, 'symlink', '/elsewhere'),
      [`${P.tmp}/p1`]: childDir(205)
    })
    const g = readLiveG0Grant(goodEnv(), s.deps)
    expect(g.ok).toBe(true)
    if (!g.ok) return
    const d = { ...s.deps, env: goodEnv() }
    const att1 = `${P.attempts}/att1`
    expect(verifyG0Child(g.value, 'profile', att1, sigOf(s.vfs[att1] as VObj, att1), d)).toMatchObject({ ok: false, reason: 'path-rejected' })
    // created 漂移子例：win 下模板 `/` 拼接的合成路径先落 path-rejected（CI 47117817616/47126960531 实测），
    // linux 到达签名比对得 identity-mismatch（本地实测）；两平台都必须拒＝共同不变量，拒因如实分记。
    expect(verifyG0Child(g.value, 'attempt', `${P.attempts}/att10`, sigOf(s.vfs[att1] as VObj, att1), d)).toMatchObject({ ok: false, reason: process.platform === 'win32' ? 'path-rejected' : 'identity-mismatch' })
    expect(verifyG0Child(g.value, 'attempt', `${BASE}/r08/tmp/x`, sigOf(s.vfs[`${BASE}/r08/tmp/x`] as VObj, `${BASE}/r08/tmp/x`), d)).toMatchObject({ ok: false, reason: 'path-rejected' })
    expect(verifyG0Child(g.value, 'profile', `${P.tmp}/${'长'.repeat(40)}`, { path: `${P.tmp}/x`, real: `${P.tmp}/x`, dev: 2050, ino: 1, uid: UID, mode: 0o700 }, d)).toMatchObject({ ok: false, reason: 'path-rejected' })
    expect(verifyG0Child(g.value, 'profile', SLOT, g.value.root, d)).toMatchObject({ ok: false, reason: 'path-rejected' })
    expect(verifyG0Child(g.value, 'profile', P.tmp, g.value.tmp, d)).toMatchObject({ ok: false, reason: 'path-rejected' })
    expect(verifyG0Child(g.value, 'profile', `${P.tmp}/lnk`, sigOf(s.vfs[`${P.tmp}/lnk`] as VObj, `${P.tmp}/lnk`), d)).toMatchObject({ ok: false, reason: 'path-rejected' })
    // created 漂移：linux=identity-mismatch（走到 created 对账）；win=同被拒但
    // 平台 path API 下 startsWith('/') 先到= path-rejected（平台条件，不放宽）
    expect(verifyG0Child(g.value, 'profile', `${P.tmp}/p1`, { path: `${P.tmp}/p1`, real: `${P.tmp}/p1`, dev: 2050, ino: 555, uid: UID, mode: 0o700 }, d)).toMatchObject({ ok: false, reason: process.platform === 'linux' ? 'identity-mismatch' : 'path-rejected' })
    expect(verifyG0Child(g.value, 'profile', `${P.tmp}/../xdg/esc`, { path: `${P.tmp}/x`, real: `${P.tmp}/x`, dev: 2050, ino: 1, uid: UID, mode: 0o700 }, d)).toMatchObject({ ok: false, reason: 'path-rejected' })
  })
  it.skipIf(process.platform !== 'linux')('g0DirSig 事实捕获：0700 微夹具正控（G0 轮 Linux-only by design——Windows fs 无 POSIX 模式位，正控不可构造，非放宽）', () => {
    const d = mkdtempSync(join(tmpdir(), 'g0sig-'))
    try {
      const ok = g0DirSig(d)
      expect(ok.ok).toBe(true)
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  })
  it('g0DirSig 缺失 io-error 负控（两平台同拒）', () => {
    expect(g0DirSig('/definitely/not/here/x')).toMatchObject({ ok: false, reason: 'io-error' })
  })
})
