'use strict'
/* eslint-disable @typescript-eslint/no-require-imports --
 * Electron 主进程直载入口必须用 CommonJS require（.cjs；真实主进程产物仍经动态
 * import ESM 加载——见件尾）。仅此文件豁免，不含其他禁用项。 */
/**
 * [F-TESTSYS-01 T1-lock] 单实例锁边界探针入口（e2e=tests/diagnostics/profile-lock-boundary.probe.ts——
 * r3 隔离自 tests/e2e/ 物理迁出，独立配置 playwright.profile-lock.config.ts；
 * 计划=plan-v3.md:60–62；观测法=仓外 t1-lifecycle-design.md §4，委托可行性已在本机
 * Electron 44.4.3 实证=仓外 t1-lock-observer-descriptor.cjs/.log：requestSingleInstanceLock
 * 在同一 app 对象上 own/configurable/writable，CJS require 与 ESM import 同见委托）。
 *
 * 协议：固定夹具在产品加载前（1）校验预期/实际 userData 与物理入口，不符即 exit(2)
 * 绝不安装委托、绝不进入真实锁路径（importedMain=false 不变）；（2）核对描述符身份并
 * 仅在可合法覆盖时安装锁观测委托，核 require 与动态 import 两侧同见同一委托后才加载
 * 真实 main；（3）委托在实际请求处再次核对当前 userData，不符绝不 Reflect.apply 原函数
 * 并 exit(2)——真实锁请求未发生（持锁实例零 second-instance 即证）；相符则先原子发布
 * 调用帧，再 `Reflect.apply(original, app, arguments)` 恰一次，同步记录实际 boolean 原样
 * 返回；原异常单列原样抛。**lockResult 是回执实测值，不由窗口/退出码/hasSingleInstanceLock
 * 反推；重复调用记录于 stages，断言面要求恰一次。**
 * 回执 schema='profile-lock-probe/3'（[T1-lock r3] 新增 secondInstanceArgv 完整 argv
 * 数组——A′ argv 与本轮实际传参逐一对账的载体；secondInstanceArgvLast 联字符串段保
 * 留兼容），0600 私有真实磁盘文件、原子写（tmp+rename）；
 * 写失败=前置/观测失败（保留原诊断，不吞）。本件不在 vitest include/PW testDir/typecheck
 * 收集面（tsconfig.node 只含 .ts）。
 */
const IS_POSIX = process.platform !== 'win32'
const { app } = require('electron')
const assert = require('node:assert/strict')
const os = require('node:os')
const { pathToFileURL } = require('node:url')
const { join, resolve: pathResolve, sep: pathSep } = require('node:path')
const fs = require('node:fs')
const { existsSync, lstatSync, realpathSync } = require('node:fs')

const REPORT = process.env.SYNAPSE_LOCK_PROBE_REPORT
const EXPECTED = process.env.SYNAPSE_LOCK_PROBE_EXPECTED_USER_DATA
const PRIVATE_ROOT = process.env.SYNAPSE_LOCK_PROBE_PRIVATE_ROOT
// [T1-lock r2] 不从 env 接受任意 MAIN_PATH：只固定加载**同工作树** out/main/index.js
// （工作树根=本夹具文件位置上溯三级——getAppPath() 随启动模式漂移〔裸脚本=夹具目录、
// PW=cwd、包入口=包根〕，不可作为锚点；本件固定驻留 <repo>/tests/fixtures/electron/
// profile-lock-probe/，故以 __dirname 上溯四级为固定锚点）
const REPO_ROOT = pathResolve(__dirname, '..', '..', '..', '..')
const MAIN_PATH = join(REPO_ROOT, 'out', 'main', 'index.js')

/** 物理身份快照（posix：dev/ino+realpath 防替换/防链接穿越；win32 不承诺文件 ID） */
function identitySnapshot(p) {
  const st = lstatSync(p)
  if (st.isSymbolicLink()) return null // 不走链接
  if (!st.isDirectory()) return null
  let real = null
  try {
    real = realpathSync(p)
  } catch {
    return null
  }
  return IS_POSIX ? { dev: st.dev, ino: st.ino, isDirectory: st.isDirectory(), real } : { real }
}

function identityMatchesSnapshot(p, snap) {
  try {
    const cur = identitySnapshot(p)
    if (cur === null || snap === null) return false
    if (cur.real !== snap.real) return false
    if (snap.dev !== undefined && (cur.dev !== snap.dev || cur.ino !== snap.ino)) return false
    return true
  } catch {
    return false
  }
}

