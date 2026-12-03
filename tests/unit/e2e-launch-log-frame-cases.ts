/**
 * [F-TESTSYS-01 T2 r5 帧文法轮] classifyCloseOrigin 黑盒语料静态数据件（75 向量：
 * R 实采 18／W Windows 合成 7／A 两轮审核回归 12／X 对抗 27／F 四轮审核对抗
 * 补充 4／N 五轮审核段校验 7——设计 $M/t2-r5-frame-grammar.md §2/§5 固定字面
 * 期望＋四/五轮审核补向量，期望独立于被测实现）。
 * 仅由 e2e-launch-log-round.test.ts 引用；不从仓外证据区导入。frames 存帧体
 * （不含行首 at 前缀，测试侧统一加 `    at ` 构造整栈）；origin 为整栈期望，
 * 落盘 phase 由测试经 classifyExitPhase(null, origin) 推导。
 */
export type FrameOrigin = 'test' | 'platform' | 'unavailable'

export interface FrameCase {
  /** 黑盒矩阵 ID（全表唯一，断言消息携带） */
  id: string
  /** 单帧或多帧序列（按序拼栈） */
  frames: string[]
  /** 整栈期望 origin */
  origin: FrameOrigin
}

/** origin → 落盘 phase（classifyExitPhase(null, origin) 现行映射——信号优先不在此表） */
export const ORIGIN_PHASE: Record<FrameOrigin, string> = {
  test: 'close',
  platform: 'worker-teardown',
  unavailable: 'unknown'
}

// 共享短帧常量（复用，一行一向量控预算）
const w = 'app.close (/repo/tests/utils/e2e-launch.ts:2:3)'
const w2 = 'classifyCloseOrigin (/repo/tests/utils/e2e-launch-log.mjs:2:3)'
const pw = 'close (C:\\ci\\node_modules\\playwright-core\\lib\\client.js:2:3)'
const file = '/audit/converted workspace (local)/中文.spec.js:1:1'
const es = 'file:///repo/%E4%B8%AD%20(local).mjs'
const q = 'async Promise.all (index 0)'
const node = 'EventEmitter.emit (node:events:514:28)'
const ev = 'eval (eval at <anonymous> (/audit/work (local)/caller.js:1:1), <anonymous>:1:1)'

