// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { ConfirmPanel } from '../../src/client/ConfirmPanel.tsx'

afterEach(cleanup)

function Asking({ name }: { readonly name: string }) {
  const [open, setOpen] = useState(true)
  return open
    ? <ConfirmPanel title={`Remove ${name}?`} message={`${name} will be deleted.`} confirmLabel="Remove" cancelLabel="Cancel" closeLabel="Close"
        onConfirm={() => setOpen(false)} onCancel={() => setOpen(false)} />
    : null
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
})
