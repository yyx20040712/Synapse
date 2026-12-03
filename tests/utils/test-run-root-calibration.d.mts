/**
 * [F-TESTSYS-01 T1 首片·返工 r4] tests/utils/test-run-root-calibration.mjs 的类型
 * 垫片（唯一对应：同名 .mjs 是校准单源）。回收侧消费=calibrationCovers；
 * runner/链测消费=loadCalibration/defaultCalibrationPath。
 */

export const CALIBRATION_SCHEMA: 'synapse-t1-calibration/1'
/** 校准留量倍数单源：floorBytes === peakBytes × CALIBRATION_MARGIN */
export const CALIBRATION_MARGIN: 100

/** 校准记录（显式固定只保留路径下的 0600 常规文件；fixture 原件实测锚定） */
export interface CalibrationRecord {
  schema: string
  calibratedAt: string
  /** 校准覆盖的轮根父目录（替换/错位校准在此拒） */
  parent: string
  /** 校准时的候选区文件系统魔数 */
  fsType: number
  /** 实测单轮峰值字节数（真实用量=fixture 原件实测最大，不以 statfs 空闲值冒充） */
  peakBytes: number
  /** 下限=峰值×CALIBRATION_MARGIN（≥peakBytes） */
  floorBytes: number
  node: string
  playwright: string
  /** 作用范围说明（实测口径与留量理由） */
  scope: string
  /** fixture 原件目录（实测字节锚定；loader 逐项实测对账） */
  fixtureDir: string
  /** 实测轮清单（bytes=逐文件字节求和实测值；peak=max） */
  rounds: Array<{ runId: string; bytes: number }>
}

/** 缺省校准路径：~/.cache/synapse-test-rounds/calibration/rounds-calibration.json */
export function defaultCalibrationDir(): string
export function defaultCalibrationPath(): string

export type CalibrationLoad =
  | { ok: true; calibration: CalibrationRecord }
  | { ok: false; reason: string }

export function loadCalibration(path: string): CalibrationLoad

export type CalibrationCoverage = { ok: true } | { ok: false; reasons: string[] }

/** [返工 r4] 校准覆盖判定（双源）：创建快照 roundBudget 与回执 budget 五字段逐一
 * 等同＋createdAt 双源一致＋任何 calibrated:false 不删＋记录 parent/fsType/
 * floorBytes 与创建事实等同＋非迟到。 */
export function calibrationCovers(
  calibration: CalibrationRecord,
  receipt: Record<string, unknown>,
  /** 创建内存快照（不可伪造源）：budget 五字段＋createdAt 双源锚 */
  round: { budget: Record<string, unknown>; createdAt: string }
): CalibrationCoverage
