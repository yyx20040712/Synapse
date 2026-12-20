import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createControlledDialogOutlet, DIALOG_CONSUMED_FILE, DIALOG_SCRIPT_FILE, type DialogOutlet
} from '../../../src/main/native-dialog-policy'
import { recordAttempt } from '../../utils/controlled-attempt'
import { prepareOpenDialog, restoreAutoQuitForCleanup, scheduleQuitScript } from '../../utils/controlled-dialog'
import { test } from '../../utils/controlled-case'

// 只取 Playwright 注册的自动夹具；真实读写受控文件，真实执行封账判据。
vi.mock('playwright/test', () => ({ test: { extend: (fixtures: unknown) => fixtures } }))
type Audit = { sealed: boolean; violations: Array<{ what: string }> }
type Fixture = (args: object, use: () => Promise<void>, info: object) => Promise<void>
const [audit] = (test as unknown as { caseAudit: [Fixture] }).caseAudit
const attemptId = 'december'
let dir: string
let outlet: DialogOutlet
let attachment: Audit | undefined
const app = { evaluate: (fn: (arg: unknown, value: string) => void, value: string) => fn({}, value) } as never

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'g0-dialog-'))
  attachment = undefined
  vi.stubEnv('SYNAPSE_T3_ATTEMPT_ID', attemptId)
  vi.stubEnv('SYNAPSE_E2E_QUIT_AUTOCONFIRM', '0')
  outlet = createControlledDialogOutlet({ attemptDir: dir, native: {} as DialogOutlet })
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true })
})

async function runCase(body: () => Promise<void>): Promise<void> {
  await audit({}, async () => {
    recordAttempt({ channel: 't2', runId: 'one', attemptId, attemptDir: dir, userDataDir: dir, exit: { code: 0, signal: null } })
    await body()
  }, {
    testId: 'open', retry: 0, status: 'passed',
    attach: (name: string, data: { body: Buffer }) => {
      if (name === 't3-case-audit') attachment = JSON.parse(data.body.toString()) as Audit
    }
  })
}

describe.skipIf(process.platform !== 'linux')('按实际动作安排受控应答', () => {
  it('在拒绝阶段停止：没有未来导入的应答', async () => {
    await prepareOpenDialog(app, dir, 'volume')
    expect(existsSync(join(dir, DIALOG_SCRIPT_FILE))).toBe(false)
  })

  it('只执行第一次导入：没有下次重放的余量，正常封账', async () => {
    await runCase(async () => {
      const beforeOpen = await prepareOpenDialog(app, dir, 'volume')
      await beforeOpen()
      expect((await outlet.showOpenDialog({})).filePaths).toEqual(['volume'])
    })
    expect(attachment?.sealed).toBe(true)
  })

  it('两次动作各自安排，重复多排仍由夹具报 script-remaining-unused', async () => {
    await expect(runCase(async () => {
      const beforeOpen = await prepareOpenDialog(app, dir, 'volume')
      await beforeOpen()
      await outlet.showOpenDialog({})
      await beforeOpen()
      await outlet.showOpenDialog({})
      await beforeOpen()
    })).rejects.toThrow('script-remaining-unused')
    expect(attachment?.sealed).toBe(false)
    expect(attachment?.violations.map(v => v.what)).toEqual(['script-remaining-unused'])
  })

  it('消费记录写入失败，即使业务捕获异常，审计也不能通过', async () => {
    mkdirSync(join(dir, DIALOG_CONSUMED_FILE))
    await expect(runCase(async () => {
      const beforeOpen = await prepareOpenDialog(app, dir, 'volume')
      await beforeOpen()
      await outlet.showOpenDialog({}).catch(() => undefined)
    })).rejects.toThrow('write-evidence-failed')
    expect(attachment?.sealed).toBe(false)
    expect(attachment?.violations.map(v => v.what)).toEqual(['write-evidence-failed'])
  })

  it('只取消一次，失败清理不预排确认；实际再问才走原自动档', async () => {
    await runCase(async () => {
      scheduleQuitScript(dir, [1])
      expect((await outlet.showMessageBox({} as never, { message: 'quit' })).response).toBe(1)
      await restoreAutoQuitForCleanup(app, attemptId)
      expect(readFileSync(join(dir, DIALOG_SCRIPT_FILE), 'utf8').trim()).toBe('')
      expect((await outlet.showMessageBox({} as never, { message: 'quit' })).response).toBe(0)
    })
    const consumed = readFileSync(join(dir, DIALOG_CONSUMED_FILE), 'utf8').trim().split('\n').map(row => JSON.parse(row) as { response: number; note?: string })
    expect(consumed.map(row => row.response)).toEqual([1, 0])
    expect(consumed[1]?.note).toBe('auto-confirm')
    expect(attachment?.sealed).toBe(true)
  })
})
