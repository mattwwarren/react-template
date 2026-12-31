import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { OryActivationBinding, OryActivationOperation } from '@/auth/oryActivation'
import { type OryExit, probeOryExit } from '@/auth/oryActivationSession'

interface Ref<T> {
  current: T
}

interface OryExitInput {
  /** True while a dead screen needs a way out. */
  enabled: boolean
  operation: OryActivationOperation
  flowId: string | null
  binding: Ref<OryActivationBinding | null>
  flowIdentity: Ref<string | null>
  generation: Ref<number>
  activeForm: Ref<boolean>
  onRecoverySession: () => void
  onSessionChanged: () => void
}

/** Finds out what leaving a dead activation screen takes. */
export function useOryExit(input: OryExitInput): {
  exit: OryExit | 'unknown' | null
  retry: () => void
} {
  const { binding, flowIdentity, generation, activeForm, onSessionChanged } = input
  const query = useQuery({
    queryKey: ['ory-activation-exit', input.operation, input.flowId ?? 'missing'],
    enabled: input.enabled,
    queryFn: async () => {
      const probe = await probeOryExit(binding.current, flowIdentity.current, generation.current)
      if (probe.exit === 'end-recovery-session' && activeForm.current) {
        binding.current = probe.binding
        input.onRecoverySession()
      }
      return probe.exit
    },
    networkMode: 'always',
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
    staleTime: 0,
  })
  useEffect(() => {
    if (query.data === 'session-changed') onSessionChanged()
  }, [query.data, onSessionChanged])

  return {
    exit: query.isError ? 'unknown' : (query.data ?? null),
    retry: () => void query.refetch(),
  }
}
