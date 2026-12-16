/** [W6] 定稿凭证夹具：每次成功递增版本，课题和会话代须由各宿主明确提供。 */
export function installGateBridge(workspaceId: string, generation: string): void {
  let version = 0
  const snapOf = (v: number) =>
    ({ status: 'active', generation, version: v, past: [], future: [], currentGeneration: generation, currentVersion: v })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId, acknowledgedRequestId: 0, snapshot: snapOf(version) } }),
    submit: async () => {
      version += 1
      return { ok: true as const, data: { generation, requestId: 1, status: 'committed', committedVersion: version, currentGeneration: generation, currentVersion: version } }
    },
    snapshot: async () => ({ ok: true as const, data: snapOf(version) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}
