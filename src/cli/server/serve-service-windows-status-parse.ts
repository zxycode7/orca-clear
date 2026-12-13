import type { WindowsServiceQueryParsed } from './serve-service-windows-spec'

export function isWindowsAccessDenied(code: number | null, output: string): boolean {
  return code === 5 || /access is denied|error\s*5\b/i.test(output)
}

export function parseSchtasksStatusOutput(
  output: string,
  code: number | null
): WindowsServiceQueryParsed {
  if (code === null) {
    return {
      registered: false,
      verdict: 'unverifiable',
      pid: null,
      detail: 'schtasks.exe did not answer',
      lastExitCode: null
    }
  }
  if (code !== 0) {
    if (/cannot find|does not exist|not found/i.test(output)) {
      return {
        registered: false,
        verdict: 'exited',
        pid: null,
        detail: 'not registered',
        lastExitCode: null
      }
    }
    return {
      registered: false,
      verdict: 'unverifiable',
      pid: null,
      detail: output.trim() || `schtasks.exe exited ${String(code)}`,
      lastExitCode: null
    }
  }
  const statusMatch = /^\s*Status:\s*(.+?)\s*$/im.exec(output)?.[1] ?? 'unknown'
  const lastResultRaw = /^\s*Last Result:\s*([^\r\n]+)/im.exec(output)?.[1]?.trim()
  const parsedExit =
    lastResultRaw && /^-?(?:0x[0-9a-f]+|\d+)$/i.test(lastResultRaw)
      ? Number.parseInt(lastResultRaw, lastResultRaw.toLowerCase().startsWith('0x') ? 16 : 10)
      : null
  const normalized = statusMatch.toLowerCase()
  return {
    registered: true,
    verdict: normalized === 'running' ? 'live' : 'exited',
    pid: null,
    detail: normalized,
    lastExitCode: Number.isFinite(parsedExit) ? parsedExit : null
  }
}

export function parseScQueryExOutput(
  output: string,
  code: number | null
): WindowsServiceQueryParsed {
  if (code === null) {
    return {
      registered: false,
      verdict: 'unverifiable',
      pid: null,
      detail: 'sc.exe did not answer',
      lastExitCode: null
    }
  }
  if (code === 1060 || /1060|specified service does not exist/i.test(output)) {
    return {
      registered: false,
      verdict: 'exited',
      pid: null,
      detail: 'not installed',
      lastExitCode: null
    }
  }
  if (code !== 0) {
    return {
      registered: false,
      verdict: 'unverifiable',
      pid: null,
      detail: output.trim() || `sc.exe exited ${String(code)}`,
      lastExitCode: null
    }
  }
  const stateMatch = /^\s*STATE\s*:\s*(\d+)\s+(\S+)/im.exec(output)
  const stateCode = stateMatch ? Number.parseInt(stateMatch[1], 10) : 0
  const stateLabel = stateMatch?.[2]?.toLowerCase() ?? 'unknown'
  const pidRaw = /^\s*PID\s*:\s*(\d+)/im.exec(output)?.[1]
  const pid = pidRaw ? Number.parseInt(pidRaw, 10) || null : null
  const exitRaw = /^\s*WIN32_EXIT_CODE\s*:\s*(\d+)/im.exec(output)?.[1]
  const lastExitCode = exitRaw ? Number.parseInt(exitRaw, 10) : null
  return {
    registered: true,
    verdict: stateCode === 4 || stateLabel === 'running' ? 'live' : 'exited',
    pid,
    detail: stateLabel,
    lastExitCode: Number.isFinite(lastExitCode) ? lastExitCode : null
  }
}
