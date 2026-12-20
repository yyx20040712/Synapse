/** 只有本次同步发布的库、图事件可以切视图。旧事件对象或同名广播不是新的进入请求。 */
const publishing = new Set<Event>()

export function publishFolderView(name: string): void {
  const event = new CustomEvent(name)
  publishing.add(event)
  try {
    window.dispatchEvent(event)
  } finally {
    publishing.delete(event)
  }
}

export function isFolderViewEvent(event: Event): boolean {
  return publishing.has(event)
}
