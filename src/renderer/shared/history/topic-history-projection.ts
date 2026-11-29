/**
 * W1 课题历史只读投影。当前课题的组合入口显式绑定代际，常规读和通知
 * 仅在该代内推进。请求确认水位独立于历史版本。
 */
import type {
  TopicHistoryEvent,
  TopicHistoryRequestSnapshot,
  TopicHistorySnapshot,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'

type ProjectionSource = 'generation' | 'gap' | 'response'

const TERMINAL_RESPONSE_STATUSES = new Set([
  'committed',
  'no_change',
  'rejected',
  'failed',
  'cancelled'
])

export class TopicHistoryProjection {
  private applied: TopicHistorySnapshot | null = null
  private terminalResponses = new Map<number, TopicHistoryRequestSnapshot>()
  private localAcknowledged = 0
  private resyncListener: ((source: ProjectionSource) => void) | null = null

  get snapshot(): TopicHistorySnapshot | null {
    return this.applied
  }

  setResyncNeeded(listener: (source: ProjectionSource) => void): void {
    this.resyncListener = listener
  }

  refresh(snapshot: TopicHistorySnapshot): void {
    if (snapshot.status !== 'active') return
    if (!this.applied) {
      this.rebind(snapshot)
      return
    }
    if (snapshot.generation !== this.applied.generation) return
    if (snapshot.version >= this.applied.version) this.applied = snapshot
  }

  rebind(snapshot: TopicHistorySnapshot): void {
    if (snapshot.status !== 'active') return
    if (snapshot.generation === this.applied?.generation) {
      this.refresh(snapshot)
      return
    }
    this.terminalResponses.clear()
    this.localAcknowledged = 0
    this.applied = snapshot
  }

  applyEvent(event: TopicHistoryEvent): void {
    const current = this.applied
    if (!current || event.generation !== current.generation) return
    if (event.version <= current.version) return
    if (event.version !== current.version + 1) {
      this.resyncListener?.('gap')
      return
    }
    this.applied = {
      status: 'active',
      generation: event.generation,
      version: event.version,
      past: event.past,
      future: event.future,
      currentGeneration: event.generation,
      currentVersion: event.version
    }
  }

  observeResponse(response: TopicHistoryRequestSnapshot): void {
    const current = this.applied
    if (!current || response.generation !== current.generation) return
    if (response.currentGeneration !== current.generation) {
      this.resyncListener?.('generation')
      return
    }
    if (
      !response.unrecorded &&
      response.requestId > this.localAcknowledged &&
      TERMINAL_RESPONSE_STATUSES.has(response.status)
    ) {
      this.terminalResponses.set(response.requestId, response)
    }
    if (response.currentVersion > current.version) this.resyncListener?.('response')
  }

  queryRequest(requestId: number): TopicHistoryRequestSnapshot {
    const response = this.terminalResponses.get(requestId)
    if (response) return response
    return {
      requestId,
      generation: this.applied?.generation ?? '',
      currentGeneration: this.applied?.generation ?? '',
      currentVersion: this.applied?.version ?? 0,
      status: requestId <= this.localAcknowledged ? 'stale' : 'unknown'
    }
  }

  /** 已观察终态构成的最大连续请求号；缺口或 unrecorded 前缀不存在时为 null。 */
  continuousAcknowledgementRequestId(): number | null {
    if (this.applied === null) return null
    let target = this.localAcknowledged
    while (this.terminalResponses.has(target + 1)) target += 1
    return target > this.localAcknowledged ? target : null
  }

  acknowledgeThrough(requestId: number): boolean {
    if (!this.applied || !Number.isSafeInteger(requestId) || requestId < 0) return false
    if (requestId <= this.localAcknowledged) return true
    for (let id = this.localAcknowledged + 1; id <= requestId; id += 1) {
      if (!this.terminalResponses.has(id)) return false
    }
    for (let id = this.localAcknowledged + 1; id <= requestId; id += 1) {
      this.terminalResponses.delete(id)
    }
    this.localAcknowledged = requestId
    return true
  }

  nextUndo(): TopicHistoryUnit | null {
    return this.applied?.past.at(-1) ?? null
  }
}
