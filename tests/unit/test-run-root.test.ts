/**
 * [F-TESTSYS-01 T1 首片] tests/utils/test-run-root.mjs 单测（第一职责：候选选择/
 * 短路径边界/轮根创建/一次性回执）。类型垫片=test-run-root.d.mts；删除准入与归档
 * 的单测=tests/unit/test-run-root-reclaim.test.ts；真实进程链（真实 PW CLI→单
 * worker→单叶子）=tests/diagnostics/t1/round-chain.test.ts。
 *
 * 约束来源：T1 轻量分阶段用户裁决（handoff-approved-execution.md 第 20 行）——
 * 仅物理磁盘候选（tmpfs 拒绝）、受信父目录短私有 0700、已有无标记不认领、
 * UTF-8 字节 67 边界不放宽（口径同 run-profile-lock-probe.mjs 的
 * POSIX_TMPDIR_BYTES_MAX——sun_path 108 预算）、初始回执先于任何 spawn、
 * 未校准预算不宣称已校准。statfs/回执写入器为注入缝（单测零真实候选依赖）；
 * 期望值逐字面内联（e2e-userdata-sweep.test.ts 同型）。涉及真实 fs/proc 的用例
 * 在 win32 早退（chmod/proc 不可移植）。[20261203 Windows CI 修复] 候选选择组
 * 一律用 hermetic mkdtemp 真目录作候选（字面 /var/tmp 在 win32 不存在，会提前
 * 走「缺失/非目录」分支而到不了注入的 statfs 缝）——两平台跑同一选择逻辑。
 */
import { closeSync, existsSync, fstatSync, lstatSync, mkdtempSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_ROUND_PARENTS,
  POSIX_TMP_BYTES_MAX,
  RECEIPT_FILE,
  ROUND_SCHEMA,
  ROUND_TOPOLOGY,
  ROOT_PREFIX,
  TMPFS_MAGIC,
  UNCALIBRATED_FLOOR_BYTES,
  assertShortRoundPaths,
  byteLengthUtf8,
  createRoundRoot,
  readJsonStrict,
  selectRoundParent,
  updateReceiptCliExit,
  writeJsonExclusive
} from '../utils/test-run-root.mjs'
import type { RoundRoot } from '../utils/test-run-root.mjs'

/** 注入用 statfs 造值（type/bSize/availBytes 三参即够） */
function fakeStatfs(fsType: number, availBytes: number): () => { type: number; bsize: number; bavail: number } {
  return () => ({ type: fsType, bsize: 4096, bavail: Math.floor(availBytes / 4096) })
}
const EXT4 = 0xef53

const created: RoundRoot[] = []
const tempDirs: string[] = []

function track(round: RoundRoot): RoundRoot {
  created.push(round)
  return round
}

