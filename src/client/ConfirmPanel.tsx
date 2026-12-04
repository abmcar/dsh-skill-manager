/**
 * Confirmation before an overwrite or deletion, drawn as a DSH `Modal` like
 * DSH's own uninstall and install dialogs: the question as the title, a short
 * description, an outlined Cancel and the primary action, red when it destroys
 * files. Focus starts on Cancel, Escape and the mask cancel, and focus returns
 * to the control that opened it (see ADR-0005).
 */
import type { ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './ConfirmPanel.module.css'

/** Shared look of the small row buttons. Removed once every row uses DSH buttons (#26, #27). */
export const ROW_BUTTON = { padding: '2px 10px', font: 'inherit', fontSize: 12 } as const

/** Props of {@link ConfirmPanel}. */
export interface ConfirmPanelProps {
  /** Dialog title and accessible name. */
  readonly title: string
  readonly message: string
  readonly confirmLabel: string
  readonly cancelLabel: string
  /** Accessible name of the dialog's close button. */
  readonly closeLabel: string
  readonly onConfirm: () => void
  readonly onCancel: () => void
  /** The action destroys files: warning-tone title and a red primary button. */
  readonly danger?: boolean
  /** Start with focus on Cancel. Default true; false lets the dialog focus its first control instead. */
  readonly autoFocus?: boolean
  /** Extra content under the message, such as the list of affected skills. */
  readonly children?: ReactNode
}

/**
 * Render the confirmation dialog. It is open for as long as it is mounted.
 * @param props - copy and the two outcomes.
 * @returns a body-portaled DSH dialog.
 */
export function ConfirmPanel({
  title, message, confirmLabel, cancelLabel, closeLabel, onConfirm, onCancel, danger = false, autoFocus = true, children,
}: ConfirmPanelProps): ReactNode {
  return (
    <Modal
      open
      onClose={onCancel}
      title={title}
      closeLabel={closeLabel}
      description={message}
      {...danger ? { tone: 'warning' as const } : {}}
      className={css.dialog as string}
      footer={(
        <>
          {/* Focus starts on the safe choice. */}
          <Button variant="outline" onClick={onCancel} {...autoFocus ? { 'data-modal-autofocus': true } : {}}>{cancelLabel}</Button>
          <Button variant="primary" className={danger ? css.danger : undefined} onClick={onConfirm}>{confirmLabel}</Button>
        </>
      )}
    >
      {children}
    </Modal>
  )
}
