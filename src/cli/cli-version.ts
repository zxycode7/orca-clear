import { CLEAR_DESKTOP_NAME } from '../shared/app-lifecycle/identity/clear-desktop-distribution'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function isCliPackage(value: unknown): value is { version?: unknown; productName?: unknown } {
  return typeof value === 'object' && value !== null
}

// Node-mode CLI code cannot read the package metadata inside app.asar.
function readPackagedCliField(field: 'version' | 'productName', runtimeDir: string): string | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(runtimeDir, '..', 'package.json'), 'utf8'))
    const value = isCliPackage(parsed) ? parsed[field] : null
    return typeof value === 'string' && value.length > 0 ? value : null
  } catch {
    return null
  }
}

export function readOrcaCliVersion(runtimeDir = __dirname): string | null {
  return readPackagedCliField('version', runtimeDir)
}

export function packagedProfileDirectory(): string {
  return readPackagedCliField('productName', __dirname) === CLEAR_DESKTOP_NAME
    ? CLEAR_DESKTOP_NAME
    : 'orca'
}
