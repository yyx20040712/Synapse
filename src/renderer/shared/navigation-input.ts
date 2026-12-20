/** [F-FOLDERFLOW-01] 只登记已有编辑宿主的读口，不保存第二份输入或写入结果。 */
type EditorState = 'composing' | 'pending' | 'ready'
const editors = new Set<() => EditorState>()

export function observeNavigationInput(read: () => EditorState): () => void {
  editors.add(read)
  return () => editors.delete(read)
}

export function composingInput(): boolean {
  return [...editors].some((read) => read() === 'composing')
}

export function pendingInput(): boolean {
  return [...editors].some((read) => read() !== 'ready')
}

// 选区、删除和局部和解可能先等待原稿或历史绑定，届时篇链与请求账本尚无记录。
let preparing = 0

export function observePreparingWrite<T>(task: Promise<T>): Promise<T> {
  preparing++
  const release = (): void => { preparing-- }
  void task.then(release, release)
  return task
}

export function hasPreparingWrite(): boolean { return preparing !== 0 }
