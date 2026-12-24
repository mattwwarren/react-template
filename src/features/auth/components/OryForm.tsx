import { useEffect, useId, useRef } from 'react'
import type { OryFormView } from '@/auth/oryForm'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface OryFormProps {
  flow: OryFormView
  formRef: { current: HTMLFormElement | null }
  isSubmitting: boolean
  error: string | null
  onSubmit: () => void
}

const TEXT_INPUT_TYPES = [
  'email',
  'password',
  'text',
  'tel',
  'url',
  'number',
  'date',
  'datetime-local',
]

/** Form-level alerts take focus, so they draw the same ring as a control. */
const FOCUS_RING =
  'rounded-sm focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-4 focus:ring-offset-card'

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
  const blocked = !flow.canSubmit

  const errorRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (!flow.revision) return
    const form = formRef.current
    const target =
      form?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      form?.querySelector<HTMLElement>('[data-form-alert]')
    target?.focus()
  }, [flow.revision, formRef])

  // A new revision re-announces an error whose wording did not change.
  const announcement = error ? `${flow.revision}:${error}` : null
  useEffect(() => {
    if (announcement) errorRef.current?.focus()
  }, [announcement])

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
        <div className={`space-y-1 ${FOCUS_RING}`} role="alert" tabIndex={-1} data-form-alert="">
          {flow.messages.map((message) => (
            <p key={message} className="text-sm text-destructive-text">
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
                <p key={message} className="mt-2 text-sm text-destructive-text" role="alert">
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
        const isCheckbox = node.inputType === 'checkbox'
        const inputType = TEXT_INPUT_TYPES.includes(node.inputType ?? '') ? node.inputType : 'text'
        const label = <Label htmlFor={inputId}>{node.label || fallbackLabel(node.name)}</Label>
        const shared = {
          id: inputId,
          name: node.name,
          required: node.required,
          disabled: node.disabled || blocked,
          'aria-invalid': hasError,
          'aria-describedby': hasError ? messagesId : undefined,
        }

        return (
          <div key={node.key} className="space-y-2">
            {isCheckbox ? (
              <div className="flex min-h-11 items-center gap-3">
                <input
                  {...shared}
                  type="checkbox"
                  defaultChecked={node.defaultChecked}
                  className="size-6 shrink-0 accent-primary"
                />
                {label}
              </div>
            ) : (
              <>
                {label}
                <Input
                  {...shared}
                  type={inputType}
                  defaultValue={node.defaultValue}
                  autoComplete={node.autocomplete}
                  maxLength={node.maxlength}
                  pattern={node.pattern}
                  className="min-h-11"
                />
              </>
            )}
            {hasError ? (
              <div id={messagesId} className="space-y-1" role="alert">
                {node.messages.map((message) => (
                  <p key={message} className="text-sm text-destructive-text">
                    {message}
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        )
      })}

      {blocked ? (
        <p className="text-sm text-destructive-text" role="alert">
          This screen cannot complete this form. Contact your administrator or use another sign-in
          option.
        </p>
      ) : flow.hasUnsupportedMethods ? (
        <p className="text-sm text-muted-foreground">
          Other sign-in methods are not available on this screen.
        </p>
      ) : null}
      {error ? (
        <p
          ref={errorRef}
          className={`text-sm text-destructive-text ${FOCUS_RING}`}
          role="alert"
          tabIndex={-1}
        >
          {error}
        </p>
      ) : null}
      {/* aria-disabled, not disabled: a disabled button drops keyboard focus to the body. */}
      <Button
        type="submit"
        className="h-auto min-h-11 w-full whitespace-normal aria-disabled:opacity-50"
        aria-disabled={isSubmitting || blocked}
      >
        {isSubmitting ? 'Working…' : flow.submitLabel}
      </Button>
    </form>
  )
}
