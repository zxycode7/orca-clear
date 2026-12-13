import type { ProjectChatRun } from '../../../../shared/bots/bot-group-transcript'
import type { ProjectAgendaItem } from '../../../../shared/bots/project-agenda'
import type { TechnicalMetaSignal } from './TechnicalMetaChip'

export const DAG_NODE_WIDTH = 198
export const DAG_NODE_HEIGHT = 94
export const DAG_COLUMN_GAP = 40
export const DAG_ROW_GAP = 14
export const DAG_PADDING = 16

export type AgendaDagNodeState = 'passed' | 'running' | 'failed' | 'blocked' | 'queued' | 'pending'

export type AgendaDagPositionedNode = {
  number: number
  item: ProjectAgendaItem
  layer: number
  row: number
  x: number
  y: number
  state: AgendaDagNodeState
  signal: TechnicalMetaSignal
  gatePassed: number
  gateTotal: number
  subWorktreeLabel?: string
}

export type AgendaDagEdge = {
  id: string
  from: number
  to: number
  path: string
}

export type AgendaDagLayout = {
  nodes: readonly AgendaDagPositionedNode[]
  edges: readonly AgendaDagEdge[]
  width: number
  height: number
  layerCount: number
  maxParallel: number
}

function resolveNodeState(
  item: ProjectAgendaItem,
  run: ProjectChatRun | undefined,
  prereqFailed: boolean
): { state: AgendaDagNodeState; signal: TechnicalMetaSignal } {
  const hasFailedReceipt = item.gateReceipts?.some(
    (receipt) => receipt.status === 'failed' || receipt.status === 'timed-out'
  )
  if (item.failed || item.gateState === 'failed' || hasFailedReceipt) {
    return { state: 'failed', signal: 'block' }
  }
  if (item.gateState === 'running' || run?.state === 'running') {
    return { state: 'running', signal: 'attention' }
  }
  if (item.reported) {
    return { state: 'passed', signal: 'pass' }
  }
  if (item.blocker || prereqFailed || run?.state === 'unverified') {
    return { state: 'blocked', signal: 'attention' }
  }
  if (item.dispatch) {
    return { state: 'queued', signal: 'attention' }
  }
  return { state: 'pending', signal: 'neutral' }
}

function resolveGateCounts(item: ProjectAgendaItem): { passed: number; total: number } {
  const configured = (item.gates ?? []).filter((gate) => !gate.disabled)
  const receipts = item.gateReceipts ?? []
  const latestByGate = new Map<string, (typeof receipts)[number]>()
  for (const receipt of receipts) {
    const prev = latestByGate.get(receipt.gateId)
    if (!prev || receipt.attempt >= prev.attempt) {
      latestByGate.set(receipt.gateId, receipt)
    }
  }
  const total = Math.max(configured.length, latestByGate.size)
  let passed = 0
  for (const receipt of latestByGate.values()) {
    if (receipt.status === 'passed') {
      passed += 1
    }
  }
  return { passed, total }
}

