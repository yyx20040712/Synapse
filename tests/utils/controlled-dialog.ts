/**
 * [F-TESTSYS-01 T3] 受控对话框测试助手（两用、按平台互斥，绝不从一路错误回落到
 * 另一路——返工 r1 F1 后口径）：
 *
 * ── Windows legacy（仅 win32）── stubDialogsViaEvaluate / readMainDialogCounts：
 * 既有 app.evaluate 在 main 安排窄化 open/save/message 回答（与迁移前各 spec 本
 * 地桩同款），附可读调用计数（main 侧 globalThis.__t3DialogStubCounts）。
 * 不写文件、不取 attempt、不在产品安装接缝；保留常规 auto-confirm 与 '0' 覆盖
 * （'0'=message 桩接管，产品内 SYNAPSE_E2E_QUIT_AUTOCONFIRM 语义不变）。Linux
 * spec 一律不走该入口（arrangeDialogs 在非 win32 平台拒绝降级到 evaluate 桩）。
 *
 * ── Linux 受控（仅 Linux）── scheduleDialogScript / scheduleQuitScript：向已绑
 * 定 attempt 私有目录投递有界 FIFO（dialog-script.jsonl——main 侧 native-dialog-
 * policy 在调用时验证/消费/记录；本件只写安排、不开放任意执行）。路径仅 main
 * 侧注入，不经 renderer；不在 launcher env 预置答复、不猴补 Electron。
 *
 * 计数读面：Windows=evaluate 读桩计数；Linux=readMainDialogCountsVia 实读 main
 * 侧 native-calls.json（policy 装配即发布——缺文件不得当 0，直接抛错）。
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright/test'
import { DIALOG_SCRIPT_FILE, DIALOG_SCRIPT_KINDS, NATIVE_CALLS_FILE, type DialogScriptKind } from '../../src/main/native-dialog-policy.js'

/** main 侧桩计数快照（真实调用次数；未安排=全 0 且有记录器在位） */
export interface MainDialogCounts { open: number; save: number; message: number }

/** main 侧桩安装函数（经 app.evaluate 序列化执行；与迁移前各 spec 本地桩同款——
 * 第一参=Electron main 模块对象，真实 _electron.evaluate 与单测假 app 一致） */
function installStub(electronMod: { dialog: Record<string, unknown> }, stub: { open?: string[]; save?: string; messageResponse?: number }): MainDialogCounts {
  const counts: MainDialogCounts = { open: 0, save: 0, message: 0 }
  ;(globalThis as { __t3DialogStubCounts?: MainDialogCounts }).__t3DialogStubCounts = counts
  const dialog = electronMod.dialog
  if (stub.open !== undefined) {
    const paths = stub.open
    dialog.showOpenDialog = async () => { counts.open += 1; return { canceled: false, filePaths: paths } }
  } else {
    dialog.showOpenDialog = async () => { counts.open += 1; throw new Error('T3-MAIN-STUB: open 未安排而真实到达（E2E 不允许系统框下探）') }
  }
  if (stub.save !== undefined) {
    const filePath = stub.save
    dialog.showSaveDialog = async () => { counts.save += 1; return { canceled: false, filePath } }
  } else {
    dialog.showSaveDialog = async () => { counts.save += 1; throw new Error('T3-MAIN-STUB: save 未安排而真实到达（E2E 不允许系统框下探）') }
  }
  if (stub.messageResponse !== undefined) {
    const response = stub.messageResponse
    dialog.showMessageBox = async () => { counts.message += 1; return { response, checkboxChecked: false } }
  } else {
    dialog.showMessageBox = async () => { counts.message += 1; throw new Error('T3-MAIN-STUB: message 未安排而真实到达（E2E 不允许系统框下探）') }
  }
  dialog.showErrorBox = (title: string, message: string) => { throw new Error('T3-MAIN-STUB: errorBox 未安排而真实到达：' + title + ' ' + message) }
  return counts
}

