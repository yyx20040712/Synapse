/**
 * reader 与总评权威重读共享单飞身份（F-UNDOHIST-02 第二批）。
 */
export interface ReconcileInflightTable {
  has(id: string): boolean
  mark(id: string): void
  release(id: string): void
  markDirty(id: string): void
  takeDirty(id: string): boolean
}

export function createReconcileInflightTable(): ReconcileInflightTable {
  const inflight = new Set<string>()
  const dirty = new Set<string>()
  return {
    has: (id) => inflight.has(id),
    mark: (id) => inflight.add(id),
    release: (id) => inflight.delete(id),
    markDirty: (id) => dirty.add(id),
    takeDirty: (id) => dirty.delete(id)
  }
}
