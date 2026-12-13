import { useCallback, useEffect, useRef, useState } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import { persistAgentLaunchTabOrder } from '@/lib/agent-session/launch/pane/launch-agent-tab-order'
import { createWebRuntimeSessionTerminalOnHost } from '@/runtime/hosted-terminals/creation/web-runtime-terminal-creation'
import { startStoppedWslHostForUserAct } from '@/runtime/hosts/wsl/wsl-host-user-start'
import { useAppStore } from '@/store'
import type { LocalAgentProbeResponse } from '../../../../shared/bots/local-agent-probe'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

const SPINNER_DEFER_MS = 200

export type LocalAgentProbeState = {
  probe: LocalAgentProbeResponse | null
  loading: boolean
  showSpinner: boolean
  error: string | null
  refresh: () => void
}

export function useLocalAgentProbe(
  hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID,
  options: {
    enabled?: boolean
    controlledProbe?: LocalAgentProbeResponse | null
    onProbeChange?: (response: LocalAgentProbeResponse) => void
  } = {}
): LocalAgentProbeState {
  const { enabled = true, controlledProbe, onProbeChange } = options
  const isControlled = controlledProbe !== undefined
  const [internalProbe, setInternalProbe] = useState<LocalAgentProbeResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [showSpinner, setShowSpinner] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const seqRef = useRef(0)
  const spinnerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onProbeChangeRef = useRef(onProbeChange)
  onProbeChangeRef.current = onProbeChange

  const clearSpinnerTimer = useCallback(() => {
    if (spinnerTimerRef.current !== null) {
      clearTimeout(spinnerTimerRef.current)
      spinnerTimerRef.current = null
    }
  }, [])

  const runProbe = useCallback(
    (forceRefresh: boolean) => {
      if (isControlled || !enabled) {
        return
      }
      const seq = ++seqRef.current
      setLoading(true)
      setError(null)
      clearSpinnerTimer()
      spinnerTimerRef.current = setTimeout(() => {
        if (seqRef.current === seq) {
          setShowSpinner(true)
        }
      }, SPINNER_DEFER_MS)

      void callBotRpc<LocalAgentProbeResponse>({ hostId }, 'bots.agents.probe', {
        hostId,
        ...(forceRefresh ? { refresh: true } : {})
      })
        .then((response) => {
          if (seqRef.current !== seq) {
            return
          }
          clearSpinnerTimer()
          setInternalProbe(response)
          setLoading(false)
          setShowSpinner(false)
          onProbeChangeRef.current?.(response)
        })
        .catch((cause: unknown) => {
          if (seqRef.current !== seq) {
            return
          }
          clearSpinnerTimer()
          setLoading(false)
          setShowSpinner(false)
          setError(cause instanceof Error ? cause.message : String(cause))
        })
    },
    [clearSpinnerTimer, enabled, hostId, isControlled]
  )

  useEffect(() => {
    if (!isControlled && enabled) {
      runProbe(false)
    }
    return () => {
      clearSpinnerTimer()
    }
  }, [clearSpinnerTimer, enabled, isControlled, runProbe])

  const refresh = useCallback(() => {
    runProbe(true)
  }, [runProbe])

  return {
    probe: isControlled ? controlledProbe : internalProbe,
    loading,
    showSpinner,
    error,
    refresh
  }
}

export async function openCommandInIntegratedTerminal(
  hostId: ExecutionHostId,
  workspaceId: string,
  command: string
): Promise<boolean> {
  const parsed = parseRoutableExecutionHostId(hostId)
  if (parsed?.kind === 'runtime') {
    if (!(await startStoppedWslHostForUserAct(parsed.environmentId))) {
      return false
    }
    const outcome = await createWebRuntimeSessionTerminalOnHost(
      {
        worktreeId: workspaceId,
        environmentId: parsed.environmentId,
        command,
        viewMode: 'terminal',
        activate: true
      },
      { notifyFailure: false }
    )
    if (outcome.status !== 'failed') {
      useAppStore.getState().setActiveView('terminal')
      return true
    }
    return false
  }
  const store = useAppStore.getState()
  const tab = store.createTab(workspaceId, undefined, undefined, {
    pendingStartup: { command },
    viewMode: 'terminal'
  })
  store.setActiveTabType('terminal', workspaceId)
  store.setActiveView('terminal')
  persistAgentLaunchTabOrder(workspaceId, tab.id)
  return true
}
