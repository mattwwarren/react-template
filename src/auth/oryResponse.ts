// Reads what the Ory SDK throws.

export function oryResponseStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('response' in error)) return undefined
  const response = error.response
  return typeof response === 'object' &&
    response !== null &&
    'status' in response &&
    typeof response.status === 'number'
    ? response.status
    : undefined
}

export function isOryTransportFailure(error: unknown): boolean {
  if (error instanceof TypeError) return true
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'FetchError'
  )
}

export async function oryResponseBody(error: unknown): Promise<unknown> {
  if (typeof error !== 'object' || error === null || !('response' in error)) return null
  const response = error.response
  if (typeof response !== 'object' || response === null || !('clone' in response)) return null
  const clone = response.clone
  if (typeof clone !== 'function') return null
  try {
    return await clone.call(response).json()
  } catch {
    return null
  }
}

export async function disabledAccountMessage(error: unknown): Promise<string | null> {
  if (oryResponseStatus(error) !== 401) return null
  const body = await oryResponseBody(error)
  if (typeof body !== 'object' || body === null || !('error' in body)) return null
  const envelope = body.error
  if (
    typeof envelope === 'object' &&
    envelope !== null &&
    'reason' in envelope &&
    envelope.reason === 'This account was disabled.'
  ) {
    return 'This account is disabled. Contact your administrator for help.'
  }
  return null
}
