import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, RefreshCw, Terminal } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  summarizeLocalAgentProbes,
  type LocalAgentProbeResponse,
  type LocalAgentProbeResult
} from '../../../../shared/bots/local-agent-probe'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { TechnicalMetaChip } from './TechnicalMetaChip'
import {
  openCommandInIntegratedTerminal,
  useLocalAgentProbe,
  type LocalAgentProbeState
} from './use-local-agent-probe'

export { useLocalAgentProbe, type LocalAgentProbeState }

const COPIED_RESET_MS = 1600

export type LocalAgentHealthBannerProps = {
  hostId?: ExecutionHostId
  workspaceId?: string | null
  probe?: LocalAgentProbeResponse | null
  loading?: boolean
  error?: string | null
  onRefresh?: () => void
  onProbeChange?: (response: LocalAgentProbeResponse) => void
  onRunLoginCommand?: (entry: LocalAgentProbeResult) => void | Promise<void>
  className?: string
}

export function LocalAgentHealthBanner({
  hostId = LOCAL_EXECUTION_HOST_ID,
  workspaceId,
  probe: controlledProbe,
  loading: controlledLoading,
  error: controlledError,
  onRefresh: controlledRefresh,
  onProbeChange,
  onRunLoginCommand,
  className
}: LocalAgentHealthBannerProps): React.JSX.Element {
  const t = useTranslate()
  const internal = useLocalAgentProbe(hostId, {
    enabled: controlledProbe === undefined,
    controlledProbe,
    onProbeChange
  })
  const probe = controlledProbe !== undefined ? controlledProbe : internal.probe
  const loading = controlledLoading ?? internal.loading
  const showSpinner = controlledLoading ?? internal.showSpinner
  const error = controlledError !== undefined ? controlledError : internal.error
  const handleRefresh = controlledRefresh ?? internal.refresh

  const [copiedAgent, setCopiedAgent] = useState<string | null>(null)
  const [openingAgent, setOpeningAgent] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const results = useMemo(() => probe?.results ?? [], [probe])
  const summary = useMemo(() => summarizeLocalAgentProbes(results), [results])
  const readyEntries = useMemo(() => results.filter((entry) => entry.status === 'ready'), [results])
  const needsAuthEntries = useMemo(
    () => results.filter((entry) => entry.status === 'needs-auth'),
    [results]
  )
  const errorEntries = useMemo(() => results.filter((entry) => entry.status === 'error'), [results])
  const primaryMissing = useMemo(
    () => results.find((entry) => entry.status === 'missing' && entry.installHint),
    [results]
  )
  const canLaunchTerminal = Boolean(onRunLoginCommand || workspaceId)

  const copyCommand = useCallback(
    async (agent: string, command: string) => {
      try {
        await navigator.clipboard?.writeText(command)
        setCopiedAgent(agent)
        if (copyTimerRef.current !== null) {
          clearTimeout(copyTimerRef.current)
        }
        copyTimerRef.current = setTimeout(() => {
          setCopiedAgent(null)
          copyTimerRef.current = null
        }, COPIED_RESET_MS)
        toast.success(t('onboarding.commandCopied', 'Command copied to clipboard'))
      } catch {
        toast.error(t('onboarding.commandCopyFailed', 'Could not copy command'))
      }
    },
    [t]
  )

  const handleLoginAction = useCallback(
    async (entry: LocalAgentProbeResult) => {
      const command = entry.loginCommand
      if (!command) {
        return
      }
      if (onRunLoginCommand) {
        setOpeningAgent(entry.agent)
        try {
          await onRunLoginCommand(entry)
        } finally {
          setOpeningAgent(null)
        }
        return
      }
      if (workspaceId) {
        setOpeningAgent(entry.agent)
        try {
          const opened = await openCommandInIntegratedTerminal(hostId, workspaceId, command)
          if (!opened) {
            await copyCommand(entry.agent, command)
          }
        } catch {
          await copyCommand(entry.agent, command)
        } finally {
          setOpeningAgent(null)
        }
        return
      }
      await copyCommand(entry.agent, command)
    },
    [copyCommand, hostId, onRunLoginCommand, workspaceId]
  )

  return (
    <section
      data-slot="local-agent-health-banner"
      aria-label={t('onboarding.localAgentsTitle', 'Local agents')}
      className={cn(
        'w-full rounded-xl border border-border bg-card px-3.5 py-3 text-left shadow-xs',
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t('onboarding.localAgentsTitle', 'Local agents')}
          </span>
          {probe && (
            <span className="font-mono text-2xs tabular-nums text-muted-foreground">
              {t(
                'onboarding.probeSummary',
                '{{ready}} ready · {{needsAuth}} sign-in · {{missing}} missing',
                {
                  ready: summary.ready,
                  needsAuth: summary.needsAuth,
                  missing: summary.missing
                }
              )}
            </span>
          )}
        </div>
        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          disabled={loading}
          onClick={handleRefresh}
          aria-label={t('onboarding.refreshProbe', 'Re-probe local agents')}
        >
          <RefreshCw
            aria-hidden="true"
            className={cn('size-3', showSpinner && 'animate-spin motion-reduce:animate-none')}
          />
          {t('onboarding.reprobe', 'Re-probe')}
        </Button>
      </div>

      {error && !probe && (
        <div
          role="alert"
          className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"
        >
          <span>
            {t(
              'onboarding.probeUnavailable',
              'Local agent check did not complete. Retry after the runtime is ready.'
            )}
          </span>
          <Button type="button" variant="outline" size="xs" onClick={handleRefresh}>
            {t('settings.bots.retry', 'Retry')}
          </Button>
        </div>
      )}

      {probe && (
        <div className="mt-2.5 space-y-2.5">
          {readyEntries.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {readyEntries.map((entry) => (
                <TechnicalMetaChip
                  key={entry.agent}
                  kind="signature"
                  signal="pass"
                  copyable={false}
                  icon={null}
                  value={entry.displayName}
                  label={
                    entry.version ? `${entry.displayName} ${entry.version}` : entry.displayName
                  }
                  detail={[
                    entry.binaryPath,
                    entry.authSummary,
                    entry.models.length > 0 ? `${entry.models.length} models` : null
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />
              ))}
              {summary.missing > 0 && (
                <span className="px-1 font-mono text-2xs tabular-nums text-muted-foreground">
                  {t('onboarding.notInstalledCount', '+{{count}} not installed', {
                    count: summary.missing
                  })}
                </span>
              )}
            </div>
          )}

          {needsAuthEntries.length > 0 && (
            <div className="space-y-1.5 border-t border-border/70 pt-2">
              {needsAuthEntries.map((entry) => {
                const isCopied = copiedAgent === entry.agent
                const isOpening = openingAgent === entry.agent
                return (
                  <div
                    key={entry.agent}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <TechnicalMetaChip
                        kind="signature"
                        signal="attention"
                        copyable={false}
                        icon={null}
                        value={entry.displayName}
                        detail={entry.authSummary ?? t('onboarding.needsSignIn', 'Sign in locally')}
                      />
                      <span className="text-xs text-muted-foreground">
                        {t('onboarding.needsLocalSignIn', 'Needs local CLI sign-in')}
                      </span>
                    </div>
                    {entry.loginCommand && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <TechnicalMetaChip
                          kind="signature"
                          value={entry.loginCommand}
                          copyable
                          icon={null}
                          detail={entry.loginCommand}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={isOpening}
                          onClick={() => void handleLoginAction(entry)}
                        >
                          {canLaunchTerminal ? (
                            <Terminal aria-hidden="true" />
                          ) : isCopied ? (
                            <Check aria-hidden="true" />
                          ) : (
                            <Copy aria-hidden="true" />
                          )}
                          {canLaunchTerminal
                            ? t('onboarding.runInTerminal', 'Run in terminal')
                            : isCopied
                              ? t('messenger.copied', 'Copied')
                              : t('onboarding.copyCommand', 'Copy command')}
                        </Button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {errorEntries.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-2">
              {errorEntries.map((entry) => (
                <TechnicalMetaChip
                  key={entry.agent}
                  kind="signature"
                  signal="block"
                  copyable={false}
                  icon={null}
                  value={entry.displayName}
                  detail={entry.errorMessage ?? entry.authSummary}
                />
              ))}
            </div>
          )}

          {readyEntries.length === 0 && needsAuthEntries.length === 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {t(
                  'onboarding.noLocalAgents',
                  'No local agent CLIs detected on this host. Install one locally and re-probe.'
                )}
              </span>
              {primaryMissing?.installHint && (
                <TechnicalMetaChip
                  kind="signature"
                  value={primaryMissing.installHint}
                  copyable
                  icon={null}
                  detail={primaryMissing.installHint}
                />
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
