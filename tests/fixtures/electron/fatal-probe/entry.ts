/**
 * [F-TESTSYS-01 T3] fatal 探针 fixture（受控 direct spawn 的 main 入口；仅测试）。
 * 固定确认与一次 throw：加载真实产品 main（固定 cwd=W 的 out/main/index.js——
 * 不改产品构建输入）→ 等待合法 armed triple → 原子 claim 固定确认 → 一次
 * setImmediate → 回调内先持久记 callback-fired（fired.json）再同步抛固定
 * Error('E2E_STAGE_UNCAUGHT')——非 Promise 链、非 evaluate。fired.json 只在回调
 * 体内写（返工 r1 F3）：文件在场=回调已实际执行（调度点不再预写证据）。
 *
 * 期限（返工 r1 F3）：单调钟（performance.now，非墙钟）且两段独立——armed 等
 * 待自有上界（8s，小于父 10s armed 界——子先自报）、确认等待 5s 自合法 armed
 * 起算。claim 前 lstat 先验对象形态（常规单链 0600 普通文件）再读内容核身份；
 * claim（原子 rename）后复验消耗态对象/权限/身份——任一不符即前置终态。
 *
 * 装载序：早装固定原生观察 trap（open/save/message/errorBox 计数先落盘、绝不
 * 真的打开）**先于**产品 main 加载；fixture **不安装异常处理器**（产品受控
 * handler 是唯一 uncaught 出口）、不可触发 throw、不执行 env 提供的代码/阶段/
 * 路径（W 入口与 attempt 目录均由固定 env 身份字段推导）。协议文件与状态机
 * 见计划 §4：main-loaded→await-confirm（期限 5s 自合法 armed 起）→consumed→
 * scheduled→fired；确认缺席到期=confirm-timeout、过期先见=expired、异身份=
 * identity-mismatch、重复/已消费=replay、假标记/先到/半件=invalid-confirm，
 * 各自写 fixture-terminal.json 后 code 2/null、0 调度/回调/uncaught、不重试
 * 覆盖。armed 固定目标不可发布是 main 的 precondition（armed-unpublished），
 * main 自落独立终态（index.ts publishPreconditionTerminal）——fixture 不代写。
 */
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { dialog } from 'electron'
import { sameObjectSignature, verifyConfirmObject, type ObjectSignature } from './confirm-verify.js'

const ARMED_WAIT_MS = 8000
const CONFIRM_DEADLINE_MS = 5000
const POLL_INTERVAL_MS = 20
const UNCAUGHT_STAGE = 'E2E_STAGE_UNCAUGHT'

interface Triple { runId: string; attemptId: string; pid: number }

const env = process.env
const attemptDir = (() => {
  const root = env.SYNAPSE_G0_ROOT ?? ''
  const attemptId = env.SYNAPSE_T3_ATTEMPT_ID ?? ''
  // root 形态=规范槽位（末段 rNN）；attemptId=32 位小写 hex（与 env 身份对账在
  // armed triple 与登记文档两处完成——此处只做 spawn env 形态门）
  if (!/\/r\d\d$/.test(root) || !/^[0-9a-f]{32}$/.test(attemptId)) return null
  const dir = join(root, 'attempts', attemptId)
  try {
    const st = lstatSync(dir)
    if (!st.isDirectory() || st.isSymbolicLink()) return null
  } catch {
    return null
  }
  return dir
})()

const fail = (stage: string): never => {
  if (attemptDir !== null) {
    try {
      writeFileSync(join(attemptDir, 'fixture-terminal.json'), JSON.stringify({ schema: 'synapse-t3-fixture-terminal/1', stage, triple: null, at: new Date().toISOString() }), { flag: 'wx', mode: 0o600 })
    } catch { /* 尽力留证 */ }
  }
  process.stderr.write(`[fixture] precondition: ${stage}\n`)
  process.exit(2)
}

if (attemptDir === null) fail('invalid-attempt-identity')
const attemptDirValue = attemptDir as string

/** 单调毫秒（performance.now——非墙钟；返工 r1 F3 期限基面） */
const mono = (): number => performance.now()

/** 固定原生观察 trap：计数先落盘（每次调用同步整写）、绝不真的打开、不抛 */
function installNativeTrap(): void {
  const trapPath = join(attemptDirValue, 'trap-calls.json')
  let calls = { open: 0, save: 0, message: 0, errorBox: 0 }
  try {
    calls = JSON.parse(readFileSync(trapPath, 'utf-8')) as typeof calls
  } catch { /* 首装 */ }
  const persist = (): void => {
    try {
      writeFileSync(trapPath, JSON.stringify(calls), { mode: 0o600 })
    } catch { /* 尽力留证（计数不得由常量 0 提供） */ }
  }
  persist()
  const d = dialog as unknown as Record<string, (...a: unknown[]) => unknown>
  d.showOpenDialog = () => { calls.open += 1; persist(); return Promise.resolve({ canceled: true, filePaths: [] }) }
  d.showSaveDialog = () => { calls.save += 1; persist(); return Promise.resolve({ canceled: true, filePath: undefined }) }
  d.showMessageBox = () => { calls.message += 1; persist(); return Promise.resolve({ response: 1, checkboxChecked: false }) }
  d.showErrorBox = () => { calls.errorBox += 1; persist() }
}



