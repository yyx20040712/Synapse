/**
 * [F-TESTSYS-01 T3] 受控对话框策略单测（native-dialog-policy.ts——依赖注入只记
 * 真实注册/调用/退出/原生次数；落盘读回为真实文件断言，不以注入对象自证）。
 *
 * 覆盖（计划 §4 对话框机·返工 r1 后口径——受控 Linux main 零原生下探）：
 * - open/save/非 quit message：消费当前 attempt 的有界 FIFO（dialog-script.jsonl
 *   固定结构行 kind/response/count），**零原生委托**（fake native 0 次调用——
 *   nativeDelegated 恒 0）；未安排/错 kind/重复消费/非法脚本→violation 独立
 *   持久且业务调用不得到伪造结果（open/save/message 抛 violation 错——不默认
 *   取消、不默认成功）。
 * - quit 两档：auto 档=显式安排的默认 quit 确认（consumed 记 auto-confirm）；
 *   '0' 覆盖=严格消费 cancel/confirm FIFO（顺序、剩余回写、consumed 逐笔）。
 * - violation：未安排 quit/重复消费/错 kind/非法 JSON/超界行数→violation.json
 *   独立持久；不弹原生框（fake native 0 次调用——不下探、不默认成功）。
 * - showErrorBox：受控 main 禁原生框——计数＋violation，native errorBox 0 次。
 * - 覆盖两种业务吞错对照：violation 后调用者 catch 也不影响事实落盘（审计读）。
 */
import { mkdtempSync, readFileSync, writeFileSync, chmodSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createControlledDialogOutlet,
  DIALOG_SCRIPT_FILE,
  DIALOG_CONSUMED_FILE,
  NATIVE_CALLS_FILE,
  VIOLATION_FILE,
  type DialogOutlet
} from '../../../src/main/native-dialog-policy'

interface NativeLog { open: number; save: number; message: number; errorBox: number }

function fakeNative(log: NativeLog): DialogOutlet {
  const okOpen = { canceled: false, filePaths: ['/native/open'] } as never
  const okSave = { canceled: false, filePath: '/native/save' } as never
  const okMsg = { response: 1, checkboxChecked: false } as never
  return {
    showOpenDialog: (() => { log.open += 1; return Promise.resolve(okOpen) }) as DialogOutlet['showOpenDialog'],
    showSaveDialog: (() => { log.save += 1; return Promise.resolve(okSave) }) as DialogOutlet['showSaveDialog'],
    showMessageBox: (() => { log.message += 1; return Promise.resolve(okMsg) }) as DialogOutlet['showMessageBox'],
    showErrorBox: () => { log.errorBox += 1 }
  }
}

function fixture(): { dir: string; log: NativeLog } {
  return { dir: mkdtempSync(join(tmpdir(), 't3-dialog-policy-')), log: { open: 0, save: 0, message: 0, errorBox: 0 } }
}

const win = { id: 1 } as never

function build(dir: string, log: NativeLog, auto: () => boolean): DialogOutlet {
  return createControlledDialogOutlet({ attemptDir: dir, native: fakeNative(log), autoConfirmQuit: auto, now: () => new Date(0) })
}

