// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StrictMode, useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfirmPanel } from '../../src/client/ConfirmPanel.tsx'

afterEach(cleanup)

function Asking({ name }: { readonly name: string }) {
  const [open, setOpen] = useState(true)
  const row = useRef<HTMLSpanElement>(null)
  return (
    <>
      <span ref={row}><button type="button">{`Row ${name}`}</button></span>
      {open && (
        <ConfirmPanel title={`Remove ${name}?`} message={`${name} will be deleted.`} confirmLabel="Remove" cancelLabel="Cancel" closeLabel="Close"
          onConfirm={() => setOpen(false)} onCancel={() => setOpen(false)} returnFocus={() => row.current} />
      )}
    </>
  )
}

describe('ConfirmPanel', () => {
  it('shows one confirmation at a time, in arrival order', () => {
    render(<><Asking name="pdf" /><Asking name="docx" /></>)
    expect(screen.getAllByRole('dialog').map(dialog => dialog.getAttribute('aria-label'))).toEqual(['Remove pdf?'])
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getAllByRole('dialog').map(dialog => dialog.getAttribute('aria-label'))).toEqual(['Remove docx?'])
  })

  it('announces what is at stake on the focused Cancel', () => {
    render(<Asking name="pdf" />)
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    expect(document.activeElement).toBe(cancel)
    expect(document.getElementById(cancel.getAttribute('aria-describedby') ?? '')?.textContent).toBe('pdf will be deleted.')
  })

  it('keeps focus in the next dialog, and returns it to the row once the last one closes', async () => {
    render(<StrictMode><Asking name="pdf" /><Asking name="docx" /></StrictMode>)
    await Promise.resolve()
    expect(document.activeElement?.textContent).toBe('Cancel')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await Promise.resolve()
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe('Row docx'))
  })

  it('ignores a quick second click on a dialog that just took over from the one before', () => {
    let removed: string[] = []
    function Removing({ name }: { readonly name: string }) {
      const [open, setOpen] = useState(true)
      return open
        ? <ConfirmPanel title={`Remove ${name}?`} message="" confirmLabel="Remove" cancelLabel="Cancel" closeLabel="Close"
            onConfirm={() => { removed = [...removed, name]; setOpen(false) }} onCancel={() => setOpen(false)} />
        : null
    }
    vi.useFakeTimers({ toFake: ['performance'] })
    try {
      render(<><Removing name="pdf" /><Removing name="docx" /></>)
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
      expect(removed).toEqual(['pdf'])
      vi.advanceTimersByTime(600)
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
      expect(removed).toEqual(['pdf', 'docx'])
    } finally {
      vi.useRealTimers()
    }
  })
})
