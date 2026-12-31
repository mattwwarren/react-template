import { screen } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'

export const RECOVERY_ID = 'synthetic-recovery-flow-123'
export const SETTINGS_ID = 'synthetic-settings-flow-456'
export const RECOVERY_CODE = '123456'
export const ACTIVATION_PASSWORD = 'Synthetic-activation-password-6127'
export const REPLACEMENT_PASSWORD = 'Synthetic-activation-password-7182'
export const CLEANUP_RETRY_PASSWORD = 'Synthetic-activation-password-cleanup-4412'
export const CSRF_ROTATED_PASSWORD = 'Synthetic-activation-password-csrf-5503'

type User = ReturnType<typeof userEvent.setup>

export async function submitCode(user: User, code = RECOVERY_CODE) {
  await user.type(await screen.findByLabelText(/recovery code/i), code)
  await user.click(screen.getByRole('button', { name: /continue/i }))
}

export async function redeemCode(user: User) {
  await submitCode(user)
  return screen.findByLabelText(/^password$/i)
}

export async function setPassword(user: User, password = ACTIVATION_PASSWORD) {
  await user.type(await screen.findByLabelText(/^password$/i), password)
  await user.click(screen.getByRole('button', { name: /set password/i }))
}
