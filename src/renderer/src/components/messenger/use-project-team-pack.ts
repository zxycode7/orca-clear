import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { botErrorText } from '@/components/bots/bot-presentation'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { useAppStore } from '@/store'
import type {
  TeamPackApplyResult,
  TeamPackInspectionReport
} from '../../../../shared/bots/team-pack-rpc-contracts'
import { TEAM_PACK_DIR_NAME } from '../../../../shared/bots/team-pack-schema'
import {
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

const unsupportedTeamPackHosts = new Set<ExecutionHostId>()

type TeamPackProjectTarget = {
  id: string
  key: string
  hostId: ExecutionHostId
  path: string
}

function joinProjectTeamPackPath(projectPath: string): string {
  const trimmed = projectPath.replace(/[\\/]+$/, '')
  const sep = trimmed.includes('\\') && !trimmed.includes('/') ? '\\' : '/'
  return `${trimmed}${sep}${TEAM_PACK_DIR_NAME}`
}

function isMethodNotFound(error: unknown): boolean {
  return error instanceof RuntimeRpcCallError && error.code === 'method_not_found'
}

export type ProjectTeamPackState = {
  report: TeamPackInspectionReport | null
  open: boolean
  submitting: boolean
  error: string | null
  setOpen: (next: boolean) => void
  openReview: () => void
  approvePack: (approvedGateCommandHashes: Record<string, string>) => Promise<void>
}

export function useProjectTeamPack(
  project: TeamPackProjectTarget | undefined,
  supported: boolean
): ProjectTeamPackState {
  const t = useTranslate()
  const [report, setReport] = useState<TeamPackInspectionReport | null>(null)
  const [open, setOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const seqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  const projectId = project?.id
  const projectHostId = project?.hostId
  const projectPath = project?.path

  const inspectPack = useCallback(
    (clearOnMiss: boolean) => {
      abortRef.current?.abort()
      if (!supported || !projectId || !projectHostId || !projectPath) {
        setReport(null)
        setOpen(false)
        setError(null)
        return
      }
      const parsed = parseRoutableExecutionHostId(projectHostId)
      if (!parsed || (parsed.kind !== 'local' && parsed.kind !== 'runtime')) {
        setReport(null)
        return
      }
      if (unsupportedTeamPackHosts.has(projectHostId)) {
        setReport(null)
        return
      }

      const controller = new AbortController()
      abortRef.current = controller
      const seq = ++seqRef.current

      void callBotRpc<TeamPackInspectionReport>(
        { hostId: projectHostId },
        'bots.teamPacks.inspect',
        {
          sourcePath: joinProjectTeamPackPath(projectPath),
          repoId: projectId,
          hostId: projectHostId
        },
        { signal: controller.signal }
      )
        .then((nextReport) => {
          if (controller.signal.aborted || seqRef.current !== seq) {
            return
          }
          setReport(nextReport)
        })
        .catch((cause: unknown) => {
          if (controller.signal.aborted || seqRef.current !== seq) {
            return
          }
          if (isMethodNotFound(cause)) {
            unsupportedTeamPackHosts.add(projectHostId)
          }
          if (clearOnMiss) {
            setReport(null)
          }
        })
    },
    [projectHostId, projectId, projectPath, supported]
  )

  useEffect(() => {
    setReport(null)
    setOpen(false)
    setError(null)
    inspectPack(true)
    return () => {
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [inspectPack])

  const openReview = useCallback(() => {
    if (!report) {
      return
    }
    useAppStore.getState().setActiveView('messages')
    setError(null)
    setOpen(true)
    inspectPack(false)
  }, [inspectPack, report])

  const approvePack = useCallback(
    async (approvedGateCommandHashes: Record<string, string>) => {
      if (!projectId || !projectHostId || !projectPath || !report) {
        return
      }
      setSubmitting(true)
      setError(null)
      try {
        await callBotRpc<TeamPackApplyResult>({ hostId: projectHostId }, 'bots.teamPacks.apply', {
          sourcePath: joinProjectTeamPackPath(projectPath),
          repoId: projectId,
          hostId: projectHostId,
          approvedGateCommandHashes
        })
        toast.success(
          t('teamPack.review.appliedToast', 'Applied team pack {{name}}.', {
            name: report.manifest.name
          })
        )
        setOpen(false)
        inspectPack(false)
      } catch (cause) {
        const message = botErrorText(cause)
        setError(message)
        throw cause
      } finally {
        setSubmitting(false)
      }
    },
    [inspectPack, projectHostId, projectId, projectPath, report, t]
  )

  return {
    report,
    open,
    submitting,
    error,
    setOpen,
    openReview,
    approvePack
  }
}