/** 安排窄化回答并清零计数窗口（每次 arrange=新窗口；未安排的 kind 到达即抛——
 * 与迁移前「业务永不真实触框」的 e2e 前提一致，不再静默假答）。仅 Windows
 * legacy：Linux 不得经此猴补 Electron（受控走 scheduleDialogScript）。 */
export async function stubDialogsViaEvaluate(
  app: ElectronApplication,
  stub: { open?: string[]; save?: string; messageResponse?: number }
): Promise<MainDialogCounts> {
  const pageFn = installStub as unknown as (electron: unknown, stub: { open?: string[]; save?: string; messageResponse?: number }) => MainDialogCounts
  return (await app.evaluate(pageFn, stub)) as MainDialogCounts
}

/** 实读 main 侧桩计数快照（Windows legacy 的 snapshot/delta 读面） */
export async function readMainDialogCounts(app: ElectronApplication): Promise<MainDialogCounts> {
  return (await app.evaluate(() => {
    const counts = (globalThis as { __t3DialogStubCounts?: MainDialogCounts }).__t3DialogStubCounts
    if (counts === undefined) throw new Error('T3-MAIN-STUB: 记录器不在位（stubDialogsViaEvaluate 未 arrange）——不能以缺证报 0')
    return { open: counts.open, save: counts.save, message: counts.message }
  })) as MainDialogCounts
}

/** 受控 FIFO 行（固定结构；count≥1 缺省 1——同 KIND 同 response 重复到达次数） */
export interface ScheduleRow {
  kind: DialogScriptKind
  response: unknown
  count?: number
}

/** Linux 受控：投递固定结构有界 FIFO（0600 私有文件）。追加语义：可分次安排
 * （FIFO 排队）；不存在才排他创建——不覆盖既有余量（覆盖=丢弃未消费安排）。
 * 与 main 回写的并发窗口由用例串行消费时序规避（下一态安排前 await 上态窗口
 * 断言），残余竞态如实声明。行数与单行 count 有界（≤16，与 main 侧门一致）；
 * 违界在测试侧先拒（main 侧仍独立校验——两侧防错不互证）。 */
export function scheduleDialogScript(attemptDir: string, rows: ScheduleRow[]): void {
  let total = 0
  for (const row of rows) {
    if (!DIALOG_SCRIPT_KINDS.includes(row.kind)) throw new Error(`[T3-dialog] 非法安排 kind：${String(row.kind)}`)
    const count = row.count ?? 1
    if (!Number.isInteger(count) || count < 1 || count > 16) throw new Error(`[T3-dialog] 非法安排 count：${String(count)}`)
    total += count
  }
  if (total > 16) throw new Error(`[T3-dialog] 安排总次数超界 ${total}>16`)
  mkdirSync(attemptDir, { recursive: true, mode: 0o700 })
  const scriptPath = join(attemptDir, DIALOG_SCRIPT_FILE)
  const body = rows.map((r) => JSON.stringify({ kind: r.kind, response: r.response, ...(r.count !== undefined && r.count !== 1 ? { count: r.count } : {}) })).join('\n') + '\n'
  writeFileSync(scriptPath, body, { flag: existsSync(scriptPath) ? 'a' : 'wx', mode: 0o600 })
}

/** Linux 受控 quit 安排（cancel/confirm 便捷形——保持既有调用方签名） */
export function scheduleQuitScript(attemptDir: string, responses: Array<0 | 1>): void {
  scheduleDialogScript(attemptDir, responses.map((response) => ({ kind: 'quit', response })))
}

/** 平台互斥安排面（spec 单一入口）：win32=legacy evaluate 窄桩；Linux=受控
 * FIFO（attemptDir 必须来自已登记受控 attempt——缺失即抛，绝不回落 evaluate
 * 桩）；其余平台无受控接缝，直接抛。openTimes/saveTimes=同 answer 重复到达
 * 次数（FIFO 行 count；旧 evaluate 桩对每次调用都同答——reload 二次导出/同卷
 * noop 二次导入等多次消费面按次显式声明）。 */
