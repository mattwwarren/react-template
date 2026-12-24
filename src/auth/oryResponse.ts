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
