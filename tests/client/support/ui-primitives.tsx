/**
 * Test double for `@deepseek-ai/dsh-client-ui-primitives`, aliased in vitest.config.ts.
 *
 * The real package (0.2.2-rc.5) is answered by DSH's shared module table at
 * runtime, and its build imports heavy browser-only libraries (shiki, katex,
 * micromark) that are not installed here. This double renders the same roles,
 * names and props contract as the atoms the plugin uses, so component tests
 * can drive them like the real ones:
 *
 * - `Button` and `Input` pass native attributes through (`Button` defaults to `type="button"`).
 * - `Modal` portals a `role="dialog"` named by `title` into `document.body`,
 *   closes on Escape, focuses `[data-modal-autofocus]` (else the first control)
 *   on open, and returns focus to the previously focused element on unmount.
 * - `Tooltip` exposes its label as the anchor's description.
 *
 * Typecheck runs against the real package's types, so a prop this double
 * accepts but the real atoms reject still fails the build.
 */
import {
  cloneElement, forwardRef, useEffect, useId, useLayoutEffect, useRef,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactElement, type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

export const Button = forwardRef<HTMLButtonElement, {
  variant?: string
  size?: string
  icon?: ReactNode
  className?: string | undefined
  children?: ReactNode
} & ButtonHTMLAttributes<HTMLButtonElement>>(function Button({ variant = 'ghost', size = 'md', icon, children, ...rest }, ref) {
  return (
    <button ref={ref} type="button" data-variant={variant} data-size={size} {...rest}>
      {icon}
      {children}
    </button>
  )
})

export const Input = forwardRef<HTMLInputElement, { icon?: ReactNode; className?: string } & InputHTMLAttributes<HTMLInputElement>>(
  function Input({ icon, className, ...rest }, ref) {
    return <span className={className}>{icon}<input ref={ref} {...rest} /></span>
  },
)

export function Tag({ tone = 'outline', className, children }: { tone?: string; className?: string | undefined; children?: ReactNode }): ReactNode {
  return <span data-tag={tone} className={className}>{children}</span>
}

export function StateDot({ state }: { state: string; size?: number; className?: string | undefined }): ReactNode {
  return <span aria-hidden="true" data-state-dot={state} />
}

export function Tooltip({ label, children }: { label: string | (() => string); children: ReactElement<{ 'aria-describedby'?: string }> } & Record<string, unknown>): ReactNode {
  const id = useId()
  return (
    <>
      {cloneElement(children, { 'aria-describedby': id })}
      <span id={id} hidden>{typeof label === 'string' ? label : label()}</span>
    </>
  )
}

export function Modal({ open, onClose, title, closeLabel, description, children, footer }: {
  open: boolean
  onClose: () => void
  title: string
  closeLabel?: string
  description?: string
  children?: ReactNode
  footer?: ReactNode
  tone?: 'warning'
  className?: string
}): ReactNode {
  const dialog = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useLayoutEffect(() => { close.current = onClose })
  useLayoutEffect(() => {
    const element = dialog.current
    if (!open || element === null) return undefined
    const previous = document.activeElement
    const initial = element.querySelector<HTMLElement>('[data-modal-autofocus]') ?? element.querySelector<HTMLElement>('button, input') ?? element
    initial.focus()
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus() }
  }, [open])
  useEffect(() => {
    if (!open) return undefined
    const keydown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        close.current()
      }
    }
    document.addEventListener('keydown', keydown)
    return () => { document.removeEventListener('keydown', keydown) }
  }, [open])
  if (!open) return null
  return createPortal(
    <div role="presentation">
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <button type="button" aria-label={closeLabel} onClick={onClose} />
        {description !== undefined && description !== '' && <p>{description}</p>}
        {children !== undefined && <div>{children}</div>}
        {footer !== undefined && <div>{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

/** Product icons: an inert glyph that keeps the caller's accessibility attributes. */
function glyph(name: string) {
  return function Icon({ size, className, ...rest }: { size?: number; className?: string } & Record<string, unknown>): ReactNode {
    return <svg data-icon={name} width={size} height={size} className={className} aria-hidden="true" {...rest} />
  }
}

export const IconSkillOutlineRegular = glyph('skill')
export const IconSearchOutlineRegular = glyph('search')
export const IconWarningOutlineRegular = glyph('warning')
export const IconRefreshOutlineRegular = glyph('refresh')
