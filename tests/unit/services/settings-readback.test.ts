/**
 * [SA6b 补测] settings 读回与补写时机锁。
 *
 * SA6b 同源解析下两侧写盘时机不同：readThemeSync 为启动只读——失败回退
 * light 且不写盘；get 失败回退默认时尽力补写完整默认档，合法档（含旧主题
 * dark/system 读侧迁移）不回写。本件经真实临时目录锁定这些磁盘时机。
 */
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { AppSettings } from '../../../src/shared/ipc/schemas'
import { AI_BUDGET_DEFAULTS } from '../../../src/shared/models/ai-domain'
import { DEFAULT_CONTACT_EMAIL, SETTINGS_FILE_NAME } from '../../../src/shared/constants'
import { createSettingsService, readThemeSync } from '../../../src/main/services/settings.service'

/** 完整默认档期望（单源=shared 常量+schema 默认填充，不复制默认值字面） */
const FULL_DEFAULTS = {
  contactEmail: DEFAULT_CONTACT_EMAIL,
  theme: 'light',
  uiScale: 'small',
  aiBudgets: AI_BUDGET_DEFAULTS
} satisfies AppSettings

/** 合法旧档期望（get 应返回的迁移结果；agent 档自定义值可区分整档默认回退） */
const LEGACY_EXPECTED = {
  contactEmail: 'keep@example.com',
  theme: 'light',
  uiScale: 'medium',
  aiBudgets: { ...AI_BUDGET_DEFAULTS, agent: { perShot: 700, perRound: 1900 } }
} satisfies AppSettings

const dirs: string[] = []
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

/** 每例独立临时目录 + 挂同一目录的服务（ping 替身恒失败不触网；afterAll 只清本件清单） */
async function fresh() {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-settings-readback-'))
  dirs.push(dir)
  return {
    dir,
    path: join(dir, SETTINGS_FILE_NAME),
    service: createSettingsService({ userDataDir: dir, ping: async () => ({ ok: false, latencyMs: -1 }) })
  }
}

describe('services/settings —— SA6b 读回与补写时机', () => {
  it.each([
    { label: '缺文件', content: null },
    { label: '坏 JSON', content: '{broken' }
  ])('$label：同步读回默认 light 且磁盘不写入；get 失败回退后补写完整默认档', async ({ label, content }) => {
    const { dir, path, service } = await fresh()
    if (content !== null) await writeFile(path, content, 'utf-8')

    expect(readThemeSync(dir), `${label}：同步读回退默认 light`).toBe('light')
    if (content === null) {
      expect(existsSync(path), '启动同步读不写盘——缺文件读后仍缺席').toBe(false)
    } else {
      expect(await readFile(path, 'utf-8'), '启动同步读不写盘——坏档原字节不改').toBe(content)
    }

    await expect(service.get({})).resolves.toEqual(FULL_DEFAULTS)
    expect(existsSync(path), 'get 失败回退默认后应补写默认档（磁盘出现 settings.json）').toBe(true)
    expect(JSON.parse(await readFile(path, 'utf-8')), '补写内容为完整默认档（逐字段）').toEqual(FULL_DEFAULTS)
  })

  it('合法旧主题档 dark/system：两侧读回迁移 light、既有字段零丢失且原字节不改', async () => {
    for (const legacy of ['dark', 'system'] as const) {
      const { dir, path, service } = await fresh()
      const originalRaw = JSON.stringify({ ...LEGACY_EXPECTED, theme: legacy })
      await writeFile(path, originalRaw, 'utf-8')

      expect(readThemeSync(dir), `存量 theme:'${legacy}' 同步读迁移为 light`).toBe('light')
      expect(await readFile(path, 'utf-8'), '启动同步读不写盘——合法档原字节不改').toBe(originalRaw)

      await expect(service.get({})).resolves.toEqual(LEGACY_EXPECTED)
      expect(await readFile(path, 'utf-8'), '合法档 get 不回写——原字节不动').toBe(originalRaw)
    }
  })
})