export async function arrangeDialogs(
  app: ElectronApplication,
  attemptDir: string | null,
  stub: { open?: string[]; openTimes?: number; save?: string; saveTimes?: number; messageResponse?: number },
  opts: { platform?: () => string } = {}
): Promise<void> {
  const platform = opts.platform?.() ?? process.platform
  if (platform === 'win32') {
    await stubDialogsViaEvaluate(app, stub)
    return
  }
  if (platform !== 'linux' || attemptDir === null) {
    throw new Error('[T3-dialog] 非 win32 平台必须有已登记受控 attempt 才能安排对话框（禁回落 evaluate 猴补）')
  }
  const rows: ScheduleRow[] = []
  if (stub.open !== undefined) rows.push({ kind: 'open', response: { canceled: false, filePaths: stub.open }, count: stub.openTimes ?? 1 })
  if (stub.save !== undefined) rows.push({ kind: 'save', response: { canceled: false, filePath: stub.save }, count: stub.saveTimes ?? 1 })
  if (stub.messageResponse !== undefined) rows.push({ kind: 'message', response: stub.messageResponse })
  scheduleDialogScript(attemptDir, rows)
}

/** [F-G0RECLAIM-01] Windows 须预装一次记录器以核实零调用和累计次数；
 * Linux 只在每次确定要开框的动作前入队，不提前占用后续应答。 */
export async function prepareOpenDialog(app: ElectronApplication, attemptDir: string | null, file: string): Promise<() => Promise<void>> {
  const arrange = (): Promise<void> => arrangeDialogs(app, attemptDir, { open: [file] })
  if (process.platform !== 'win32') return arrange
  await arrange()
  return () => Promise.resolve()
}

/** 仅在退出选择用例已失败、准备销毁实例时恢复启动器默认档。保留原 FIFO 和违规，
 * 不替换 Linux 对话框出口；若清理关窗真的触发确认，仍由策略逐次记录 auto-confirm。 */
export async function restoreAutoQuitForCleanup(app: ElectronApplication, attemptId: string | undefined): Promise<void> {
  if (process.platform === 'win32') {
    await stubDialogsViaEvaluate(app, { messageResponse: 0 })
    return
  }
  if (!attemptId) throw new Error('清理关窗缺少受控实例身份')
  await app.evaluate((_, expected) => {
    if (process.env.SYNAPSE_T3_ATTEMPT_ID !== expected) throw new Error('清理关窗与受控实例不符')
    process.env.SYNAPSE_E2E_QUIT_AUTOCONFIRM = '1'
  }, attemptId)
}

/** 平台互斥计数读面：win32=evaluate 桩计数；Linux=main 侧 native-calls.json
 * 实读（policy 装配即发布——缺文件抛错，不以「暂未看见」当 0）。 */
export async function readMainDialogCountsVia(app: ElectronApplication, attemptDir: string | null): Promise<MainDialogCounts> {
  if (process.platform === 'win32') return readMainDialogCounts(app)
  if (attemptDir === null) throw new Error('[T3-dialog] Linux 计数读面必须有受控 attempt 目录（缺证不得报 0）')
  const doc = readNativeCalls(attemptDir)
  if (doc === null) throw new Error('[T3-dialog] main 侧 native-calls.json 缺席（缺证不得报 0）')
  return { open: doc.open, save: doc.save, message: doc.message }
}

/** 受控 attempt 目录计数/违规读面（main 侧 native-dialog-policy 落盘） */
export function readNativeCalls(attemptDir: string): { open: number; save: number; message: number; errorBox: number; nativeDelegated: number } | null {
  try {
    return JSON.parse(readFileSync(join(attemptDir, NATIVE_CALLS_FILE), 'utf-8')) as { open: number; save: number; message: number; errorBox: number; nativeDelegated: number }
  } catch {
    return null
  }
}

export function readViolations(attemptDir: string): Array<{ at: string; what: string; detail: string }> | null {
  try {
    const doc = JSON.parse(readFileSync(join(attemptDir, 'violation.json'), 'utf-8')) as { violations?: Array<{ at: string; what: string; detail: string }> }
    return Array.isArray(doc.violations) ? doc.violations : []
  } catch {
    return null
  }
}
