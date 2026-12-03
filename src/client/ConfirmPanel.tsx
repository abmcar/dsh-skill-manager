/**
 * Inline confirmation shown in place of a row's action: the message, a
 * confirm button and Cancel. Focus starts on Cancel, and Escape cancels.
 */
import { useId, type ReactNode } from 'react'

/** Shared look of the small row buttons. */
export const ROW_BUTTON = { padding: '2px 10px', font: 'inherit', fontSize: 12 } as const

/** Props of {@link ConfirmPanel}. */
export interface ConfirmPanelProps {
  /** Accessible name of the dialog. */
  readonly title: string
  readonly message: string
  readonly confirmLabel: string
  readonly cancelLabel: string
  readonly onConfirm: () => void
  readonly onCancel: () => void
  /** Move focus to Cancel on mount. Default true; false for a confirmation restored on a remounted row. */
  readonly autoFocus?: boolean
  /** Extra content under the message, such as the list of affected skills. */
  readonly children?: ReactNode
}

/**
 * Render the confirmation.
 * @param props - copy and the two outcomes.
 * @returns an inline `alertdialog`.
 */
export function ConfirmPanel({ title, message, confirmLabel, cancelLabel, onConfirm, onCancel, autoFocus = true, children }: ConfirmPanelProps): ReactNode {
  const messageId = useId()
  return (
    <div
      role="alertdialog"
      aria-label={title}
      aria-describedby={messageId}
      onKeyDown={(event) => { if (event.key === 'Escape') onCancel() }}
      style={{ maxWidth: 360, padding: 8, fontSize: 12, border: '1px solid color-mix(in srgb, currentColor 25%, transparent)', borderRadius: 6 }}
    >
      <div id={messageId}>
        <p style={{ margin: '0 0 6px' }}>{message}</p>
        {children}
      </div>
      <span style={{ display: 'inline-flex', gap: 6 }}>
        <button type="button" style={ROW_BUTTON} onClick={onConfirm}>{confirmLabel}</button>
        {/* Focus starts on the safe choice. */}
        <button type="button" style={ROW_BUTTON} autoFocus={autoFocus} onClick={onCancel}>{cancelLabel}</button>
      </span>
    </div>
  )
}
