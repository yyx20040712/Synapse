/**
 * TagEditor：已挂接 chip、三路新建/挂接提交与前缀建议。
 * - Enter/blur/「添加」共用 createAndAttach；空白、busy、IME 组词中不提交。
 *   建议与操作按钮在 mousedown 阻止焦点转移，避免 blur 双提交（INV-85）。
 * - createAndAttach 失败保留 input 供显式重试；建议挂接成败均清空检索前缀。
 * - [T6.3 增强与离夹] 各写在途经 observePreparingWrite 登记、组词/残留失败
 *   输入经 useTagPendingInput 登记——重试或清空前选夹/切课题就地出确认。
 * - 写后由 finishWrite 按实际写入刷新 tags.store：upsert 成功即视为已写入，
 *   即使 attach 失败也刷新孤儿标签；仅完整成功才调用 onChanged。
 * - 列表刷新失败沿用 store 的列表型错误合同，不改报为标签写入失败。
 * - chip 颜色与前缀建议均读取当前 folderId 的 store 分桶。
 */
import { commandLabel } from '../../shared/ui/command-label'
import { useEffect, useRef, useState } from 'react'
import { TAG_NAME_MAX } from '@shared/models/tag'
import { api, unwrap, ApiClientError } from '../../api/client'
import { ICON_PLUS, ICON_X } from '../../shared/icons'
import { observePreparingWrite } from '../../shared/navigation-input'
import { showToast } from '../../shared/ui/Toast'
import { tagColorStyle } from '../../shared/ui-constants'
import { useComposingCommit } from '../../shared/inline-keys'
import { useTagPendingInput } from './use-tag-pending-input'
import { useTagsStore, EMPTY_TAGS, TAG_OP_FAILED } from './tags.store'

