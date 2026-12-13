import { OrcaDiagnosticError } from '../errors/orca-diagnostic-error'
import type { VerificationGate } from './project-agenda'

const MAX_ITEM_GATES = 16

export function validateRelativeWorkspacePath(rawPath: string, fieldName: string): string {
  const trimmed = rawPath.trim()
  if (!trimmed || trimmed.includes('\0')) {
    throw new OrcaDiagnosticError('E_WORKSPACE_BOUNDARY', `${fieldName} must be a valid path.`)
  }
  const normalized = trimmed.replaceAll('\\', '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.startsWith('//')) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `${fieldName} "${rawPath}" must be relative to the task workspace.`,
      { details: { field: fieldName } }
    )
  }
  const segments = normalized.split('/')
  if (segments.some((segment) => segment === '..')) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `${fieldName} "${rawPath}" cannot traverse outside the task workspace.`,
      { details: { field: fieldName } }
    )
  }
  return trimmed
}

export function validateVerificationGates(
  gates: readonly VerificationGate[] | undefined,
  itemLabel: string
): void {
  if (!gates?.length) {
    return
  }
  if (gates.length > MAX_ITEM_GATES) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `${itemLabel} cannot declare more than ${MAX_ITEM_GATES} verification gates.`,
      { details: { count: gates.length, max: MAX_ITEM_GATES } }
    )
  }
  const seenIds = new Set<string>()
  for (const gate of gates) {
    if (seenIds.has(gate.id)) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `${itemLabel} has duplicate verification gate id "${gate.id}".`,
        { details: { gateId: gate.id } }
      )
    }
    seenIds.add(gate.id)

    if (gate.kind === 'command' && !gate.command?.trim()) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Command gate "${gate.id}" on ${itemLabel} requires a non-empty command.`,
        { details: { gateId: gate.id } }
      )
    }
    if (gate.kind === 'file-exists') {
      if (!gate.targetPath?.trim()) {
        throw new OrcaDiagnosticError(
          'E_AGENDA_INVALID',
          `File-exists gate "${gate.id}" on ${itemLabel} requires targetPath.`,
          { details: { gateId: gate.id } }
        )
      }
      validateRelativeWorkspacePath(gate.targetPath, `gate "${gate.id}" targetPath`)
    }
    if (gate.kind === 'schema-check') {
      if (!gate.targetPath?.trim() || !gate.schemaPath?.trim()) {
        throw new OrcaDiagnosticError(
          'E_AGENDA_INVALID',
          `Schema-check gate "${gate.id}" on ${itemLabel} requires targetPath and schemaPath.`,
          { details: { gateId: gate.id } }
        )
      }
      validateRelativeWorkspacePath(gate.targetPath, `gate "${gate.id}" targetPath`)
      validateRelativeWorkspacePath(gate.schemaPath, `gate "${gate.id}" schemaPath`)
    }
    if (gate.kind === 'visual-check') {
      if (!gate.command?.trim() && !gate.targetPath?.trim()) {
        throw new OrcaDiagnosticError(
          'E_AGENDA_INVALID',
          `Visual-check gate "${gate.id}" on ${itemLabel} requires command or targetPath.`,
          { details: { gateId: gate.id } }
        )
      }
      if (gate.targetPath?.trim()) {
        validateRelativeWorkspacePath(gate.targetPath, `gate "${gate.id}" targetPath`)
      }
    }
  }
}
