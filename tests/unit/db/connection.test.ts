import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { DB_PRAGMAS, openDatabase, readPragma, type SqliteDb } from '../../../src/main/db/connection'

describe('db/connection —— SQLite 连接与 pragma', () => {
  it('打开内存库不抛错', () => {
    expect(() => openDatabase(':memory:')).not.toThrow()
  })

  it('外键 pragma 生效（foreign_keys = 1）', () => {
    const db = openDatabase(':memory:')
    expect(readPragma(db, 'foreign_keys')).toBe(1)
    db.close()
  })

  it('WAL 生效（临时文件库，内存库 journal 恒为 memory 不适用）', () => {
    const dbPath = join(tmpdir(), `synapse-wal-${process.pid}-${Date.now()}.db`)
    const db = openDatabase(dbPath)
    expect(String(readPragma(db, 'journal_mode')).toLowerCase()).toBe('wal')
    db.close()
    for (const suffix of ['', '-wal', '-shm']) {
      rmSync(dbPath + suffix, { force: true })
    }
  })

  it('坏库初始化失败时先关闭连接，再抛出原始 SQLITE_NOTADB 错误', () => {
    const dir = mkdtempSync(join(tmpdir(), 'synapse-bad-db-'))
    const dbPath = join(dir, 'synapse.db')
    // F-DBOPEN-01：只观察真实 pragma 的接收者，Linux 上能删除文件不代表连接已关闭。
    const pragma = vi.spyOn(Database.prototype, 'pragma')
    let db: SqliteDb | undefined
    try {
      writeFileSync(dbPath, 'not-a-database')
      let failure: unknown
      try {
        db = openDatabase(dbPath)
      } catch (error) {
        failure = error
        db = pragma.mock.contexts[0] as SqliteDb | undefined
      }
      expect(failure).toMatchObject({ code: 'SQLITE_NOTADB' })
      expect(failure).toBe(pragma.mock.results.at(-1)?.value)
      expect(db?.open).toBe(false)
    } finally {
      pragma.mockRestore()
      if (db?.open) db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('DB_PRAGMAS 覆盖关键安全/性能项', () => {
    expect(DB_PRAGMAS).toContain('foreign_keys = ON')
    expect(DB_PRAGMAS).toContain('journal_mode = WAL')
    expect(DB_PRAGMAS).toContain('busy_timeout = 5000')
  })

  it('busy_timeout 生效（外部工具持锁时写操作短暂等待而非立即 BUSY）', () => {
    const db = openDatabase(':memory:')
    expect(readPragma(db, 'busy_timeout')).toBe(5000)
    db.close()
  })
})