const report = {
  schema: 'profile-lock-probe/3',
  runId: process.env.SYNAPSE_LOCK_PROBE_RUN_ID ?? null,
  attemptId: process.env.SYNAPSE_LOCK_PROBE_ATTEMPT_ID ?? null,
  pid: process.pid,
  appName: app.getName(),
  appPath: app.getAppPath(),
  userDataSeen: null,
  expectedUserData: EXPECTED ?? null,
  tmpDir: os.tmpdir(),
  windowsCreated: 0,
  secondInstanceCount: 0,
  secondInstanceArgvLast: null,
  secondInstanceArgv: null,
  productQuitObserved: false,
  importedMain: false,
  stage: 'boot',
  exitReason: null,
  lockObserved: { called: 0, result: null, userDataAtCall: null, matchedExpected: null }
}

function writeReport() {
  if (!REPORT) return
  try {
    const tmp = `${REPORT}.tmp-${process.pid}`
    fs.writeFileSync(tmp, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
    fs.renameSync(tmp, REPORT)
  } catch (err) {
    // 回执写失败=前置/观测失败：保留原诊断到 stderr，不吞（父测按无回执判负）
    console.error('[lock-probe] 回执写入失败', err)
  }
}

app.on('browser-window-created', () => {
  report.windowsCreated += 1
  writeReport()
})

app.on('second-instance', (event, argv) => {
  report.secondInstanceCount += 1
  report.secondInstanceArgvLast = Array.isArray(argv) ? argv.join(' ') : String(argv)
  report.secondInstanceArgv = Array.isArray(argv) ? argv.map(String) : null
  report.stage = 'second-instance-received'
  writeReport()
})

app.on('before-quit', () => {
  report.productQuitObserved = true
  writeReport()
})

const actual = app.getPath('userData')
report.userDataSeen = actual
console.error('[lock-probe] stage=boot 起点核对', JSON.stringify({ actual, expected: EXPECTED, root: PRIVATE_ROOT ?? null }))
if (!existsSync(MAIN_PATH)) {
  // 产物缺失=前置失败（先 npm run build），不进锁路径
  report.stage = 'main-load-error'
  report.exitReason = 'main-artifact-missing'
  writeReport()
  console.error('[lock-probe] 固定产物缺失（先 npm run build）', MAIN_PATH)
  app.exit(3)
}

// ── 产品加载前校验：预期/实际/物理入口（不符=绝不安装委托、绝不进锁路径）；
// [T1-lock r2] 预期路径须在本测试可信私有根内且为真实目录（非链接），并留身份快照
let identitySnap = null
if (!PRIVATE_ROOT || !pathResolve(PRIVATE_ROOT) || !EXPECTED) {
  report.stage = 'prelock-userdata-mismatch'
  report.exitReason = 'private-root-missing'
  writeReport()
  console.error('[lock-probe] 可信私有根未设置', JSON.stringify({ root: PRIVATE_ROOT }))
  app.exit(2)
} else if (!pathResolve(EXPECTED).startsWith(pathResolve(PRIVATE_ROOT) + pathSep)) {
  report.stage = 'prelock-userdata-mismatch'
  report.exitReason = 'outside-private-root'
  writeReport()
  console.error('[lock-probe] 预期路径不在可信私有根内', JSON.stringify({ expected: EXPECTED, root: PRIVATE_ROOT }))
  app.exit(2)
} else {
  try {
    identitySnap = identitySnapshot(EXPECTED)
    console.error('[lock-probe] stage=boot 身份快照完成', JSON.stringify(identitySnap))
  } catch {
    identitySnap = null
  }
  if (identitySnap === null) {
    report.stage = 'prelock-userdata-mismatch'
    report.exitReason = 'expected-not-real-directory'
    writeReport()
    console.error('[lock-probe] 预期路径不是真实目录（或经链接）', JSON.stringify({ expected: EXPECTED }))
    app.exit(2)
  }
}

// ── 产品加载前校验：预期/实际一致（不符=绝不安装委托、绝不进锁路径）
if (report.stage === 'boot' && (!EXPECTED || EXPECTED !== actual)) {
  report.stage = 'prelock-userdata-mismatch'
  report.exitReason = 'prelock-userdata-mismatch'
  writeReport()
  console.error('[lock-probe] userData 不符，产品加载前退出', JSON.stringify({ actual, expected: EXPECTED }))
  app.exit(2)
} else {
  // ── 描述符身份核对：own/configurable/writable 才可合法覆盖（探测原型链）
  let descriptor
  let probe = app
  while (probe !== null && descriptor === undefined) {
    descriptor = Object.getOwnPropertyDescriptor(probe, 'requestSingleInstanceLock')
    if (descriptor === undefined) probe = Object.getPrototypeOf(probe)
  }
  const installable =
    descriptor !== undefined && descriptor.configurable === true &&
    (descriptor.writable === true || descriptor.set !== undefined) && Object.isExtensible(app)
  if (!installable) {
    report.stage = 'observer-unavailable'
    report.exitReason = 'observer-unavailable'
    writeReport()
    console.error('[lock-probe] 锁方法不可观测（descriptor 不满足）', JSON.stringify({
      hasDescriptor: descriptor !== undefined, configurable: descriptor ? descriptor.configurable : null,
      writable: descriptor ? descriptor.writable ?? null : null, extensible: Object.isExtensible(app)
    }))
    app.exit(4) // 专用非零：观测不可用（区别于锁前 mismatch 的 2）
  } else {
    console.error('[lock-probe] stage=boot 描述符核对通过，安装委托')
    const original = app.requestSingleInstanceLock
    /** 锁观测委托：恰一次 Reflect.apply 原函数；先发布调用帧再委托；mismatch 不委托 */
    const observer = function observedRequestSingleInstanceLock(...args) {
      report.lockObserved.called += 1
      const userDataAtCall = app.getPath('userData')
      const matched = EXPECTED !== null && userDataAtCall === EXPECTED
      report.lockObserved.userDataAtCall = userDataAtCall
      report.lockObserved.matchedExpected = matched
      const identityOk = identitySnap !== null && identityMatchesSnapshot(userDataAtCall, identitySnap)
    if (!matched || !identityOk) {
        // 实际请求处校验失败：绝不委托真实锁——真实锁请求未发生
        report.stage = 'prelock-userdata-mismatch-at-request'
        report.exitReason = identityOk ? 'prelock-userdata-mismatch' : 'identity-changed-at-request'
        writeReport()
        console.error('[lock-probe] 请求处 userData 不符，不委托真实锁', JSON.stringify({ userDataAtCall, expected: EXPECTED }))
        app.exit(2)
        return undefined // app.exit 同步终止后不可达；显式返回满足签名
      }
      writeReport() // 先发布调用帧
      let result
      try {
        result = Reflect.apply(original, app, args) // 恰一次委托真实锁
      } catch (err) {
        report.stage = 'lock-delegate-error'
        report.exitReason = `lock-delegate-error:${err instanceof Error ? err.message : String(err)}`
        writeReport()
        throw err // 原异常单列原样抛
      }
      report.lockObserved.result = result
      report.stage = 'lock-observed'
      writeReport()
      return result
    }
    Object.defineProperty(app, 'requestSingleInstanceLock', {
      value: observer, configurable: true, writable: true
    })
    console.error('[lock-probe] stage=boot 委托已安装，核对 CJS 侧身份')
    // 两种导入同见同一委托才允许加载真实 main（仓外 descriptor 实证同 app）
    try {
      assert.equal(require('electron').app.requestSingleInstanceLock, observer)
    } catch (err) {
      report.stage = 'observer-unavailable'
      report.exitReason = `cjs-identity:${err instanceof Error ? err.message : String(err)}`
      writeReport()
      console.error('[lock-probe] CJS 侧委托身份不符', err)
      app.exit(4)
    }
    console.error('[lock-probe] stage=boot CJS 侧一致，发起 ESM 侧核对')
    import('electron')
      .then((esm) => {
        console.error('[lock-probe] stage=boot ESM 侧已解析')
        try {
          assert.equal(esm.app.requestSingleInstanceLock, observer)
        } catch (err) {
          report.stage = 'observer-unavailable'
          report.exitReason = `esm-identity:${err instanceof Error ? err.message : String(err)}`
          writeReport()
          console.error('[lock-probe] ESM 侧委托身份不符', err)
          app.exit(4)
          return undefined
        }
        report.stage = 'delegating-to-product'
        writeReport()
        console.error('[lock-probe] stage=delegating-to-product 加载真实 main')
        import(pathToFileURL(MAIN_PATH).href)
          .then(() => {
            report.importedMain = true
            report.stage = 'main-loaded'
            writeReport()
          })
          .catch((loadErr) => {
            report.stage = 'main-load-error'
            report.exitReason = `main-load-error:${loadErr instanceof Error ? loadErr.message : String(loadErr)}`
            writeReport()
            console.error('[lock-probe] 真实主进程加载失败', loadErr)
            app.exit(3)
          })
        return undefined
      })
      .catch((err) => {
        report.stage = 'observer-unavailable'
        report.exitReason = `esm-import:${err instanceof Error ? err.message : String(err)}`
        writeReport()
        console.error('[lock-probe] ESM import electron 失败', err)
        app.exit(4)
      })
  }
}
