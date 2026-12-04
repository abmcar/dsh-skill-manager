/**
 * Confirmation before an overwrite or deletion, drawn as a DSH `Modal` like
 * DSH's own uninstall and install dialogs: the question as the title, a short
 * description, an outlined Cancel and the primary action, red when it destroys
 * files. Focus starts on Cancel, Escape and the mask cancel, and focus returns
 * to the row that asked (see ADR-0005).
 *
 * Only one confirmation shows at a time: several rows may each be waiting for
 * an answer (their Host requests settle independently), and a second dialog
 * must never land on top of the one the user is reading. The others wait in
 * mount order and appear when the shown one closes.
 */
import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './ConfirmPanel.module.css'

/** Shared look of the small row buttons. Removed once every row uses DSH buttons (#26, #27). */
export const ROW_BUTTON = { padding: '2px 10px', font: 'inherit', fontSize: 12 } as const

/** Mounted confirmations in arrival order; only the first is shown. */
const queue: object[] = []
const listeners = new Set<() => void>()
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
const notify = (): void => { for (const listener of listeners) listener() }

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
  /**
   * Where focus goes when the dialog closes: the first enabled button inside
   * it, else the element itself (give it tabIndex -1). The control that opened
   * the dialog may have been replaced while the Host was asked, so the row's
   * action area stands in for it.
   */
  readonly returnFocus?: () => HTMLElement | null | undefined
  /** Extra content under the message, such as the list of affected skills. */
  readonly children?: ReactNode
}

/**
 * Render the confirmation dialog. It is open while mounted and first in line.
 * @param props - copy and the two outcomes.
 * @returns a body-portaled DSH dialog, or nothing while another confirmation is shown.
 */
export function ConfirmPanel({
  title, message, confirmLabel, cancelLabel, closeLabel, onConfirm, onCancel, danger = false, returnFocus, children,
}: ConfirmPanelProps): ReactNode {
  const messageId = useId()
  const [token] = useState(() => ({}))
  // The latest callback, read when the dialog closes.
  const target = useRef(returnFocus)
  useLayoutEffect(() => { target.current = returnFocus })
  useLayoutEffect(() => {
    // The row's action area as it is when the dialog closes, not when it opened.
    // Skipped while another confirmation is shown (it owns focus now), including Strict Mode's remount.
    // A confirmed action usually leaves only a busy, disabled button: the area itself (tabIndex -1) holds focus then.
    const focusRow = (): void => {
      if (queue.length > 0) return
      const area = target.current?.()
      ;(area?.querySelector<HTMLElement>('button:not(:disabled)') ?? area)?.focus()
    }
    queue.push(token)
    notify()
    return () => {
      queue.splice(queue.indexOf(token), 1)
      notify()
      // After the Modal's own focus return, which can only reach a control that still exists.
      queueMicrotask(focusRow)
    }
  }, [token])
  const shown = useSyncExternalStore(subscribe, () => queue[0] === token)
  return (
    <Modal
      open={shown}
      onClose={onCancel}
      title={title}
      closeLabel={closeLabel}
      {...danger ? { tone: 'warning' as const } : {}}
      className={css.dialog as string}
      contentClassName={css.content as string}
      footer={(
        <>
          {/* Focus starts on the safe choice, which also announces what is at stake. */}
          <Button variant="outline" data-modal-autofocus aria-describedby={messageId} onClick={onCancel}>{cancelLabel}</Button>
          <Button variant="primary" className={danger ? css.danger : undefined} aria-describedby={messageId} onClick={onConfirm}>{confirmLabel}</Button>
        </>
      )}
    >
      <div id={messageId} className={danger ? css.message : `${css.message as string} ${css.afterTitle as string}`}>
        <p>{message}</p>
        {children}
      </div>
    </Modal>
  )
}
