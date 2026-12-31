import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import App from './App'
import { getPaginationFromSearchParams, getPaginationFromUrl } from './lib/pagination'
import { cn, formatDate, getPaginationParams, PAGINATION_DEFAULTS } from './lib/utils'

describe('minimal home', () => {
  const originalTitle = document.title

  afterEach(() => {
    document.title = originalTitle
  })

  it('renders the project name as the only page heading', () => {
    document.title = 'Minimal Project'
    render(<App />)

    expect(screen.getByRole('main')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Minimal Project' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  })

  it('retains shared class and date helpers', () => {
    expect(cn('px-2', 'px-4')).toBe('px-4')
    expect(formatDate('2026-01-01')).toMatch(/2025|2026/)
    expect(formatDate(new Date('2026-01-01T00:00:00Z'), 'long')).toMatch(/2025|2026/)
  })

  it('retains URL pagination parsing defaults and explicit values', () => {
    expect(PAGINATION_DEFAULTS).toEqual({ page: 1, size: 10 })
    expect(getPaginationParams(new URLSearchParams())).toEqual({ page: 1, size: 10 })
    expect(getPaginationFromSearchParams(new URLSearchParams('page=3&size=25'))).toEqual({
      page: 3,
      size: 25,
    })
    expect(getPaginationFromUrl(new URL('https://example.invalid/?page=2&size=5'))).toEqual({
      page: 2,
      size: 5,
    })
  })
})