export function TagEditor(props: {
  paperId: string
  folderId: string
  tags: Array<{ id: string; name: string }>
  onChanged: () => void
}): JSX.Element {
  const { paperId, folderId, tags, onChanged } = props
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  // busy/composing 的同步镜像（ref）：blur 与 Enter 可能落在同一批事件窗，
  // state 尚未重渲染——ref 保证互斥守卫同步生效（S8 双击同型）；
  // composing 镜像+序 B 补提交=F-UIRES-02 shared/inline-keys 单源（三拷贝合一）
  const busyRef = useRef(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const composing = useComposingCommit(inputRef, () => void createAndAttach())
  // [T6.3 增强与离夹] 组词/残留失败输入登记离夹检查
  const residualRef = useTagPendingInput(inputRef, composing.composingRef)
  // [F-DBCAMP-01 DB-4 / R1] 域分桶消费：本组件域=folderId（缺桶=稳定空数组）
  const allTags = useTagsStore((s) => s.tagsByFolder[folderId] ?? EMPTY_TAGS)
  const refreshTags = useTagsStore((s) => s.refresh)
  const listError = useTagsStore((s) => s.errorByFolder[folderId] ?? null)

  // 建议数据源：挂载即拉；列表型失败经 store.error 暴露，在此 toast（建议区退空可用）。
  // 迁移守卫：挂载时已残留的旧失败不重播（本次挂载已触发新 refresh，结果以新为准），
  // 仅"挂载期间 null→失败"的转变才 toast
  useEffect(() => {
    void refreshTags(folderId)
  }, [refreshTags, folderId])
  const seenError = useRef(listError)
  useEffect(() => {
    if (listError !== seenError.current) {
      seenError.current = listError
      if (listError !== null) {
        showToast(`标签列表刷新失败：${listError}`, 'error')
      }
    }
  }, [listError])

  /** 写后统一收尾：只有已知写入才刷新；只有完整成功才通知父组件。 */
  async function finishWrite(result: { wrote: boolean; succeeded: boolean; clearInput: boolean }): Promise<void> {
    if (result.clearInput) setInput('')
    try {
      if (result.succeeded) onChanged()
      if (result.wrote) await refreshTags(folderId)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  /** 挂接已有标签（建议点击路径）；成败均清空 input——检索前缀非载荷，
   * 残留会被 blur 路误建独立标签（k1-B1/d1'-W2；语义分立见 INV-85⑤） */
  async function attachExisting(tagId: string): Promise<void> {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    let wrote = false
    try {
      // [T6.3] 挂接在途登记离夹检查（R14 即时写）
      await observePreparingWrite(unwrap(api.tags.attach({ paperId, tagId })))
      wrote = true
    } catch (e) {
      showToast(e instanceof ApiClientError ? e.message : TAG_OP_FAILED, 'error')
    } finally {
      await finishWrite({ wrote, succeeded: wrote, clearInput: true })
    }
  }

  /** 三路共用：新建（或复用同名）并挂接；失败 input 保留=显式重试路径。
   *  名值取 DOM 当前值（序 B 下 state 滞后于定案文本——d1'-W1/INV-85⑥） */
  async function createAndAttach(): Promise<void> {
    const name = (inputRef.current?.value ?? input).trim()
    if (name === '' || busyRef.current) return
    if (tags.some((t) => t.name === name)) {
      showToast(`标签「${name}」已挂接`, 'info')
      setInput('')
      return
    }
    busyRef.current = true
    setBusy(true)
    let wrote = false
    let attached = false
    try {
      // [T6.3] 创建与挂接两笔在途各自登记离夹检查——创建至挂接之间不换夹
      const tag = await observePreparingWrite(unwrap(api.tags.upsert({ folderId, name })))
      wrote = true
      await observePreparingWrite(unwrap(api.tags.attach({ paperId, tagId: tag.id })))
      attached = true
    } catch (e) {
      showToast(e instanceof ApiClientError ? e.message : TAG_OP_FAILED, 'error')
    } finally {
      // [T6.3] 失败保留的输入在重试/主动清空前计入离夹在途（宿主卸载即散）
      residualRef.current = !attached
      await finishWrite({ wrote, succeeded: attached, clearInput: attached })
    }
  }

  /** ×：移除挂接（不动标签本身——merge/delete 入口已随 TagFilter 退役挂账
   *  F-TAGS-02；TagDropdown 行「编辑」钮=改名/颜色唯一入口，右键已退役） */
  async function removeTag(tagId: string): Promise<void> {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    let wrote = false
    try {
      // [T6.3] 移除挂接在途登记离夹检查（R14 即时写）
      await observePreparingWrite(unwrap(api.tags.detach({ paperId, tagId })))
      wrote = true
    } catch (e) {
      showToast(e instanceof ApiClientError ? e.message : TAG_OP_FAILED, 'error')
    } finally {
      await finishWrite({ wrote, succeeded: wrote, clearInput: false })
    }
  }

  const attachedIds = new Set(tags.map((t) => t.id))
  const suggestions = allTags
    .filter((t) => !attachedIds.has(t.id) && t.name.startsWith(input.trim()) && input.trim() !== '')
    .slice(0, 5)
  // chip 着色查表：store 同 id 行的 color（INV-86 三面同源；store 未含=null 默认）
  const colorById = new Map(allTags.map((t) => [t.id, t.color]))

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1" aria-label="已挂接标签">
        {tags.length === 0 && (
          <span className="text-xs" style={{ color: 'var(--text-dim)' }}>
            暂无标签
          </span>
        )}
        {tags.map((t) => {
          const colorStyle = tagColorStyle(colorById.get(t.id) ?? null)
          // [F-UIRES-02 批 B R3] chip × 字符→ICON_X（title/aria-label 同源保活）
          const removeLabel = `移除标签 ${t.name}`
          return (
            <span
              key={t.id}
              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
              style={colorStyle ?? { borderColor: 'var(--border)', background: 'var(--accent-soft)' }}
            >
              {t.name}
              <button
                type="button"
                aria-label={removeLabel}
                title={removeLabel}
                className="syn-icon-btn"
                disabled={busy}
                style={{ color: 'var(--text-dim)' }}
                // mousedown 阻焦点转移：残留文本点 × 的同手势竞逐解（d1'-W3/INV-85④）
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void removeTag(t.id)}
              >
                {ICON_X}
              </button>
            </span>
          )
        })}
      </div>
      <div className="flex items-center gap-1">
        <input
          ref={inputRef}
          aria-label="新增标签"
          maxLength={TAG_NAME_MAX}
          className="min-w-0 flex-1 rounded border px-2 py-1 text-xs disabled:opacity-50"
          style={{ borderColor: 'var(--border)', background: 'var(--panel)' }}
          value={input}
          disabled={busy}
          onChange={(e) => setInput(e.target.value)}
          onCompositionStart={composing.onCompositionStart}
          onCompositionEnd={composing.onCompositionEnd}
          onKeyDown={(e) => {
            // IME 组词确认回车不提交（React onKeyDown 的 e.key 组词期=Process/
            // 原键，需以 nativeEvent.isComposing 判定——AnnotationEditor 范式）
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') void createAndAttach()
          }}
          onBlur={() => {
            // 失焦提交：busy/组词中不提交；组词拒绝分支复位 ref
            // （compositionend 漏发防悬空哑化——k1'-N2/INV-85⑥）
            if (composing.composingRef.current) {
              composing.composingRef.current = false
              return
            }
            if (busyRef.current) return
            void createAndAttach()
          }}
        />
        {/* [F-UIRES-02 批 B R8] 「添加」文字钮→ICON_PLUS（aria-label 受锁锚+title 同源） */}
        <button
          type="button"
          {...commandLabel('添加标签')}
          className="syn-icon-btn rounded border px-2 py-1 text-xs disabled:opacity-50"
          style={{ borderColor: 'var(--border)' }}
          disabled={busy}
          // mousedown 阻焦点转移：不触发输入框 blur——click 单路提交（三路互斥
          // 确定性解；建议按钮同款）；组词期点击不提交（与 Enter/blur 同守卫）
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (composing.composingRef.current) return
            void createAndAttach()
          }}
        >
          {ICON_PLUS}
        </button>
      </div>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1" aria-label="标签建议">
          {suggestions.map((t) => (
            <button
              key={t.id}
              type="button"
              className="rounded border px-2 py-0.5 text-xs disabled:opacity-50"
              style={{ borderColor: 'var(--border)' }}
              disabled={busy}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void attachExisting(t.id)}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
