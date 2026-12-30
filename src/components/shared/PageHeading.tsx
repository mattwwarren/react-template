import type { Ref } from 'react'

/** A page's h1, which can take focus when the control the user was on goes away. */
export function PageHeading({
  ref,
  children,
}: {
  ref?: Ref<HTMLHeadingElement>
  children: React.ReactNode
}): React.ReactElement {
  return (
    <h1
      ref={ref}
      tabIndex={-1}
      className="break-words rounded-sm text-3xl font-bold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </h1>
  )
}
