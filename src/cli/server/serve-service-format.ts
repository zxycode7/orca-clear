import { SERVE_GAVE_UP_ADVICE } from '../runtime/serve/supervision/serve-supervisor-brake'
import type { ServeServiceStatus } from './serve-service'
import type { ServeServiceLogsResult } from './serve-service-windows'

export function formatServeServiceInstall(result: Record<string, unknown>): string {
  if (result.dryRun) {
    return `Would write ${String(result.unitPath)}:\n\n${String(result.content)}`
  }
  const lines = [
    `Installed ${String(result.name)} (${String(result.manager)}) at ${String(result.unitPath)}.`
  ]
  if (result.taskPath) {
    lines.push(`Task: ${String(result.taskPath)} (non-elevated, windowless)`)
  }
  if (result.logPath) {
    lines.push(`Log: ${String(result.logPath)}`)
  }
  if (result.linger === 'no') {
    lines.push(
      'Note: lingering is off for this user, so the service stops when you log out. Run `loginctl enable-linger` to keep it running.'
    )
  }
  lines.push(
    'Pairing is off in the service; pair clients with `orca serve` in a terminal or from the desktop app.'
  )
  return lines.join('\n')
}

export function formatServeServiceStatus(status: ServeServiceStatus): string {
  if (!status.installed && status.verdict !== 'live') {
    return `${status.name} is not installed. Run \`orca serve service install\`.`
  }
  const lines = [
    `${status.name} (${status.manager}): ${status.verdict}${status.pid ? `, pid ${status.pid}` : ''} — ${status.detail}`,
    `Unit: ${status.unitPath}${status.installed ? '' : ' (missing)'}`
  ]
  if (status.taskPath) {
    lines.push(`Task: ${status.taskPath}`)
  }
  if (typeof status.lastExitCode === 'number') {
    lines.push(`Last exit code: ${String(status.lastExitCode)}`)
  }
  if (status.logPath) {
    lines.push(`Log: ${status.logPath}`)
  }
  if (status.gaveUp) {
    lines.push(`Gave up: ${status.gaveUp} ${SERVE_GAVE_UP_ADVICE}`)
  }
  return lines.join('\n')
}

export function formatServeServiceRestart(result: Record<string, unknown>): string {
  const header = `Restarted ${String(result.name)} (${String(result.manager)}).`
  const maybeStatus = result.status
  if (
    maybeStatus &&
    typeof maybeStatus === 'object' &&
    'verdict' in maybeStatus &&
    'name' in maybeStatus &&
    'manager' in maybeStatus &&
    'unitPath' in maybeStatus &&
    'installed' in maybeStatus &&
    'detail' in maybeStatus
  ) {
    return `${header}\n${formatServeServiceStatus(maybeStatus as ServeServiceStatus)}`
  }
  return header
}

export function formatServeServiceLogs(result: ServeServiceLogsResult): string {
  if (!result.exists) {
    return result.logPath
      ? `No service log found yet at ${result.logPath}.`
      : `No service logs available for ${result.name} (${result.manager}).`
  }
  if (result.lines.length === 0) {
    return result.logPath
      ? `Service log ${result.logPath} is empty.`
      : `No log lines recorded for ${result.name}.`
  }
  return result.lines.join('\n')
}
