/**
 * [2026-11-30 EDQUOT 事故] e2e userData 过期清扫单测（sweepStaleUserData——
 * /tmp synapse-* 一次性测试目录的陈旧回收：53 个 e2e spec mkdtemp 后零回收，
 * 累计泄漏撞满 tmpfs 配额→Chromium 字体服务 EDQUOT FATAL→渲染进程全灭
 * （202/209 全灭实录，史料=flake 台账 2026-11-30 条＋仓外 20261130-undohist/w4-e2e/）。
 * 夹具=mkdtemp 临时根目录＋utimes 注入异 mtime（pruneRunDirs 单测同型——
 * tests/unit/e2e-output-prune.test.ts）；期望值逐字面内联；always-active 裸 describe（K3）。
 */
import { chmod, mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { sweepStaleUserData, SWEEP_PREFIX, SWEEP_STALE_MS } from '../utils/e2e-userdata-sweep'

/** 决定性基准时刻（mtime 与 now 均锚定它——不依赖真实时钟） */
const NOW = Date.parse('2026-11-30T12:00:00.000Z')
const HOUR = 3_600_000

const temps: string[] = []

async function makeDir(name: string, root: string, mtimeMs: number): Promise<void> {
  const p = join(root, name)
  await mkdir(p)
  await utimes(p, new Date(mtimeMs), new Date(mtimeMs))
}

afterEach(async () => {
  for (const d of temps.splice(0)) await rm(d, { recursive: true, force: true })
})

describe('e2e userData 过期清扫（sweepStaleUserData——synapse-* 陈旧目录回收，新鲜不动）', () => {
  it('过期 synapse-* 目录递归删除、新鲜保留（25h 旧删、1h 新留——stale=24h）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'evctx-sweep-'))
    temps.push(root)
    // 递归删除实证面：先写子文件再注 mtime（写子文件会把父目录 mtime 顶新——
    // 顺序颠倒即夹具自败）
    const oldDir = join(root, 'synapse-old-x')
    await mkdir(oldDir)
    await writeFile(join(oldDir, 'child.txt'), 'x')
    await utimes(oldDir, new Date(NOW - 25 * HOUR), new Date(NOW - 25 * HOUR))
    await makeDir('synapse-fresh-x', root, NOW - 1 * HOUR)
    await sweepStaleUserData(root, 24 * HOUR, NOW)
    const left = (await readdir(root)).sort()
    expect(left).toEqual(['synapse-fresh-x'])
  })

  it('非 synapse- 前缀条目与同名文件不动（other-app-x/synapsefoo/synapse-file-x 文件保留，正对照 synapse-real-x 删）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'evctx-sweep-'))
    temps.push(root)
    const stale = NOW - 48 * HOUR
    await makeDir('other-app-x', root, stale)
    await makeDir('synapsefoo', root, stale)
    await makeDir('synapse-real-x', root, stale)
    const p = join(root, 'synapse-file-x')
    await writeFile(p, 'x')
    await utimes(p, new Date(stale), new Date(stale))
    await sweepStaleUserData(root, 24 * HOUR, NOW)
    const left = (await readdir(root)).sort()
    expect(left).toEqual(['other-app-x', 'synapse-file-x', 'synapsefoo'])
  })

  it('根目录不存在 → 零抛零删（返回空双列）', async () => {
    const ghost = join(tmpdir(), 'evctx-sweep-nonexistent-dir')
    await expect(sweepStaleUserData(ghost, 24 * HOUR, NOW)).resolves.toEqual({ swept: [], failed: [] })
  })

  // [win32 早退——chmod 在 Windows 上不生效，删除断言无法构造；recovery-files.test.ts:84 同型]
  it('单条目删除失败不阻塞其余清扫（EACCES 条目入 failed、其余照删）', async () => {
    if (process.platform === 'win32') return
    const root = await mkdtemp(join(tmpdir(), 'evctx-sweep-'))
    temps.push(root)
    const stale = NOW - 48 * HOUR
    const stuck = join(root, 'synapse-stuck-x')
    await mkdir(join(stuck, 'sub'), { recursive: true })
    // 卡删面=victim 本身 0o500：unlink 子条目要求 victim 目录写权限（rmdir 的
    // 权限要求落在含它的父目录——0o500 设在 sub 上卡不住删除，首版夹具已证）
    await chmod(stuck, 0o500)
    await utimes(stuck, new Date(stale), new Date(stale))
    await makeDir('synapse-ok-x', root, stale)
    try {
      const r = await sweepStaleUserData(root, 24 * HOUR, NOW)
      expect(r.swept).toEqual(['synapse-ok-x'])
      expect(r.failed).toEqual(['synapse-stuck-x'])
      expect((await readdir(root)).sort()).toEqual(['synapse-stuck-x'])
    } finally {
      await chmod(stuck, 0o700)
    }
  })

  // [常数钉——设计决策锚：stale=24h 依据=单轮 e2e 寿命（本地 ~30 分钟/CI 含重试最长约 1h）
  //  远小于 24h，同机并行轮次的活动目录 mtime 恒新于阈值，互不误扫；翻断言值即红=常量悬空缺口闭合]
  it('[常数钉] SWEEP_STALE_MS===86_400_000（24h）且 SWEEP_PREFIX===\'synapse-\'', () => {
    expect(SWEEP_STALE_MS).toBe(86_400_000)
    expect(SWEEP_PREFIX).toBe('synapse-')
  })
})
