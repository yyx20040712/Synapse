/**
 * [Task 4-C / V10] 库回读、固定 SQL 触发器与库内写观测（tests-only；C 唯一写者；消费者=本块 spec）。
 * 取证用途：异常退出前后以独立连接读原行、全文、归属与变更基准；失败格在一次性隔离库内用固定
 * SQL 触发器制造真实回滚；重启格用库内写观测覆盖首窗之前的写（目录监测见不到纯库内写）。
 *
 * SQL 纪律（AGENTS：预编译＋参数绑定，禁止字符串拼接）：
 * - 读与核：一律经 liveDbScript（独立子进程，prepare＋位置参数），值只走 `?`。
 * - DDL（触发器、DROP、审计表）不支持绑定：每条都是完整静态字面量、不插值；装后回读 sqlite_master
 *   与同一字面量逐字核对。不是 migration，只装进 B 受护空根 profile 的库。
 * - 回滚触发器的中止条件是 SQL 内的字面量，须与导出的 ROLLBACK_TEXT（用例键入的正文）同值；
 *   armAbortTrigger 装前核对此一致性，两处漂移即拒装。
 *
 * 变更基准：floating_notes 的 repo upsert 在 UPDATE 分支恒写严格更大的 updated_at，行级前后相等即
 * 未经该路径写过；审计表补上一切路径的 UPDATE（含同值重写），两者互为印证。
 */
import { expect } from '@playwright/test'
import { liveDbScript } from '../e2e-env'
import type { GuardedProfile } from './lineage-disk-fixture'

// ── 库回读 ──

export interface NoteRow { id: string; folder_id: string; x: number; y: number; content: string; created_at: string; updated_at: string }

/** 独立子进程 SQLite 连接回读全部笔记行，行序=id */
export async function readNoteRows(profile: string): Promise<NoteRow[]> {
  return (await liveDbScript(profile, 'all', 'SELECT id, folder_id, x, y, content, created_at, updated_at FROM floating_notes ORDER BY id', [])) as NoteRow[]
}
export async function readNoteRow(profile: string, id: string): Promise<NoteRow> {
  const row = (await liveDbScript(profile, 'get', 'SELECT id, folder_id, x, y, content, created_at, updated_at FROM floating_notes WHERE id = ?', [id])) as NoteRow | null
  if (row === null) throw new Error(`笔记行不在库：${id}`)
  return row
}
/** 正式删除留痕：删事件日志（append-only）中该笔记的条数 */
export async function deletionCount(profile: string, id: string): Promise<number> {
  return ((await liveDbScript(profile, 'get', 'SELECT COUNT(*) AS c FROM deletion_events WHERE entity = ? AND id = ?', ['floating_notes', id])) as { c: number }).c
}

// ── 回滚故障：固定 SQL 触发器 ──

/** 回滚格键入的正文；与下方触发器 WHEN 子句里的字面量须同值（装前核对） */
export const ROLLBACK_TEXT = 'T4C 回滚稿正文'
const ABORT_TRIGGER = 't4c_e2e_abort_note_edit'
/** 完整静态 DDL：仅当新正文恰为回滚正文时中止 UPDATE；提交在事务内执行，中止=整笔回滚（终态 failed/rolled-back） */
const ABORT_TRIGGER_SQL = `CREATE TRIGGER t4c_e2e_abort_note_edit
BEFORE UPDATE OF content ON floating_notes
WHEN NEW.content = 'T4C 回滚稿正文'
BEGIN SELECT RAISE(ABORT, 'T4C e2e: 笔记正文写被测试触发器中止'); END`
const ABORT_TRIGGER_DROP_SQL = 'DROP TRIGGER t4c_e2e_abort_note_edit'
/** 触发器 WHEN 子句的前缀（测试侧抽取 SQL 内字面量用） */
const ABORT_WHEN_PREFIX = 'WHEN NEW.content = '

export async function armAbortTrigger(guard: Pick<GuardedProfile, 'profile'>): Promise<void> {
  // 测试侧抽取核对（不是 SQL 拼接）：SQL 内中止条件=单引号包裹的回滚正文，须与本件导出值同值，漂移即拒装
  const whenClause = ABORT_TRIGGER_SQL.split('\n').find((line) => line.startsWith(ABORT_WHEN_PREFIX)) ?? ''
  expect(whenClause.slice(ABORT_WHEN_PREFIX.length + 1, -1), '触发器中止条件与回滚正文同值').toBe(ROLLBACK_TEXT)
  await liveDbScript(guard.profile, 'run', ABORT_TRIGGER_SQL, [])
  expect(await liveDbScript(guard.profile, 'get', 'SELECT sql FROM sqlite_master WHERE type = ? AND name = ?', ['trigger', ABORT_TRIGGER]), '触发器以固定 SQL 在库').toEqual({ sql: ABORT_TRIGGER_SQL })
}
export async function disarmAbortTrigger(guard: Pick<GuardedProfile, 'profile'>): Promise<void> {
  await liveDbScript(guard.profile, 'run', ABORT_TRIGGER_DROP_SQL, [])
  expect(await liveDbScript(guard.profile, 'get', 'SELECT COUNT(*) AS n FROM sqlite_master WHERE type = ? AND name = ?', ['trigger', ABORT_TRIGGER]), '本例触发器已移除').toEqual({ n: 0 })
}

// ── 库写观测：审计表与触发器 ──

/** 每次 UPDATE=[笔记 id、写前正文、写后正文]（同值重写也在列） */
export type NoteAudit = Array<[string, string, string]>
const NOTE_AUDIT_TABLE_SQL = 'CREATE TABLE t4c_note_audit (seq INTEGER PRIMARY KEY, id TEXT NOT NULL, was TEXT NOT NULL, now TEXT NOT NULL)'
const NOTE_AUDIT_TRIGGER_SQL = 'CREATE TRIGGER t4c_note_audit_u BEFORE UPDATE ON floating_notes BEGIN INSERT INTO t4c_note_audit (id, was, now) VALUES (OLD.id, OLD.content, NEW.content); END'

export async function armNoteAudit(guard: Pick<GuardedProfile, 'profile'>): Promise<void> {
  for (const sql of [NOTE_AUDIT_TABLE_SQL, NOTE_AUDIT_TRIGGER_SQL]) await liveDbScript(guard.profile, 'run', sql, [])
  expect(await liveDbScript(guard.profile, 'get', 'SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN (?, ?)', ['t4c_note_audit', 't4c_note_audit_u']), '审计表与触发器在库').toEqual({ n: 2 })
}
export async function readNoteAudit(profile: string): Promise<NoteAudit> {
  const rows = (await liveDbScript(profile, 'all', 'SELECT id, was, now FROM t4c_note_audit ORDER BY seq', [])) as Array<{ id: string; was: string; now: string }>
  return rows.map((r): [string, string, string] => [r.id, r.was, r.now])
}
