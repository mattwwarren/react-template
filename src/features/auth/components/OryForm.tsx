import { useEffect, useId, useRef } from 'react'
import type { OryFlowView } from '@/auth/oryForm'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface OryFormProps {
  flow: OryFlowView
  formRef: { current: HTMLFormElement | null }
  isSubmitting: boolean
  error: string | null
  onSubmit: () => void
}

function fallbackLabel(name: string): string {
  const lastPart = name.split('.').at(-1) ?? name
  return lastPart.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

export function OryForm({
  flow,
  formRef,
  isSubmitting,
  error,
  onSubmit,
}: OryFormProps): React.ReactElement {
  const idPrefix = useId()
  const blocked = !flow.canSubmitPassword

  const errorRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (!flow.revision) return
    const form = formRef.current
    const target =
      form?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      form?.querySelector<HTMLElement>('[data-form-alert]')
    target?.focus()
  }, [flow.revision, formRef])

  useEffect(() => {
    if (error) errorRef.current?.focus()
  }, [error])

  return (
    <form
      ref={formRef}
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault()
        if (!isSubmitting && !blocked) onSubmit()
      }}
    >
      {flow.messages.length > 0 ? (
        <div className="space-y-1" role="alert" tabIndex={-1} data-form-alert="">
          {flow.messages.map((message) => (
            <p key={message} className="text-sm text-destructive">
              {message}
            </p>
          ))}
        </div>
      ) : null}
      {flow.nodes.map((node) => {
        if (node.type === 'text') {
          return (
            <div key={node.key}>
              {node.text ? <p className="text-sm text-muted-foreground">{node.text}</p> : null}
              {node.messages.map((message) => (
                <p key={message} className="mt-2 text-sm text-destructive" role="alert">
                  {message}
                </p>
              ))}
            </div>
          )
        }
        if (!node.name) return null

        const inputId = `${idPrefix}-${node.key}`
        const messagesId = `${inputId}-messages`
        const hasError = node.messages.length > 0
        const inputType = ['email', 'password', 'text', 'tel', 'url', 'number'].includes(
          node.inputType ?? ''
        )
          ? node.inputType
          : 'text'

        return (
          <div key={node.key} className="space-y-2">
            <Label htmlFor={inputId}>{node.label || fallbackLabel(node.name)}</Label>
            <Input
              id={inputId}
              name={node.name}
              type={inputType}
              autoComplete={node.autocomplete}
              maxLength={node.maxlength}
              pattern={node.pattern}
              required={node.required}
              disabled={node.disabled || blocked}
              aria-invalid={hasError}
              aria-describedby={hasError ? messagesId : undefined}
              className="min-h-11"
            />
            {hasError ? (
              <div id={messagesId} className="space-y-1" role="alert">
                {node.messages.map((message) => (
                  <p key={message} className="text-sm text-destructive">
                    {message}
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        )
      })}

      {blocked ? (
        <p className="text-sm text-destructive" role="alert">
          This screen cannot complete this form. Contact your administrator or use another sign-in
          option.
        </p>
      ) : flow.hasUnsupportedMethods ? (
        <p className="text-sm text-muted-foreground">
          Other sign-in methods are not available on this screen.
        </p>
      ) : null}
      {error ? (
        <p ref={errorRef} className="text-sm text-destructive" role="alert" tabIndex={-1}>
          {error}
        </p>
      ) : null}
      {/* aria-disabled, not disabled: a disabled button drops keyboard focus to the body. */}
      <Button
        type="submit"
        className="min-h-11 w-full aria-disabled:opacity-50"
        aria-disabled={isSubmitting || blocked}
      >
        {isSubmitting ? 'Working…' : flow.submitLabel}
      </Button>
    </form>
  )
}
