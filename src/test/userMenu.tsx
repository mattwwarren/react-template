import { screen } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'

export const CONSENT_DISCARDED =
  'Your session changed or could not be verified. Check which account is signed in and confirm again.'

export async function openAccountConfirmation(
  user: ReturnType<typeof userEvent.setup>
): Promise<void> {
  await user.click(screen.getByRole('button', { name: /Account menu/ }))
  await user.click(await screen.findByRole('menuitem', { name: 'Disable my account' }))
}

/** Answer the self-disable POST only when the test releases it. */
export function holdDisablePost(response: () => Response = noContent) {
  let posts = 0
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  server.use(
    http.post(apiUrl('/users/me/disable'), async () => {
      posts += 1
      await gate
      return response()
    })
  )
  return { release: () => release(), posts: () => posts }
}

function noContent(): Response {
  return new HttpResponse(null, { status: 204 })
}

/** Replace the mock session as another tab would. */
export function replaceSessionFromAnotherTab(id: string): void {
  localStorage.setItem(
    'mock_auth_user',
    JSON.stringify({ id, email: `${id}@example.test`, name: 'Replacement' })
  )
  window.dispatchEvent(new StorageEvent('storage', { key: 'mock_auth_user' }))
}
