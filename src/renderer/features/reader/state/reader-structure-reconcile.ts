/**
 * reader 结构事件权威和解（F-UNDOHIST-02 第二批）。
 * 事件沿先推进全局 readerAuthorityEpoch；每 paper 合并权威 annotations/notes
 * 重读。不清 H/R，不新建第二套历史，pending 输入由 authority 读分支保持。
 */
import { api, unwrap, ApiClientError } from '../../../api/client'
import { currentReaderHistoryBackend, bumpReaderAuthorityEpoch, currentReaderAuthorityEpoch } from '../../../shared/history/reader-history-backend'
import { useReaderStore, type TabState } from './reader.store'
import { beginNotesAuthorityRead, finishNoteAuthorityRead, loadAuthoritativeNote } from '../../notes/notes-authoritative-load'
import { createReconcileInflightTable } from '../../../shared/history/reader-structure-reconcile'
import { invalidateAnnotationDraftsForStructure } from '../interact/annotation-draft-registry'

let epoch = 0
const paperSequences = new Map<string, number>()
let paperInflight = createReconcileInflightTable()
let cycle: Promise<void> = Promise.resolve()

export function readerAuthorityEpoch(): number {
  return epoch
}

function admitPaper(paperId: string, atEpoch: number, seq: number): boolean {
  const store = useReaderStore.getState()
  return (
    currentReaderHistoryBackend() !== 'off' &&
    readerAuthorityEpoch() === atEpoch &&
    paperSequences.get(paperId) === seq &&
    store.tabs[paperId] !== undefined
  )
}

async function reconcilePaper(paperId: string, atEpoch: number): Promise<void> {
  const seq = (paperSequences.get(paperId) ?? 0) + 1
  paperSequences.set(paperId, seq)
  try {
    const annotations = await unwrap(api.reader.listAnnotations({ paperId }))
    if (!admitPaper(paperId, atEpoch, seq)) return
    const { tabs } = useReaderStore.getState()
    const tab = tabs[paperId]
    if (tab === undefined) return
    const patch: Partial<TabState> = { annotations }
    useReaderStore.setState({ tabs: { ...tabs, [paperId]: { ...tab, ...patch } } })
    await loadAuthoritativeNote(paperId)
  } catch (e) {
    if (!admitPaper(paperId, atEpoch, seq)) return
    throw e instanceof ApiClientError ? e : new Error('reader 权威重读失败')
  } finally {
    // tab 先关闭时 annotations 请求仍要释放冻结；旧终态只能清自己的代际。
    finishNoteAuthorityRead(paperId, atEpoch)
  }
}

async function enqueueReconcileCycle(atEpoch: number, papers: readonly string[]): Promise<void> {
  const runBatch = async (): Promise<void> => {
    await Promise.all(papers.map(async (paperId) => {
      if (paperInflight.has(paperId)) {
        paperInflight.markDirty(paperId)
        return
      }
      const flight = reconcilePaper(paperId, atEpoch).finally(() => {
        paperInflight.release(paperId)
      })
      paperInflight.mark(paperId)
      await flight
      if (paperInflight.takeDirty(paperId)) await reconcilePaper(paperId, atEpoch)
    }))
  }
  const thisCycle = cycle.then(runBatch, runBatch)
  cycle = thisCycle.catch(() => undefined)
  return thisCycle
}

export async function reconcileReaderStructure(): Promise<void> {
  invalidateAnnotationDraftsForStructure()
  epoch = bumpReaderAuthorityEpoch()
  const atEpoch = currentReaderAuthorityEpoch()
  const papers = [...new Set([...useReaderStore.getState().order, ...Object.keys(useReaderStore.getState().tabs)])]
  beginNotesAuthorityRead(papers, atEpoch)
  await enqueueReconcileCycle(atEpoch, papers)
}

export function resetReaderStructureReconcileForTests(): void {
  epoch = 0
  paperSequences.clear()
  paperInflight = createReconcileInflightTable()
  cycle = Promise.resolve()
}
