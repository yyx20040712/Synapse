/**
 * [B4-A R2 §11.1] 课题目录按需打开的新建行，受控输入+提交/取消键。
 *
 * ── 行为层 ──
 * - 名称输入+「创建并切换」（submitCreate 既有校验链在父件）；空名/纯空白=
 *   父件 no-op 提示；[F-UIRES-02 R3] Enter=创建并切换，Esc=清空并关闭。
 *   组词期间不处理（shared/inline-keys 键面单源）。
 *
 * ── 接口层 ──
 * - export function WorkspaceCreateRow(props: { name; onNameChange;
 *     onSubmit; onClear })
 */
import { WORKSPACE_NAME_MAX } from '@shared/ipc/schemas'
import { inlineKeyDown } from '../../shared/inline-keys'

export function WorkspaceCreateRow(props: {
  name: string
  onNameChange(v: string): void
  onSubmit(): void
  onClear(): void
}): JSX.Element {
  const { name, onNameChange, onSubmit, onClear } = props
  return (
    <div className="ws-new-row">
      <input
        aria-label="新课题名称"
        maxLength={WORKSPACE_NAME_MAX}
        value={name}
        onChange={(e) => onNameChange(e.target.value)}
        // [F-UIRES-02 R3] Enter=创建并切换（submitCreate 既有校验链）；
        // Esc=清空并关闭，无失焦提交
        onKeyDown={(e) =>
          inlineKeyDown(
            e,
            () => onSubmit(),
            () => onClear(),
            () => undefined
          )
        }
      />
      <button type="button" className="ws-create" onClick={() => onSubmit()}>
        创建并切换
      </button>
    </div>
  )
}