export function buildAgendaDagLayout(
  items: readonly ProjectAgendaItem[],
  options: {
    runs?: readonly ProjectChatRun[]
    subWorktreeByItem?: ReadonlyMap<number, string>
  } = {}
): AgendaDagLayout {
  const count = items.length
  if (count === 0) {
    return { nodes: [], edges: [], width: 0, height: 0, layerCount: 0, maxParallel: 0 }
  }

  const layers = new Map<number, number>()
  const visiting = new Set<number>()

  const computeLayer = (num: number): number => {
    const cached = layers.get(num)
    if (cached !== undefined) {
      return cached
    }
    if (visiting.has(num)) {
      return 0
    }
    visiting.add(num)
    const deps = (items[num - 1]?.after ?? []).filter(
      (dep) => Number.isInteger(dep) && dep >= 1 && dep <= count && dep !== num
    )
    let depth = 0
    for (const dep of deps) {
      depth = Math.max(depth, computeLayer(dep) + 1)
    }
    visiting.delete(num)
    layers.set(num, depth)
    return depth
  }

  for (let num = 1; num <= count; num++) {
    computeLayer(num)
  }

  const columns = new Map<number, number[]>()
  let maxLayer = 0
  for (let num = 1; num <= count; num++) {
    const layer = layers.get(num) ?? 0
    maxLayer = Math.max(maxLayer, layer)
    const col = columns.get(layer) ?? []
    col.push(num)
    columns.set(layer, col)
  }

  const rowOf = new Map<number, number>()
  for (let layer = 0; layer <= maxLayer; layer++) {
    const col = columns.get(layer) ?? []
    if (layer > 0) {
      col.sort((a, b) => {
        const avg = (n: number) => {
          const deps = (items[n - 1]?.after ?? []).filter((d) => rowOf.has(d))
          if (deps.length === 0) {
            return n
          }
          return deps.reduce((sum, d) => sum + (rowOf.get(d) ?? 0), 0) / deps.length
        }
        const diff = avg(a) - avg(b)
        return diff !== 0 ? diff : a - b
      })
    }
    col.forEach((num, idx) => rowOf.set(num, idx))
  }

  let maxParallel = 0
  for (const col of columns.values()) {
    maxParallel = Math.max(maxParallel, col.length)
  }

  const contentHeight = maxParallel * DAG_NODE_HEIGHT + Math.max(0, maxParallel - 1) * DAG_ROW_GAP
  const width = DAG_PADDING * 2 + (maxLayer + 1) * DAG_NODE_WIDTH + maxLayer * DAG_COLUMN_GAP
  const height = DAG_PADDING * 2 + contentHeight

  const nodeMap = new Map<number, AgendaDagPositionedNode>()
  const nodes: AgendaDagPositionedNode[] = []

  for (let layer = 0; layer <= maxLayer; layer++) {
    const col = columns.get(layer) ?? []
    const colHeight = col.length * DAG_NODE_HEIGHT + Math.max(0, col.length - 1) * DAG_ROW_GAP
    const yOffset = DAG_PADDING + Math.round((contentHeight - colHeight) / 2)

    col.forEach((num, row) => {
      const item = items[num - 1]!
      const run = options.runs?.find((r) => r.post?.id === item.dispatch)
      const prereqFailed = (item.after ?? []).some((dep) => items[dep - 1]?.failed === true)
      const { state, signal } = resolveNodeState(item, run, prereqFailed)
      const { passed, total } = resolveGateCounts(item)
      const explicitWorktree = options.subWorktreeByItem?.get(num)
      const usesSubWorktree = item.gates?.some((gate) => gate.workingDir === 'sub-worktree')
      const node: AgendaDagPositionedNode = {
        number: num,
        item,
        layer,
        row,
        x: DAG_PADDING + layer * (DAG_NODE_WIDTH + DAG_COLUMN_GAP),
        y: yOffset + row * (DAG_NODE_HEIGHT + DAG_ROW_GAP),
        state,
        signal,
        gatePassed: passed,
        gateTotal: total,
        subWorktreeLabel: explicitWorktree ?? (usesSubWorktree ? 'sub-worktree' : undefined)
      }
      nodeMap.set(num, node)
      nodes.push(node)
    })
  }

  const edges: AgendaDagEdge[] = []
  for (const target of nodes) {
    for (const dep of target.item.after ?? []) {
      const source = nodeMap.get(dep)
      if (!source || source.number === target.number) {
        continue
      }
      const x1 = source.x + DAG_NODE_WIDTH
      const y1 = source.y + DAG_NODE_HEIGHT / 2
      const x2 = target.x
      const y2 = target.y + DAG_NODE_HEIGHT / 2
      const layerSpan = target.layer - source.layer
      const path =
        layerSpan > 1
          ? `M ${x1} ${y1} L ${x2 - DAG_COLUMN_GAP} ${y1} C ${x2 - DAG_COLUMN_GAP * 0.45} ${y1}, ${x2 - DAG_COLUMN_GAP * 0.55} ${y2}, ${x2} ${y2}`
          : (() => {
              const dx = Math.max(20, Math.abs(x2 - x1) * 0.5)
              return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
            })()
      edges.push({
        id: `${source.number}->${target.number}`,
        from: source.number,
        to: target.number,
        path
      })
    }
  }

  return {
    nodes,
    edges,
    width,
    height,
    layerCount: maxLayer + 1,
    maxParallel
  }
}