describe('受控对话框策略（对话框机·零原生下探）', () => {
  it.skipIf(process.platform !== 'linux')('open/save/非 quit message 消费有界 FIFO：零原生委托、计数落盘（nativeDelegated 恒 0）·POSIX 0600', async () => {
    const { dir, log } = fixture()
    const outlet = build(dir, log, () => false)
    writeScript(dir, [
      { kind: 'open', response: { canceled: false, filePaths: ['/scheduled/a.pdf'] }, count: 2 },
      { kind: 'save', response: { canceled: false, filePath: '/scheduled/out.bib' } },
      { kind: 'message', response: 7 }
    ])
    const open1 = await outlet.showOpenDialog({ properties: ['openFile'] })
    const open2 = await outlet.showOpenDialog(win, { properties: ['openDirectory'] })
    const save = await outlet.showSaveDialog({ title: '导出到' })
    const msg = await outlet.showMessageBox({ type: 'info', message: '非 quit' })
    expect(open1).toEqual({ canceled: false, filePaths: ['/scheduled/a.pdf'] })
    expect(open2).toEqual({ canceled: false, filePaths: ['/scheduled/a.pdf'] })
    expect(save).toEqual({ canceled: false, filePath: '/scheduled/out.bib' })
    expect(msg).toEqual({ response: 7, checkboxChecked: false })
    // 零原生下探：受控 open/save/message 绝不触原生出口（计数=到达边界次数）
    expect(log.open).toBe(0)
    expect(log.save).toBe(0)
    expect(log.message).toBe(0)
    const doc = JSON.parse(readFileSync(join(dir, NATIVE_CALLS_FILE), 'utf-8')) as { open: number; save: number; message: number; errorBox: number; nativeDelegated: number }
    expect(doc.open).toBe(2)
    expect(doc.save).toBe(1)
    expect(doc.message).toBe(1)
    expect(doc.nativeDelegated).toBe(0)
    // FIFO 消费净尽（余量回写=空）+consumed 逐笔
    expect(readScript(dir)).toEqual([])
    const consumed = readFileSync(join(dir, DIALOG_CONSUMED_FILE), 'utf-8').trim().split('\n').map((l) => JSON.parse(l) as { kind: string })
    expect(consumed.map((c) => c.kind)).toEqual(['open', 'open', 'save', 'message'])
    expect(existsSync(join(dir, VIOLATION_FILE))).toBe(false)
  })

  it('未安排 open/save/message=violation 独立持久：抛 violation 错（不默认取消/不默认成功）、原生 0 次', async () => {
    const { dir, log } = fixture()
    const outlet = build(dir, log, () => false)
    await expect(outlet.showOpenDialog({ properties: ['openFile'] })).rejects.toThrow(/T3_DIALOG_VIOLATION/)
    expect(log.open).toBe(0)
    // 可移植面：单次违规已独立持久（Windows 0666 旧证拒读→不合并——累计断言归 Linux 例）
    const violations = JSON.parse(readFileSync(join(dir, VIOLATION_FILE), 'utf-8')) as { violations: Array<{ what: string }> }
    expect(violations.violations.length).toBeGreaterThanOrEqual(1)
    expect(violations.violations[0]?.what).toBe('unscheduled-call')
  })

  it.skipIf(process.platform !== 'linux')('未安排×4 累计=violation merge（0600 重读合并面·POSIX）', async () => {
    const { dir, log } = fixture()
    const outlet = build(dir, log, () => false)
    await expect(outlet.showOpenDialog({ properties: ['openFile'] })).rejects.toThrow(/T3_DIALOG_VIOLATION/)
    await expect(outlet.showSaveDialog({ title: 'x' })).rejects.toThrow(/T3_DIALOG_VIOLATION/)
    await expect(outlet.showMessageBox({ type: 'info', message: 'x' })).rejects.toThrow(/T3_DIALOG_VIOLATION/)
    expect(log.open).toBe(0)
    expect(log.save).toBe(0)
    expect(log.message).toBe(0)
    const violations = JSON.parse(readFileSync(join(dir, VIOLATION_FILE), 'utf-8')) as { violations: Array<{ what: string }> }
    expect(violations.violations.map((v) => v.what)).toEqual(['unscheduled-call', 'unscheduled-call', 'unscheduled-call'])
    // 业务吞错对照：调用者 catch 后事实仍已在案（审计读面）
    try { await outlet.showOpenDialog({ properties: ['openFile'] }) } catch { /* 吞掉 */ }
    expect((JSON.parse(readFileSync(join(dir, VIOLATION_FILE), 'utf-8')) as { violations: unknown[] }).violations.length).toBe(4)
  })

  it.skipIf(process.platform !== 'linux')("quit '0' 覆盖：严格消费 cancel→confirm FIFO（顺序+剩余回写+consumed 逐笔）·POSIX 0600", async () => {
    const { dir, log } = fixture()
    const outlet = build(dir, log, () => false)
    writeScript(dir, [{ kind: 'quit', response: 1 }, { kind: 'quit', response: 0 }])
    const cancel = await outlet.showMessageBox(win, { type: 'warning', message: '脏态退出' })
    expect(cancel.response).toBe(1)
    const confirm = await outlet.showMessageBox(win, { type: 'warning', message: '脏态退出' })
    expect(confirm.response).toBe(0)
    expect(log.message).toBe(0)
    expect(readScript(dir)).toEqual([])
    const consumed = readFileSync(join(dir, DIALOG_CONSUMED_FILE), 'utf-8').trim().split('\n').map((l) => JSON.parse(l) as { response: number })
    expect(consumed.map((c) => c.response)).toEqual([1, 0])
    expect(existsSync(join(dir, VIOLATION_FILE))).toBe(false)
  })

  it('auto 档视为显式安排的默认 quit 确认（consumed 记 auto-confirm、不读 FIFO）', async () => {
    const { dir, log } = fixture()
    const outlet = build(dir, log, () => true)
    const r = await outlet.showMessageBox(win, { type: 'warning', message: 'x' })
    expect(r.response).toBe(0)
    expect(log.message).toBe(0)
    expect(existsSync(join(dir, DIALOG_SCRIPT_FILE))).toBe(false)
    const consumed = readFileSync(join(dir, DIALOG_CONSUMED_FILE), 'utf-8').trim().split('\n').map((l) => JSON.parse(l) as { note?: string })
    expect(consumed[0]?.note).toBe('auto-confirm')
  })

  it('未安排 quit=violation（不下探、不默认成功；返回取消响应仅安全止步）', async () => {
    const { dir, log } = fixture()
    const outlet = build(dir, log, () => false)
    const r = await outlet.showMessageBox(win, { type: 'warning', message: 'x' })
    expect(r.response).not.toBe(0)
    expect(log.message).toBe(0)
    const violations = JSON.parse(readFileSync(join(dir, VIOLATION_FILE), 'utf-8')) as { violations: Array<{ what: string }> }
    expect(violations.violations[0]?.what).toBe('unscheduled-quit')
  })

  it.skipIf(process.platform !== 'linux')('重复消费/错 kind/非法 JSON/超界=violation 独立持久（业务 catch 不影响落盘）·POSIX 0600', async () => {
    const { dir, log } = fixture()
    const outlet = build(dir, log, () => false)
    writeScript(dir, [{ kind: 'quit', response: 0 }])
    expect((await outlet.showMessageBox(win, { message: 'a' })).response).toBe(0)
    try {
      // 业务吞错对照：第二次消费（FIFO 已空）→ violation；调用者 catch 照常跑
      await outlet.showMessageBox(win, { message: 'b' })
    } catch { /* 部分实现可能抛——violation 必须已在案 */ }
    expect((JSON.parse(readFileSync(join(dir, VIOLATION_FILE), 'utf-8')) as { violations: unknown[] }).violations.length).toBeGreaterThanOrEqual(1)
    const log2 = fixture()
    const outlet2 = build(log2.dir, log2.log, () => false)
    // 错 kind：安排的是合法 open 行而到达 quit——kind-mismatch（行不消费、留给真实 open）
    writeScript(log2.dir, [{ kind: 'open', response: { canceled: false, filePaths: ['/x'] } }])
    await outlet2.showMessageBox(win, { message: 'c' })
    const what2 = (JSON.parse(readFileSync(join(log2.dir, VIOLATION_FILE), 'utf-8')) as { violations: Array<{ what: string }> }).violations[0]?.what
    expect(what2).toBe('kind-mismatch')
    expect(readScript(log2.dir)).toEqual([{ kind: 'open', response: { canceled: false, filePaths: ['/x'] } }])
    const log3 = fixture()
    const outlet3 = build(log3.dir, log3.log, () => false)
    writeRaw(log3.dir, 'not-json')
    await outlet3.showMessageBox(win, { message: 'd' })
    expect((JSON.parse(readFileSync(join(log3.dir, VIOLATION_FILE), 'utf-8')) as { violations: unknown[] }).violations.length).toBe(1)
    const log4 = fixture()
    const outlet4 = build(log4.dir, log4.log, () => false)
    writeScript(log4.dir, Array.from({ length: 17 }, () => ({ kind: 'quit', response: 0 })))
    await outlet4.showMessageBox(win, { message: 'e' })
    expect((JSON.parse(readFileSync(join(log4.dir, VIOLATION_FILE), 'utf-8')) as { violations: unknown[] }).violations.length).toBe(1)
    expect(log4.log.message).toBe(0)
  })

  it('showErrorBox 禁原生框：计数+violation、native errorBox 0 次（mock 正对照能观测误用）', () => {
    const { dir, log } = fixture()
    const outlet = build(dir, log, () => false)
    expect(() => outlet.showErrorBox('T', 'M')).not.toThrow()
    expect(log.errorBox).toBe(0)
    const doc = JSON.parse(readFileSync(join(dir, NATIVE_CALLS_FILE), 'utf-8')) as { errorBox: number }
    expect(doc.errorBox).toBe(1)
    const violations = JSON.parse(readFileSync(join(dir, VIOLATION_FILE), 'utf-8')) as { violations: Array<{ what: string }> }
    expect(violations.violations[0]?.what).toBe('native-errorbox-probe')
    // mock 正对照：直接调 fake native 一次，计数器能力可观测（证明 0 不是常量假象）
    fakeNative(log).showErrorBox('mock', 'probe')
    expect(log.errorBox).toBe(1)
  })

  it.skipIf(process.platform !== 'linux')('FIFO 形态非法（链接/权限）=illegal-script violation，不当作「暂时没看见」·POSIX 权限位', async () => {
    const { dir, log } = fixture()
    const outlet = build(dir, log, () => false)
    writeScript(dir, [{ kind: 'quit', response: 1 }])
    // 权限漂移：0600 → 0644（readPrivateFile 形态门）
    chmodSync(join(dir, DIALOG_SCRIPT_FILE), 0o644)
    const r = await outlet.showMessageBox(win, { message: 'x' })
    expect(r.response).not.toBe(0)
    expect((JSON.parse(readFileSync(join(dir, VIOLATION_FILE), 'utf-8')) as { violations: Array<{ what: string }> }).violations[0]?.what).toBe('illegal-script')
  })

  it.skipIf(process.platform !== 'linux')('R2① open 成功响应缺 filePaths=illegal-script（不消费不伪造）·POSIX 0600 门', async () => {
    const { dir, log } = fixture()
    const outlet = build(dir, log, () => false)
    writeScript(dir, [{ kind: 'open', response: { canceled: false } }])
    await expect(outlet.showOpenDialog({ properties: ['openFile'] })).rejects.toThrow(/T3_DIALOG_VIOLATION/)
    expect(log.open).toBe(0)
    expect((JSON.parse(readFileSync(join(dir, VIOLATION_FILE), 'utf-8')) as { violations: Array<{ what: string }> }).violations[0]?.what).toBe('illegal-script')
  })

  it.skipIf(process.platform !== 'linux')('R2① open 成功响应含非字符串成员=illegal-script·POSIX 0600 门', async () => {
    const { dir, log } = fixture()
    const outlet = build(dir, log, () => false)
    writeScript(dir, [{ kind: 'open', response: { canceled: false, filePaths: ['/ok.pdf', 42] } }])
    await expect(outlet.showOpenDialog({ properties: ['openFile'] })).rejects.toThrow(/T3_DIALOG_VIOLATION/)
    expect(log.open).toBe(0)
    expect((JSON.parse(readFileSync(join(dir, VIOLATION_FILE), 'utf-8')) as { violations: Array<{ what: string }> }).violations[0]?.what).toBe('illegal-script')
  })

  it.skipIf(process.platform !== 'linux')('R2① save 成功响应缺 filePath=illegal-script（不消费不伪造）·POSIX 0600 门', async () => {
    const { dir, log } = fixture()
    const outlet = build(dir, log, () => false)
    writeScript(dir, [{ kind: 'save', response: { canceled: false } }])
    await expect(outlet.showSaveDialog({ title: 'x' })).rejects.toThrow(/T3_DIALOG_VIOLATION/)
    expect(log.save).toBe(0)
    expect((JSON.parse(readFileSync(join(dir, VIOLATION_FILE), 'utf-8')) as { violations: Array<{ what: string }> }).violations[0]?.what).toBe('illegal-script')
  })

  it('R2② bootstrap 受控 confirmQuit 先走策略入口（auto 快捷仅无策略面）——源锚回归', async () => {
    const { readFileSync: rf } = await import('node:fs')
    const src = rf(join(__dirname, '../../../src/main/bootstrap.ts'), 'utf-8')
    const block = src.slice(src.indexOf('confirmQuit: (message) =>'))
    expect(block.length).toBeGreaterThan(0)
    // 受控分支（controlled === undefined 条件）必须先于 env 直捷 return true
    expect(block).toContain('controlled === undefined')
    const controlledIdx = block.indexOf('controlled === undefined')
    const autoIdx = block.indexOf("SYNAPSE_E2E_QUIT_AUTOCONFIRM === '1'")
    expect(autoIdx).toBeGreaterThanOrEqual(0)
    expect(controlledIdx).toBeLessThan(autoIdx)
    // 旧形态（无条件 env 直捷 return true 后才接 outlet）必须不存在
    expect(block).not.toMatch(/=== '1'\n        \? Promise\.resolve\(true\)\n        : dialogOutlet/)
  })

  it.skipIf(process.platform !== 'linux')('open 行 response 形态非法=illegal-script（kind 合法但 response 违规）·POSIX 0600', async () => {
    const { dir, log } = fixture()
    const outlet = build(dir, log, () => false)
    writeScript(dir, [{ kind: 'open', response: 'not-an-object' }])
    await expect(outlet.showOpenDialog({ properties: ['openFile'] })).rejects.toThrow(/T3_DIALOG_VIOLATION/)
    expect(log.open).toBe(0)
    expect((JSON.parse(readFileSync(join(dir, VIOLATION_FILE), 'utf-8')) as { violations: Array<{ what: string }> }).violations[0]?.what).toBe('illegal-script')
  })
})

interface ScriptRow { kind: string; response: unknown; count?: number }

function writeScript(dir: string, rows: Array<ScriptRow>): void {
  writeFileSync(join(dir, DIALOG_SCRIPT_FILE), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', { flag: 'wx', mode: 0o600 })
}

function writeRaw(dir: string, text: string): void {
  writeFileSync(join(dir, DIALOG_SCRIPT_FILE), text, { flag: 'wx', mode: 0o600 })
}

function readScript(dir: string): Array<ScriptRow> {
  const text = readFileSync(join(dir, DIALOG_SCRIPT_FILE), 'utf-8')
  return text.split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as ScriptRow)
}
