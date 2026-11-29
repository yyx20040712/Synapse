/** 脉络页挂载边界；隔离命令准入读取该边界，避免页面离场后后台派发。 */
let mountedCount = 0

export function lineagePageMounted(): void {
  mountedCount += 1
}

export function lineagePageUnmounted(): void {
  mountedCount = Math.max(0, mountedCount - 1)
}

export function isLineagePageMounted(): boolean {
  return mountedCount > 0
}