afterEach(() => {
  for (const r of created.splice(0)) {
    try {
      closeSync(r.fd)
    } catch {
      // 已关闭（reclaim 内部关闭）即跳过
    }
    rmSync(r.root.path, { recursive: true, force: true })
  }
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function freshParent(): string {
  const p = mkdtempSync(join(tmpdir(), 't1-root-ut-'))
  tempDirs.push(p)
  return p
}

describe('轮根候选选择（selectRoundParent——仅物理磁盘，tmpfs/未知文件系统拒绝）', () => {
  it('ext4 磁盘候选通过，budget 如实记录（bavail×bsize、calibrated:false）', () => {
    const parent = freshParent() // hermetic 候选（真目录；win32 同一逻辑）
    const r = selectRoundParent([parent], { statfs: fakeStatfs(EXT4, 8_000_000_000) })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.parent).toBe(parent)
    expect(r.budget.freeBytes).toBe(8_000_000_000)
    expect(r.budget.floorBytes).toBe(UNCALIBRATED_FLOOR_BYTES)
    expect(r.budget.calibrated).toBe(false)
    expect(r.budget.fsType).toBe(EXT4)
  })

  it('tmpfs 拒绝、未知魔数拒绝、statfs 抛错拒绝（fail-closed，无一放行）', () => {
    const parent = freshParent() // hermetic 候选（真目录；win32 同一逻辑）
    const tmpfs = selectRoundParent([parent], { statfs: fakeStatfs(TMPFS_MAGIC, 8_000_000_000) })
    expect(tmpfs.ok).toBe(false)
    if (!tmpfs.ok) expect(tmpfs.reason).toContain('tmpfs')
    const unknown = selectRoundParent([parent], { statfs: fakeStatfs(0xdeadbeef, 8_000_000_000) })
    expect(unknown.ok).toBe(false)
    const boom = selectRoundParent([parent], {
      statfs: () => {
        throw new Error('EIO')
      }
    })
    expect(boom.ok).toBe(false)
    if (!boom.ok) expect(boom.reason).toContain('EIO')
  })

  it.skipIf(process.platform === 'win32')('父目录缺失/符号链接/普通文件一律拒绝（受信父目录=真实目录）', () => {
    const missing = selectRoundParent([join(tmpdir(), 't1-ut-missing-parent-xyz')], { statfs: fakeStatfs(EXT4, 8_000_000_000) })
    expect(missing.ok).toBe(false)
    const real = freshParent()
    const link = join(real, 'link-to-parent')
    symlinkSync(real, link)
    tempDirs.push(link)
    expect(selectRoundParent([link], { statfs: fakeStatfs(EXT4, 8_000_000_000) }).ok).toBe(false)
    const file = join(real, 'plain-file')
    writeFileSync(file, 'x')
    expect(selectRoundParent([file], { statfs: fakeStatfs(EXT4, 8_000_000_000) }).ok).toBe(false)
  })

  it('磁盘可用量边界：低于下限拒绝、恰等下限放行、远超放行（预算边界不放宽）', () => {
    const parent = freshParent() // hermetic 候选（真目录；win32 同一逻辑）
    const below = selectRoundParent([parent], { statfs: fakeStatfs(EXT4, UNCALIBRATED_FLOOR_BYTES - 1) })
    expect(below.ok).toBe(false)
    const exact = selectRoundParent([parent], { statfs: fakeStatfs(EXT4, UNCALIBRATED_FLOOR_BYTES) })
    expect(exact.ok).toBe(true)
    const plenty = selectRoundParent([parent], { statfs: fakeStatfs(EXT4, 64 * 1024 * 1024 * 1024) })
    expect(plenty.ok).toBe(true)
  })

  it('多候选按序取首个通过者；全部失败给出逐条原因', () => {
    const good = freshParent()
    const mixed = selectRoundParent([join(tmpdir(), 't1-ut-nope'), good], { statfs: fakeStatfs(EXT4, 8_000_000_000) })
    expect(mixed.ok).toBe(true)
    if (mixed.ok) expect(mixed.parent).toBe(good)
    const none = selectRoundParent([join(tmpdir(), 't1-ut-nope'), join(tmpdir(), 't1-ut-nope2')], { statfs: fakeStatfs(TMPFS_MAGIC, 8_000_000_000) })
    expect(none.ok).toBe(false)
    if (!none.ok) expect(none.reason).toContain('t1-ut-nope')
  })

  it('[常数钉] 默认候选=/var/tmp；TMPFS_MAGIC/下限/67 边界/拓扑串逐字面', () => {
    expect(DEFAULT_ROUND_PARENTS).toEqual(['/var/tmp'])
    expect(TMPFS_MAGIC).toBe(0x01021994)
    expect(UNCALIBRATED_FLOOR_BYTES).toBe(1024 * 1024 * 1024)
    expect(POSIX_TMP_BYTES_MAX).toBe(67)
    expect(ROUND_TOPOLOGY).toBe('host>cli>worker>leaf')
    expect(ROUND_SCHEMA).toBe('synapse-t1-round/1')
  })
})

describe('短路径边界（assertShortRoundPaths——UTF-8 字节 ≤67，不放宽）', () => {
  it('恰好 67 字节放行，68 字节拒绝（root/tmp/xdg 各自校验）', () => {
    // '/r' + '/' + 'tmp' = 7；root 名补足到 60 字节 → tmp 路径 67
    const name60 = 'r'.repeat(60)
    expect(byteLengthUtf8(join('/r', name60, 'tmp'))).toBe(67)
    expect(assertShortRoundPaths({ root: join('/r', name60), tmp: join('/r', name60, 'tmp'), xdg: join('/r', name60, 'xdg') }).ok).toBe(true)
    const name61 = 'r'.repeat(61)
    const over = assertShortRoundPaths({ root: join('/r', name61), tmp: join('/r', name61, 'tmp'), xdg: join('/r', name61, 'xdg') })
    expect(over.ok).toBe(false)
    if (!over.ok) expect(over.reason).toContain('67')
    // 仅 xdg 超界同样拒绝（逐槽校验）
    const xdgOver = assertShortRoundPaths({ root: join('/r', name60), tmp: join('/r', name60, 'tmp'), xdg: join('/r', name60, 'x'.repeat(50)) })
    expect(xdgOver.ok).toBe(false)
    if (!xdgOver.ok) expect(xdgOver.reason).toContain('xdg')
  })

  it('中文按 UTF-8 实字节计（字符数不越界但字节数越界即拒绝）', () => {
    // 21 个中文字 × 3 bytes = 63 + '/tmp' 4 + '/' 1 = 68 > 67（字符数仅 26）
    const name = '测'.repeat(21)
    expect(byteLengthUtf8(name)).toBe(63)
    const r = assertShortRoundPaths({ root: join('/r', name), tmp: join('/r', name, 'tmp'), xdg: join('/r', name, 'xdg') })
    expect(r.ok).toBe(false)
  })
})

describe.skipIf(process.platform === 'win32')('轮根创建（createRoundRoot——排他 0700、一次性回执先于任何 spawn；win32 平台守卫拒绝，not_run）', () => {
  it('创建成功：根/槽目录 0700、fd 锚定 dev/ino、回执落盘且三槽未 spawn', () => {
    const parent = freshParent()
    const r = createRoundRoot({
      parent,
      deps: { statfs: fakeStatfs(EXT4, 8_000_000_000) },
      toolchain: { node: 'v24.20.0', playwright: '1.62.1' }
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const round = track(r.round)
    expect(round.runId.startsWith(ROOT_PREFIX)).toBe(true)
    expect(round.root.path.startsWith(parent)).toBe(true)
    // 根与槽目录私有 0700
    expect(lstatSync(round.root.path).mode & 0o077).toBe(0)
    for (const slot of [round.tmp.path, round.xdg.path]) {
      expect(lstatSync(slot).isDirectory()).toBe(true)
      expect(lstatSync(slot).mode & 0o077).toBe(0)
    }
    // 创建时 fd 锚定物理身份（dev/ino）
    const fdSt = fstatSync(round.fd)
    expect(fdSt.dev).toBe(round.root.dev)
    expect(fdSt.ino).toBe(round.root.ino)
    expect(round.root.real).toBe(round.root.path)
    // 初始回执已在任何 spawn 之前落盘：三 required 槽 spawned:false
    const receipt = readJsonStrict(round.receiptPath)
    expect(receipt.ok).toBe(true)
    if (!receipt.ok) return
    const rec = receipt.data as Record<string, unknown>
    expect(rec['schema']).toBe(ROUND_SCHEMA)
    expect(rec['runId']).toBe(round.runId)
    expect(String(rec['nonce'])).toMatch(/^[0-9a-f]{32}$/)
    expect(rec['topology']).toBe('host>cli>worker>leaf')
    expect(rec['home']).toBe(process.env.HOME)
    expect(rec['toolchain']).toEqual({ node: 'v24.20.0', playwright: '1.62.1' })
    const slots = rec['slots'] as Record<string, Record<string, unknown>>
    for (const role of ['cli', 'worker', 'leaf']) {
      expect(slots[role]?.['required']).toBe(true)
      expect(slots[role]?.['spawned']).toBe(false)
      expect(slots[role]?.['exit']).toBe(null)
    }
    const budget = rec['budget'] as Record<string, unknown>
    expect(budget['calibrated']).toBe(false)
    // 工件路径全部预决（子进程不自创路径）且都在轮根内
    for (const p of Object.values(round.artifacts)) {
      expect(p.startsWith(round.root.path + '/')).toBe(true)
    }
  })

  it('已有无标记目录不认领：预置外来目录后新建轮根互不相干', () => {
    const parent = freshParent()
    const foreign = join(parent, ROOT_PREFIX + 'foreign-x')
    mkdirSync(foreign, { mode: 0o700 })
    writeFileSync(join(foreign, 'keep.txt'), 'foreign')
    const r = createRoundRoot({ parent, deps: { statfs: fakeStatfs(EXT4, 8_000_000_000) } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const round = track(r.round)
    expect(round.root.path).not.toBe(foreign)
    expect(existsSync(join(foreign, 'keep.txt'))).toBe(true)
  })

  it('两次创建得两个独立轮根（一次性身份，runId 互异）', () => {
    const parent = freshParent()
    const a = createRoundRoot({ parent, deps: { statfs: fakeStatfs(EXT4, 8_000_000_000) } })
    const b = createRoundRoot({ parent, deps: { statfs: fakeStatfs(EXT4, 8_000_000_000) } })
    expect(a.ok && b.ok).toBe(true)
    if (a.ok && b.ok) {
      track(a.round)
      track(b.round)
      expect(a.round.root.path).not.toBe(b.round.root.path)
      expect(a.round.runId).not.toBe(b.round.runId)
      expect(a.round.nonce).not.toBe(b.round.nonce)
    }
  })

  it('回执写盘失败 → 自清刚建轮根（自清也失败 → 如实上报保留路径）', () => {
    const parent = freshParent()
    const bad = createRoundRoot({
      parent,
      deps: { statfs: fakeStatfs(EXT4, 8_000_000_000), writeReceiptFile: () => ({ ok: false, reason: '注入写盘失败' }) }
    })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.phase).toBe('receipt')
    // 自清成功路径下不留根（dep 注入的失败在回执写——自清走真实 rmSync）
    const leftovers = readdirSync(parent).filter((n) => n.startsWith(ROOT_PREFIX))
    expect(leftovers).toEqual([])
    // 自清自身失败：如实上报保留路径，不假装清掉
    const stuckParent = freshParent()
    const stuck = createRoundRoot({
      parent: stuckParent,
      deps: {
        statfs: fakeStatfs(EXT4, 8_000_000_000),
        writeReceiptFile: () => ({ ok: false, reason: '注入写盘失败' }),
        removeTree: () => {
          throw new Error('注入删除失败')
        }
      }
    })
    expect(stuck.ok).toBe(false)
    if (!stuck.ok) {
      expect(stuck.retainedPath).toBeTruthy()
      expect(existsSync(stuck.retainedPath ?? '')).toBe(true)
      expect(stuck.reason).toContain('保留')
    }
  })

  it('[返工红探针] fd 打开失败=身份不明：不自清，如实上报保留路径（禁止 rm）', () => {
    const parent = freshParent()
    const r = createRoundRoot({
      parent,
      deps: {
        statfs: fakeStatfs(EXT4, 8_000_000_000),
        openRoot: () => {
          throw new Error('注入打开失败')
        }
      }
    })
    if (r.ok) {
      // 红阶段：当前实现忽略 openRoot 缝并成功创建——照常登记清理
      track(r.round)
    }
    expect(r.ok, '身份未锚定不得进入任何 rm 自清').toBe(false)
    if (!r.ok) {
      expect(r.retainedPath, '保留路径如实上报').toBeTruthy()
      expect(existsSync(r.retainedPath ?? ''), '仅创建不 rm').toBe(true)
      expect(r.reason).toContain('保留')
    }
  })
})

describe.skipIf(process.platform === 'win32')('回执读写（writeJsonExclusive/readJsonStrict/updateReceiptCliExit）', () => {
  it('排他写：已存在拒绝；读缺失/坏 JSON 如实报因', () => {
    const dir = freshParent()
    const p = join(dir, 'a.json')
    expect(writeJsonExclusive(p, { v: 1 }).ok).toBe(true)
    expect(lstatSync(p).mode & 0o777).toBe(0o600)
    const again = writeJsonExclusive(p, { v: 2 })
    expect(again.ok).toBe(false)
    const good = readJsonStrict(p)
    expect(good.ok && (good.data as Record<string, unknown>)['v']).toBe(1)
    expect(readJsonStrict(join(dir, 'missing.json')).ok).toBe(false)
    const badPath = join(dir, 'bad.json')
    writeFileSync(badPath, '{not-json')
    expect(readJsonStrict(badPath).ok).toBe(false)
  })

  it('CLI 槽终态回写：spawned:true＋真实 exit 落盘，其余槽不受扰', () => {
    const parent = freshParent()
    const r = createRoundRoot({ parent, deps: { statfs: fakeStatfs(EXT4, 8_000_000_000) } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const round = track(r.round)
    const upd = updateReceiptCliExit(round, { pid: 4242, code: 0, signal: null, argv: ['pw', 'test'] })
    expect(upd.ok).toBe(true)
    const receipt = readJsonStrict(round.receiptPath)
    expect(receipt.ok).toBe(true)
    if (!receipt.ok) return
    const slots = (receipt.data as Record<string, unknown>)['slots'] as Record<string, Record<string, unknown>>
    expect(slots['cli']).toEqual({ role: 'cli', required: true, spawned: true, pid: 4242, argv: ['pw', 'test'], exit: { code: 0, signal: null } })
    expect(slots['worker']!['spawned']).toBe(false)
    expect(slots['leaf']!['spawned']).toBe(false)
  })

  it('CLI 槽异常终态同样如实回写（code/signal 原样，不美化）', () => {
    const parent = freshParent()
    const r = createRoundRoot({ parent, deps: { statfs: fakeStatfs(EXT4, 8_000_000_000) } })
    if (!r.ok) return
    const round = track(r.round)
    expect(updateReceiptCliExit(round, { pid: 7, code: null, signal: 'SIGKILL', argv: [] }).ok).toBe(true)
    const receipt = readJsonStrict(round.receiptPath)
    if (!receipt.ok) return
    const slots = (receipt.data as Record<string, unknown>)['slots'] as Record<string, Record<string, unknown>>
    expect(slots['cli']!['exit']).toEqual({ code: null, signal: 'SIGKILL' })
  })
})

describe('身份读取（posix /proc 与文件对象）', () => {
  it.skipIf(process.platform === 'win32')('readProcessIdentity：pid＋starttime＋bootId（PID 复用锚）', async () => {
    const { readProcessIdentity } = await import('../utils/test-run-root.mjs')
    const id = readProcessIdentity()
    expect(id).not.toBeNull()
    if (!id) return
    expect(id.pid).toBe(process.pid)
    expect(id.starttime).toBeGreaterThan(0)
    expect(id.bootId).toMatch(/^[0-9a-f-]{36}$/)
  })

  it.skipIf(process.platform === 'win32')('fileIdentity：真实目录给 dev/ino/real；符号链接拒绝（不穿越）', async () => {
    const { fileIdentity } = await import('../utils/test-run-root.mjs')
    const dir = freshParent()
    const id = fileIdentity(dir)
    expect(id).not.toBeNull()
    if (!id) return
    expect(id.real).toBe(dir)
    const link = join(dir, 'ln')
    symlinkSync(dir, link)
    expect(fileIdentity(link)).toBeNull()
    expect(fileIdentity(join(dir, 'missing'))).toBeNull()
  })
})

describe.skipIf(process.platform === 'win32')('回执工件命名（非 synapse 前缀——不进旧 sweep 命名空间）', () => {
  it('轮根名与工件相对路径一律不以 synapse- 开头', () => {
    const parent = freshParent()
    const r = createRoundRoot({ parent, deps: { statfs: fakeStatfs(EXT4, 8_000_000_000) } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const round = track(r.round)
    expect(round.runId.startsWith('synapse-')).toBe(false)
    for (const p of Object.values(round.artifacts)) {
      const rel = p.slice(round.root.path.length + 1)
      for (const seg of rel.split('/')) expect(seg.startsWith('synapse-')).toBe(false)
    }
    expect(existsSync(round.receiptPath)).toBe(true)
    expect(round.receiptPath.endsWith(RECEIPT_FILE)).toBe(true)
  })
})