interface ProtocolDoc { runId?: unknown; attemptId?: unknown; pid?: unknown }

const sameTriple = (doc: ProtocolDoc | null, triple: Triple): boolean =>
  doc !== null && doc.runId === triple.runId && doc.attemptId === triple.attemptId && doc.pid === triple.pid

async function main(): Promise<void> {
  // trap 先于产品 main（观察面在位——产品任何下探都被计数）
  installNativeTrap()
  // 固定从 W 根的真实 out 入口载入（cwd=W 由 driver spawn 固定；不读 env 路径）
  const productEntry = join(process.cwd(), 'out', 'main', 'index.js')
  await import(pathToFileURL(resolve(productEntry)).href)

  // main-loaded：真实 main 已载入（其 handler 同步发布 armed.json）——等待合法 triple
  //（armed 等待自有单调上界 8s，小于父 10s armed 界——子先自报前置）
  const armedPath = join(attemptDirValue, 'armed.json')
  const armedDeadline = mono() + ARMED_WAIT_MS
  let armed: Triple | null = null
  while (mono() < armedDeadline) {
    if (existsSync(armedPath)) {
      const triple: Triple = { runId: env.SYNAPSE_G0_RUN_ID ?? '', attemptId: env.SYNAPSE_T3_ATTEMPT_ID ?? '', pid: process.pid }
      let doc: ProtocolDoc | null = null
      try {
        doc = JSON.parse(readFileSync(armedPath, 'utf-8')) as ProtocolDoc
      } catch {
        fail('invalid-confirm')
      }
      if (sameTriple(doc, triple)) {
        armed = triple
        break
      }
      fail('identity-mismatch')
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS))
  }
  if (armed === null) fail('armed-missing')
  const triple = armed as Triple

  // await-confirm：期限内的同 triple 才原子 claim（5s 自合法 armed 起单调计）
  const confirmPath = join(attemptDirValue, 'confirm.json')
  const consumedPath = join(attemptDirValue, 'confirm.consumed.json')
  const confirmDeadline = mono() + CONFIRM_DEADLINE_MS
  while (mono() < confirmDeadline) {
    if (existsSync(consumedPath)) fail('replay')
    if (existsSync(confirmPath)) {
      // claim 前先验对象形态/权限/属主/有界再核身份（返工 r1 F3 顺序＋返工
      // r2 R4②：捕获对象签名 dev/ino/属主/大小）
      const check = verifyConfirmObject(confirmPath, triple)
      if (check.ok === true) {
        const before: ObjectSignature = { dev: check.dev, ino: check.ino }
        // 单进程 once 栅栏：原子 claim/rename 固定确认到消耗态
        renameSync(confirmPath, consumedPath)
        // claim 后复验消耗态对象/权限/身份＋对象签名比对（返工 r2 R4②：rename
        // 前后必须同 dev/ino——对象被替换即前置终态）
        const recheck = verifyConfirmObject(consumedPath, triple)
        if (recheck.ok === true && sameObjectSignature(before, { dev: recheck.dev, ino: recheck.ino })) {
          // 调度观测（返工 r2 R4③）：scheduled.json 在调度点同步落盘——与回调体
          // 内的 fired.json 分离，第三格可独立观测「零调度」（仅 fired 缺席不再
          // 充分）；consumed→scheduled→fired：一次 setImmediate；回调体内先持久
          // 记 callback-fired 再同步抛固定异常（fired.json 在场=回调已实际执行）
          try {
            writeFileSync(join(attemptDirValue, 'scheduled.json'), JSON.stringify({ schema: 'synapse-t3-scheduled/1', triple, scheduledAt: new Date().toISOString() }), { flag: 'wx', mode: 0o600 })
          } catch { /* 调度证据失败→前置红 */ fail('scheduled-evidence-failed') }
          setImmediate(() => {
            try {
              writeFileSync(join(attemptDirValue, 'fired.json'), JSON.stringify({ schema: 'synapse-t3-fired/1', triple, callbackFiredAt: new Date().toISOString() }), { flag: 'wx', mode: 0o600 })
            } catch {
              // 调度/证据失败→前置红（不用其它错误冒充固定异常）
              fail('fired-evidence-failed')
            }
            throw new Error(UNCAUGHT_STAGE)
          })
          return
        }
        fail(recheck.ok === false ? recheck.stage : 'invalid-confirm')
      }
      fail(check.ok === false ? check.stage : 'invalid-confirm')
      throw new Error('unreachable')
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS))
  }
  // 期限到：确认缺席=confirm-timeout；确认出现过但迟到=expired（先见区分）
  fail(existsSync(confirmPath) ? 'expired' : 'confirm-timeout')
}

void main().catch(() => fail('fixture-load-failed'))
