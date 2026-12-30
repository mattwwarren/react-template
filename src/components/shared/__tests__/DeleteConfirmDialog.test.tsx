import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeleteConfirmDialog } from '../DeleteConfirmDialog'

function renderDialog(props: { isPending: boolean; cancelDisabled?: boolean }) {
  const onOpenChange = vi.fn()
  const onConfirm = vi.fn()
  render(
    <DeleteConfirmDialog
      open
      onOpenChange={onOpenChange}
      onConfirm={onConfirm}
      title="Delete Thing"
      description="It is gone for good."
      {...props}
    />
  )
  return { onOpenChange, onConfirm, user: userEvent.setup() }
}

describe('DeleteConfirmDialog while pending', () => {
  afterEach(cleanup)

  it('keeps both buttons focusable and inert', async () => {
    const { onOpenChange, onConfirm, user } = renderDialog({ isPending: true })

    for (const name of ['Cancel', 'Deleting...']) {
      const button = screen.getByRole('button', { name })
      expect(button).not.toHaveAttribute('disabled')
      expect(button).toHaveAttribute('aria-disabled', 'true')
      await user.click(button)
      expect(button).toHaveFocus()
    }
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('stays open on Escape while Cancel is inert', async () => {
    const { onOpenChange, user } = renderDialog({ isPending: true })

    await user.keyboard('{Escape}')

    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('closes on Escape while Cancel still works', async () => {
    const { onOpenChange, user } = renderDialog({ isPending: true, cancelDisabled: false })

    await user.keyboard('{Escape}')

    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
  })
})
