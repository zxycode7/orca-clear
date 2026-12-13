import { defineFixture } from '../../component-fixtures/component-fixture'
import { AgendaDagWarRoom } from './AgendaDagWarRoom'
import { AnnotationTray } from './AnnotationTray'
import { EvidenceBundleView } from './EvidenceBundleView'
import { EvidenceSummaryCard } from './EvidenceSummaryCard'
import { RoomSurfaceModeSwitcher } from './RoomSurfaceModeSwitcher'
import {
  EVIDENCE_BUNDLE_ATTENTION,
  EVIDENCE_BUNDLE_BLOCKED,
  EVIDENCE_BUNDLE_READY
} from './living-canvas-evidence-fixture-data'
import {
  FIXTURE_BOTS,
  FIXTURE_TRAY_MEMBERS,
  SAMPLE_ANNOTATIONS,
  WAR_ROOM_RUNS,
  WAR_ROOM_SIX_NODE_AGENDA,
  WAR_ROOM_SUB_WORKTREES
} from './living-canvas-war-room-fixture-data'

const NOOP = () => {}

export const evidenceSummaryCards = defineFixture({
  width: 680,
  render: () => (
    <div
      data-messenger-shell=""
      className="space-y-4 rounded-xl border border-border bg-background p-5 text-foreground"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          Spatial Mode Switcher & Evidence Summary Cards
        </p>
        <RoomSurfaceModeSwitcher mode="canvas" onChange={NOOP} />
      </div>
      <div className="space-y-3">
        <EvidenceSummaryCard
          bundle={EVIDENCE_BUNDLE_READY}
          title="Evidence Bundle & Living Canvas"
          onOpenReview={NOOP}
        />
        <EvidenceSummaryCard
          bundle={EVIDENCE_BUNDLE_ATTENTION}
          title="Visual Polish Pass"
          onOpenReview={NOOP}
        />
        <EvidenceSummaryCard
          bundle={EVIDENCE_BUNDLE_BLOCKED}
          title="Offline Export Containment"
          onOpenReview={NOOP}
        />
      </div>
    </div>
  )
})

export const evidenceBundleReady = defineFixture({
  width: 720,
  render: () => (
    <div
      data-messenger-shell=""
      className="overflow-hidden rounded-xl border border-border bg-background text-foreground"
    >
      <div className="flex min-h-12 items-center justify-between gap-2 border-b border-border px-3">
        <RoomSurfaceModeSwitcher mode="canvas" onChange={NOOP} />
        <span className="text-xs font-medium text-muted-foreground">Evidence bundle</span>
      </div>
      <EvidenceBundleView
        bundle={EVIDENCE_BUNDLE_READY}
        targetBranch="main"
        onAccept={NOOP}
        onExportHtml={NOOP}
        onRequestRework={NOOP}
        onOpenRiskFile={NOOP}
        onOpenGateLog={NOOP}
      />
    </div>
  )
})

export const evidenceBundleBlocked = defineFixture({
  width: 720,
  render: () => (
    <div
      data-messenger-shell=""
      className="overflow-hidden rounded-xl border border-border bg-background text-foreground"
    >
      <div className="flex min-h-12 items-center justify-between gap-2 border-b border-border px-3">
        <RoomSurfaceModeSwitcher mode="canvas" onChange={NOOP} />
        <span className="text-xs font-medium text-muted-foreground">Evidence bundle</span>
      </div>
      <EvidenceBundleView
        bundle={EVIDENCE_BUNDLE_BLOCKED}
        onAccept={NOOP}
        onExportHtml={NOOP}
        onRequestRework={NOOP}
        onOpenRiskFile={NOOP}
        onOpenGateLog={NOOP}
      />
    </div>
  )
})

export const agendaDagWarRoom = defineFixture({
  width: 980,
  render: () => (
    <div
      data-messenger-shell=""
      className="flex h-[690px] flex-col overflow-hidden rounded-xl border border-border bg-background text-foreground"
    >
      <div className="flex min-h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <RoomSurfaceModeSwitcher mode="war-room" onChange={NOOP} />
        <span className="text-xs font-medium text-muted-foreground">War Room</span>
      </div>
      <AgendaDagWarRoom
        plan={WAR_ROOM_SIX_NODE_AGENDA}
        runs={WAR_ROOM_RUNS}
        bots={FIXTURE_BOTS}
        subWorktreeByItem={WAR_ROOM_SUB_WORKTREES}
        initialSelectedNumber={4}
        onReadReport={NOOP}
        onStopNode={NOOP}
      />
    </div>
  )
})

export const annotationTray = defineFixture({
  width: 640,
  render: () => (
    <div
      data-messenger-shell=""
      className="space-y-4 rounded-xl border border-border bg-background p-5 text-foreground"
    >
      <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
        Multi-Modal Annotation Tray (Floating)
      </p>
      <AnnotationTray
        hostId="local"
        groupId="room-orders-export"
        drafts={SAMPLE_ANNOTATIONS}
        members={FIXTURE_TRAY_MEMBERS}
        initialTargetMemberId="builder-core"
        variant="floating"
        onRemove={NOOP}
        onClear={NOOP}
        onJumpToAnchor={NOOP}
        onSendBatch={NOOP}
      />
    </div>
  )
})
