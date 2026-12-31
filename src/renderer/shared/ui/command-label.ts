/** 同一图标命令只声明一次名称；另有快捷键或后果说明的提示由调用方补充。 */
export function commandLabel(name: string) {
  return { title: name, 'aria-label': name }
}

export const HISTORY_NAME = { undo: '撤销', redo: '重做' } as const
