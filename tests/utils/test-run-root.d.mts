/**
 * [F-TESTSYS-01 T1 首片·返工] tests/utils/test-run-root.mjs 的类型垫片（唯一对应：
 * 同名 .mjs 是实现单源；本件只声明形状，无运行时代码）。回收策略/校准门的类型=
 * test-run-root-reclaim.d.mts。消费方=仓内 strict typecheck 覆盖的 tests 下全部
 * *.ts（单测/链测）；plain node 消费方（runner/叶子）直接载 .mjs，不经本件。
 * 字段形状变更须同批改本件与 .mjs（注释即契约）。
 */

export const ROUND_SCHEMA: 'synapse-t1-round/1'
export const WORKER_REPORT_SCHEMA: 'synapse-t1-worker-report/1'
export const LEAF_REPORT_SCHEMA: 'synapse-t1-leaf-report/1'
export const CLI_OBSERVED_SCHEMA: 'synapse-t1-cli-observed/1'
export const WORKER_OBSERVED_SCHEMA: 'synapse-t1-worker-observed/1'
export const RECLAIM_RECORD_SCHEMA: 'synapse-t1-reclaim-record/1'
export const RUN_RESULT_SCHEMA: 'synapse-t1-run-result/1'
export const RECEIPT_FILE: 'round-receipt.json'
export const ROUND_TOPOLOGY: 'host>cli>worker>leaf'
export const ROOT_PREFIX: 't1run-'
export const POSIX_TMP_BYTES_MAX: 67
export const TMPFS_MAGIC: 0x01021994
export const KNOWN_PHYSICAL_MAGICS: number[]
export const UNCALIBRATED_FLOOR_BYTES: number
export const DEFAULT_ROUND_PARENTS: string[]

/** nonce 形态正则（32 hex；回收准入复用） */
export const NONCE_RE: RegExp

export interface ProcessIdentity {
  pid: number
  starttime: number
  bootId: string
}

export interface FileIdentity {
  path: string
  real: string
  dev: number
  ino: number
  mode: number
  uid: number | null
}

export interface RoundBudget {
  freeBytes: number
  floorBytes: number
  /** 下限来源如实落盘：校准记录=calibrated；未校准保守值=uncalibrated */
  floorSource: 'calibrated' | 'uncalibrated'
  fsType: number
  calibrated: boolean
  checkedAt: string
  parent: string
}

/** 轮内证据工件路径（runner 预决，子进程只按 env 引用，不自创路径） */
export interface RoundArtifacts {
  cliObserved: string
  workerObserved: string
  workerReport: string
  leafReport: string
  leafProof: string
  cliStdoutLog: string
  cliStderrLog: string
}

export interface RoundRoot {
  runId: string
  nonce: string
  topology: string
  createdAt: string
  home: string
  host: ProcessIdentity
  root: FileIdentity
  tmp: FileIdentity
  xdg: FileIdentity
  /** 创建时打开的根目录 fd——回收/自清时锚 dev/ino；reclaimRound 内部负责关闭 */
  fd: number
  receiptPath: string
  budget: RoundBudget
  toolchain: { node: string; playwright: string }
  artifacts: RoundArtifacts
}

export interface StatfsLike {
  type: number
  bsize: number
  bavail: number
}

export interface SelectDeps {
  statfs?: (p: string) => StatfsLike
  floorBytes?: number
  floorSource?: 'calibrated' | 'uncalibrated'
}

export type SelectResult =
  | { ok: true; parent: string; budget: RoundBudget }
  | { ok: false; reason: string }

/** 有界删除原语结果（中止即 {ok:false}；部分删除由调用方如实上报） */
export type RemoveTreeResult = { ok: true } | { ok: false; reason: string }

/** 已核身份形态（dev/ino 对，供 fd 绑定删除逐层对账） */
export interface VerifiedIdentity {
  dev: number
  ino: number
}

export interface CreateDeps {
  statfs?: (p: string) => StatfsLike
  writeReceiptFile?: (p: string, data: unknown) => { ok: boolean; reason?: string }
  /** [返工] 打开创建时根目录 fd 的注入缝——打开失败=身份不明=禁止 rm 自清 */
  openRoot?: (p: string) => number
  /** [返工 r2] 自清/删除统一走 fd 绑定有界删除（默认 removeTreeVerified；测试可注入） */
  removeTree?: (rootPath: string, rootFd: number, expected: VerifiedIdentity) => RemoveTreeResult
}

export type CreateResult =
  | { ok: true; round: RoundRoot }
  | { ok: false; phase: 'guard' | 'select' | 'plan' | 'create' | 'slots' | 'receipt'; reason: string; retainedPath?: string }

export function selectRoundParent(candidates: string[], deps?: SelectDeps): SelectResult
export function createRoundRoot(input: {
  parent: string
  floorBytes?: number
  floorSource?: 'calibrated' | 'uncalibrated'
  toolchain?: { node: string; playwright: string }
  deps?: CreateDeps
}): CreateResult
export function byteLengthUtf8(s: string): number
export function assertShortRoundPaths(paths: { root: string; tmp: string; xdg: string }): { ok: true } | { ok: false; reason: string }
export function readProcessIdentity(pid?: number): ProcessIdentity | null
export function fileIdentity(p: string): FileIdentity | null
export function writeJsonExclusive(p: string, data: unknown): { ok: true } | { ok: false; reason: string }
export function readJsonStrict(p: string): { ok: true; data: unknown } | { ok: false; reason: string }
export function updateReceiptCliExit(
  round: RoundRoot,
  exit: { pid: number; code: number | null; signal: string | null; argv: string[] }
): { ok: true } | { ok: false; reason: string }
export function removeTreeVerified(
  rootPath: string,
  rootFd: number,
  expected: VerifiedIdentity,
  /** [返工 r3] 创建记录在案的子目录身份（relPath→dev/ino）；下降时逐层对账 */
  knownDirs?: Record<string, VerifiedIdentity>,
  /** [返工 r4] 仅测试注入缝：每层枚举后回调（生产调用方不传） */
  onLevel?: (dirPath: string, relPath: string) => void
): RemoveTreeResult
