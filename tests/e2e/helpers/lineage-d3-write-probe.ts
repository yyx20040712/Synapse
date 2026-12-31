/**
 * D3 真窗主连接写探针：包装 main 世界 better-sqlite3 Statement.run，登记实际连接。
 * 每次拒绝前后直接在各连接读取 total_changes；业务表写语句另记 SQL 与同连接增量。
 * 只观察，不改 SQL、参数、回执或产品全局；独立 app 关闭后探针随进程销毁。
 */
import type { ElectronApplication } from '@playwright/test'

interface ProbeDb {
  name: string
  prepare(sql: string): { get(): { c: number } }
}

interface ProbeStatement {
  database: ProbeDb
  source: string
}

type Run = (this: ProbeStatement, ...args: unknown[]) => unknown

interface WriteRecord {
  db: string
  sql: string
  before: number
  after: number
}

interface ProbeState {
  dbs: Map<string, ProbeDb>
  writes: WriteRecord[]
  originalRun: Run
}

export interface D3WriteWitness {
  totals: Array<{ db: string; changes: number }>
  writes: WriteRecord[]
}

export async function installD3WriteProbe(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp }) => {
    const g = globalThis as unknown as { __d3WriteProbe?: ProbeState }
    if (g.__d3WriteProbe !== undefined) throw new Error('D3 写探针重复安装')
    // Playwright 注入上下文不继承入口模块的局部 require；仅在 main 经 Node 内建
    // module/path 显式建 loader，以 app 路径为基址解析同一 better-sqlite3 包。
    const { createRequire } = process.getBuiltinModule('module')
    const { join } = process.getBuiltinModule('path')
    const nativeRequire = createRequire(join(electronApp.getAppPath(), 'package.json'))
    const Database = nativeRequire('better-sqlite3') as {
      new(filename: string): { prepare(sql: string): ProbeStatement; close(): void }
    }
    // v13 不导出 Database.Statement；从真实语句取得跨连接共享的原型。实测安装前
    // 已预编译语句亦走此原型，且临时库关闭后包装仍有效（仓外 d3-better-sqlite13-*）。
    const memory = new Database(':memory:')
    const statementPrototype = Object.getPrototypeOf(memory.prepare('SELECT 1')) as { run: Run }
    const originalRun = statementPrototype.run
    memory.close()
    const state: ProbeState = { dbs: new Map(), writes: [], originalRun }
    const changes = (db: ProbeDb): number => db.prepare('SELECT total_changes() AS c').get().c
    statementPrototype.run = function (this: ProbeStatement, ...args: unknown[]): unknown {
      const db = this.database
      state.dbs.set(db.name, db)
      const business = /^\s*(?:INSERT|UPDATE|DELETE|REPLACE)\b/i.test(this.source) &&
        /(?:lineage_nodes|lineage_edges|deletion_events)/.test(this.source)
      const before = business ? changes(db) : 0
      try {
        return originalRun.apply(this, args)
      } finally {
        if (business) {
          const after = changes(db)
          state.writes.push({ db: db.name, sql: this.source, before, after })
        }
      }
    }
    g.__d3WriteProbe = state
  })
}

export async function readD3WriteProbe(app: ElectronApplication): Promise<D3WriteWitness> {
  return app.evaluate(() => {
    const state = (globalThis as unknown as { __d3WriteProbe?: ProbeState }).__d3WriteProbe
    if (state === undefined) throw new Error('D3 写探针未安装')
    return {
      totals: Array.from(state.dbs.entries(), ([db, handle]) => ({
        db, changes: handle.prepare('SELECT total_changes() AS c').get().c
      })).sort((a, b) => a.db.localeCompare(b.db)),
      writes: state.writes.map((w) => ({ ...w }))
    }
  })
}
