import { copyFileSync, linkSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { assertTwinBaseline, LEGACY_ROOT_DIR, seedLegacySamples, snapshotProtected } from '../../e2e/helpers/lineage-disk-guard'

vi.mock('../../e2e/e2e-env', () => ({}))

it.each(['缺少对照', '同内容替换', '额外硬链接', '两处内容同时改变'] as const)(
  'F-WINWATCH-01 订阅前核实两处硬链接，原始清单不能接受%s', async fault => {
    const profile = mkdtempSync(join(tmpdir(), 'twin-check-'))
    try {
      const { slotRel, twinRel } = await seedLegacySamples(profile)
      const slot = join(profile, LEGACY_ROOT_DIR, slotRel)
      const twin = join(profile, twinRel)
      const baseline = snapshotProtected(profile)
      assertTwinBaseline(profile, baseline)
      if (fault === '缺少对照') unlinkSync(twin)
      if (fault === '同内容替换' || fault === '额外硬链接') linkSync(slot, join(profile, 'other'))
      if (fault === '同内容替换') {
        // 槽的链接数仍为 2，两个名字对应的内容相同，只有实体不再一致。
        unlinkSync(twin)
        copyFileSync(slot, twin)
      }
      if (fault === '两处内容同时改变') writeFileSync(slot, 'changed')
      expect(() => assertTwinBaseline(profile, baseline)).toThrow(/硬链接/)
    } finally {
      rmSync(profile, { recursive: true, force: true })
    }
  }
)
