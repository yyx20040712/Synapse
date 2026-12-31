/**
 * [T6.3 增强与离夹] TagEditor 残留输入的离夹登记（navigation-input 只读口消费面）。
 * - 组词期按 composing 上报（canLeaveEditor 同款语义——组词中不换页防丢输入）；
 * - 创建失败保留的输入在「重试成功」或「主动清空」前按 pending 上报（R14：
 *   来源仍有失败稿/已接收输入先在来源处理；TagEditor 组件 250 帽拆件）。
 * residual=true 由宿主在创建/挂接失败置位，成功路径复位；清空以输入框现值判。
 */
import { useEffect, useRef } from 'react'
import type { MutableRefObject, RefObject } from 'react'
import { observeNavigationInput } from '../../shared/navigation-input'

export function useTagPendingInput(
  inputRef: RefObject<HTMLInputElement | null>,
  composingRef: MutableRefObject<boolean>
): MutableRefObject<boolean> {
  const residualRef = useRef(false)
  useEffect(
    () =>
      observeNavigationInput(() => {
        if (composingRef.current) return 'composing'
        return residualRef.current && (inputRef.current?.value.trim() ?? '') !== '' ? 'pending' : 'ready'
      }),
    [inputRef, composingRef]
  )
  return residualRef
}
