import { expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SETTINGS_FILE_NAME } from '../../../src/shared/constants'
import type { AppSettings } from '../../../src/shared/ipc/schemas'

/** 只读本轮实际文件，不走缺失或损坏时会补默认值的 settings.get。 */
export async function expectSetting<T>(dir: string, select: (settings: AppSettings) => T, expected: T): Promise<void> {
  await expect.poll(async () => {
    const raw = await readFile(join(dir, SETTINGS_FILE_NAME), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    return raw === null ? null : select(JSON.parse(raw) as AppSettings)
  }, { timeout: 10_000 }).toEqual(expected)
}
