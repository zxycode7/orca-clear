import type { CommandSpec } from '../discovery/command-spec'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'

export const BOT_TEAM_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['team', 'validate'],
    summary: 'Validate an open local .orca-team directory or .orca-team.zip archive',
    usage: 'orca team validate [<pack>] [--pack <dir|archive>] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'pack'],
    positionalArgs: ['pack'],
    notes: [
      'Defaults to ./.orca-team when neither a positional path nor --pack is given.',
      'Checks team.json, role SOUL.md files, gate presets, eval cases, and path-traversal safety; exits 1 with structured diagnostics on failure.'
    ],
    examples: ['orca team validate', 'orca team validate --pack ./my-team.orca-team.zip --json']
  },
  {
    path: ['team', 'export'],
    summary: 'Export a sanitized open team pack directory or .orca-team.zip archive',
    usage:
      'orca team export [--pack <dir> | --preset <id>] [--out <path>] [--id <slug>] [--name <text>] [--version <semver>] [--license <spdx>] [--locale zh|en] [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'pack',
      'preset',
      'locale',
      'id',
      'name',
      'version',
      'license',
      'out'
    ],
    notes: [
      'Exports from --preset <builtin-id> or from an existing --pack directory (default ./.orca-team).',
      'Writes a .orca-team.zip archive when --out ends with .orca-team.zip (the default), or a plain directory otherwise. Strips private tokens and host-specific state before writing.'
    ],
    examples: [
      'orca team export --preset hardcore-engineering --out ./hardcore-engineering.orca-team.zip',
      'orca team export --pack ./.orca-team --out ./exported-pack --json'
    ]
  },
  {
    path: ['team', 'import'],
    summary: 'Inspect and apply a local team pack with explicit gate command approval',
    usage:
      'orca team import [<pack>] [--pack <dir|archive>] [--repo <id|path>] [--host <id>] [--dest <dir>] [--approve-gates | --approve-hash <gateId>=<sha256:...>]... [--dry-run] [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'pack',
      'repo',
      'host',
      'dest',
      'approve-gates',
      'approve-hash',
      'dry-run'
    ],
    booleanFlags: ['approve-gates'],
    repeatableFlags: ['approve-hash'],
    positionalArgs: ['pack'],
    notes: [
      'Always inspects role bindings and SHA-256 gate command hashes before applying. With --dry-run, prints the inspection report and exits 0 without writing.',
      'Packs with unapproved or stale shell gates are never applied automatically; review every command and re-run with --approve-gates or repeated --approve-hash <gateId>=<sha256:...>.'
    ],
    examples: [
      'orca team import --pack ./team.orca-team.zip --dry-run',
      'orca team import --pack ./team.orca-team.zip --approve-gates --dest ./.orca-team --json'
    ]
  },
  {
    path: ['team', 'eval'],
    summary: 'Run local team pack evaluation benchmarks and model matrix comparisons',
    usage:
      'orca team eval [<pack>] [--pack <dir|archive>] [--project <dir>] [--case <id>]... [--max-cases <n>] [--max-runs <n>] [--matrix <matrix.json>] [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'pack',
      'project',
      'case',
      'max-cases',
      'max-runs',
      'matrix'
    ],
    repeatableFlags: ['case'],
    positionalArgs: ['pack'],
    notes: [
      'Runs bounded local eval cases from the pack against --project (default current directory) and reports pass rate, first-pass rate, gate failures, auto-repairs, adversarial blockers, turns, and duration.',
      'Pass --matrix <matrix.json> to compare role-to-agent variants side by side. Exits 1 when any case fails.'
    ],
    examples: [
      'orca team eval --pack ./.orca-team --project .',
      'orca team eval --pack ./.orca-team --case auth-fix --matrix ./eval-matrix.json --json'
    ]
  }
]