export const FRAME_CASES: { R: FrameCase[]; W: FrameCase[]; A: FrameCase[]; X: FrameCase[]; F: FrameCase[]; N: FrameCase[] } = {
  // R：Linux Node 24 真实采集形态（t2-r5-fg-collect.log）＋真实磁盘 CJS/ESM 与
  // vm.Script 指定 filename 的裸位置；R18 为 sourceURL 生成位置——按文本 T，
  // 不作磁盘认证（设计 §1 可判范围硬边界）
  R: [
    { id: 'R01', frames: ['Object.namedCjsCaller [as named] (/repo/用户 spec (local).cjs:2:52)'], origin: 'test' },
    { id: 'R02', frames: ['Object.<anonymous> (/repo/用户 spec (local).cjs:3:15)'], origin: 'test' },
    { id: 'R03', frames: [`${es}:5:11`], origin: 'test' },
    { id: 'R04', frames: [`Module.namedEsmCaller (${es}:2:43)`], origin: 'test' },
    { id: 'R05', frames: ['ModuleJob.run (node:internal/modules/esm/module_job:561:25)'], origin: 'unavailable' },
    { id: 'R06', frames: [q], origin: 'unavailable' },
    { id: 'R07', frames: [`async ${es}:4:25`], origin: 'test' },
    { id: 'R08', frames: [`${es}?from=node_modules/playwright/client#fragment:1:20`], origin: 'test' },
    { id: 'R09', frames: [`EventEmitter.realListener (${es}:24:86)`], origin: 'test' },
    { id: 'R10', frames: [w, node], origin: 'unavailable' },
    { id: 'R11', frames: ['Array.map (<anonymous>)'], origin: 'unavailable' },
    { id: 'R12', frames: ['data:text/javascript,export default new Error(%22generated%22).stack:1:16'], origin: 'unavailable' },
    { id: 'R13', frames: [w, file], origin: 'test' },
    { id: 'R14', frames: ['invokeMatcher (/repo/node_modules/playwright/lib/matchers/expect.js:13:20)'], origin: 'platform' },
    { id: 'R15', frames: ['OnceWrapper._handle (/repo/node_modules/playwright-core/lib/coreBundle.js:10:31)'], origin: 'platform' },
    { id: 'R16', frames: ['async node:internal/modules/esm/loader:647:26'], origin: 'unavailable' },
    { id: 'R17', frames: [w, ev], origin: 'unavailable' },
    { id: 'R18', frames: ['/nonexistent/fg.spec.js:1:1'], origin: 'test' }
  ],
  // W：Windows 合成域（真实 Windows not_run——字符串刺激口径，设计 §2）
  W: [
    { id: 'W01', frames: ['close (C:\\build (local)\\node_modules\\playwright-core\\lib\\client.js:2:3)'], origin: 'platform' },
    { id: 'W02', frames: ['D:\\资料 (x)\\a.spec.ts:8:9'], origin: 'test' },
    { id: 'W03', frames: ['run (\\\\host\\share\\组 (x)\\case.ts:4:2)'], origin: 'test' },
    { id: 'W04', frames: ['\\\\host\\share\\node_modules\\@playwright\\test\\index.js:8:1'], origin: 'platform' },
    { id: 'W05', frames: ['file:///C:/work%20(local)/case.mjs:2:1'], origin: 'test' },
    { id: 'W06', frames: ['file://server/share/case.mjs:1:2'], origin: 'test' },
    { id: 'W07', frames: ['C:notes.spec.ts:1:2'], origin: 'unavailable' }
  ],
  // A：两轮审核原件 replay 保留（一轮 frame:7–14 与二轮 edge 直接分类向量）
  A: [
    { id: 'A01', frames: [w, q], origin: 'unavailable' },
    { id: 'A02', frames: [w, pw, q], origin: 'platform' },
    { id: 'A03', frames: ['no file or module'], origin: 'unavailable' },
    { id: 'A04', frames: ['node_modules/playwright/remarks'], origin: 'unavailable' },
    { id: 'A05', frames: [w, pw], origin: 'platform' },
    { id: 'A06', frames: [w, pw, 'demo (/tmp/spec.ts:3:4)'], origin: 'test' },
    { id: 'A07', frames: [w, pw, file], origin: 'test' },
    { id: 'A08', frames: ['made up text:1:2'], origin: 'unavailable' },
    { id: 'A09', frames: ['node:'], origin: 'unavailable' },
    { id: 'A10', frames: ['fn (/tmp/test.js:1:2))'], origin: 'unavailable' },
    { id: 'A11', frames: ['fn ((junk) (/tmp/test.js:1:2)'], origin: 'unavailable' },
    { id: 'A12', frames: ['run (/tmp/a (b)/spec.js:1:2)'], origin: 'test' }
  ],
  // X：对抗矩阵（伪坐标/根白名单/包身份/括号平衡——设计 §5.2 逐 ID 字面期望）
  X: [
    { id: 'X01', frames: [w2], origin: 'unavailable' },
    { id: 'X02', frames: ['/repo/tests/utils/e2e-launch.ts.backup.js:1:2'], origin: 'test' },
    { id: 'X03', frames: ['/repo/notnode_modules/playwright/lib.js:1:2'], origin: 'test' },
    { id: 'X04', frames: ['/repo/node_modules/playwright-extra/index.js:1:2'], origin: 'test' },
    { id: 'X05', frames: ['native'], origin: 'unavailable' },
    { id: 'X06', frames: ['<anonymous>:1:2'], origin: 'unavailable' },
    { id: 'X07', frames: ['123:4:5'], origin: 'unavailable' },
    { id: 'X08', frames: ['/repo/case.ts:5'], origin: 'unavailable' },
    { id: 'X09', frames: ['https://example.invalid/case.js:1:2'], origin: 'unavailable' },
    { id: 'X10', frames: ['file:///repo/%2fcase.js:1:2'], origin: 'unavailable' },
    { id: 'X11', frames: ['/repo/case.js:0:2'], origin: 'unavailable' },
    { id: 'X12', frames: ['node:events'], origin: 'unavailable' },
    { id: 'X13', frames: ['/repo/folder/:1:2'], origin: 'unavailable' },
    { id: 'X14', frames: ['/repo/plain-file:1:2'], origin: 'test' },
    { id: 'X15', frames: ['file://host:99/share/file.js:1:2'], origin: 'unavailable' },
    { id: 'X16', frames: ['\\\\host\\share:1:2'], origin: 'unavailable' },
    { id: 'X17', frames: ['file:///repo/node_modules/%70laywright/lib/client.js:1:2'], origin: 'platform' },
    { id: 'X18', frames: ['file:///repo/a%ZZ.js:1:2'], origin: 'unavailable' },
    { id: 'X19', frames: ['run (/repo/a (with)/more (ok)/case.ts:1:2)'], origin: 'test' },
    { id: 'X20', frames: ['fn (/repo/a (unpaired.js:1:2)'], origin: 'unavailable' },
    { id: 'X21', frames: ['/repo/a (unpaired.js:1:2'], origin: 'test' },
    { id: 'X22', frames: ['./src/a.js:1:2'], origin: 'unavailable' },
    { id: 'X23', frames: ['nativeFn (native)'], origin: 'unavailable' },
    { id: 'X24', frames: [pw, node, ev], origin: 'platform' },
    { id: 'X25', frames: [node, '/tmp/listener.cjs:5:6'], origin: 'test' },
    { id: 'X26', frames: ['node:events:514:28'], origin: 'unavailable' },
    { id: 'X27', frames: ['fn (:1:2)'], origin: 'unavailable' }
  ],
  // F：四轮审核对抗补向量（F10–F13——UNC 空尾段/缺 share、file URL 空 share/
  // 盘符指示符无文件段；F01–F09、F14 正负对照由审核探针复跑覆盖）
  F: [
    { id: 'F10', frames: ['\\\\runner42\\shared\\node_modules\\playwright\\entry\\:1:2'], origin: 'unavailable' },
    { id: 'F11', frames: ['\\\\runner42\\\\checkout\\node_modules\\playwright\\entry.js:1:2'], origin: 'unavailable' },
    { id: 'F12', frames: ['file://runner42//node_modules/playwright/entry.js:1:2'], origin: 'unavailable' },
    { id: 'F13', frames: ['file:///Q::1:2'], origin: 'unavailable' }
  ],
  // N：五轮审核段校验向量（原始段校验与重复分隔裁决——中段空段 // 一律
  // unavailable（主控裁决 2026-12-03：与 UNC 空段族及保守拒绝原则一致）；
  // URL 点段规范化吞掉的编码段（%2F/%5c/%2e%2e/%00+..）拒；query/fragment
  // 编码不参与身份、解码恰一次为正对照）
  N: [
    { id: 'N04', frames: ['/home/suite/node_modules//playwright/client.js:9:3'], origin: 'unavailable' },
    { id: 'N05', frames: ['file://stage-host/work/node_modules//playwright/client.js:9:3'], origin: 'unavailable' },
    { id: 'N09', frames: ['file:///work/suite.mjs?sentinel=%2F#%00:9:3'], origin: 'test' },
    { id: 'N10', frames: ['file:///work/node_modules/playwright/%2F/../client.js:9:3'], origin: 'unavailable' },
    { id: 'N11', frames: ['file://stage-host/work/node_modules/playwright/%5c/%2e%2e/client.js:9:3'], origin: 'unavailable' },
    { id: 'N12', frames: ['file:///work/%00/../suite.mjs:9:3'], origin: 'unavailable' },
    { id: 'N13', frames: ['file:///work/%252F-suite.mjs:9:3'], origin: 'test' }
  ]
}
