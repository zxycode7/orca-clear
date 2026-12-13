import { defineFixture } from '../../component-fixtures/component-fixture'
import { TeamEvalReportView } from './TeamEvalReportView'
import { TeamPackReviewDialog } from './TeamPackReviewDialog'
import {
  EVAL_PROMOTION_PREVIEW,
  RULE_PROMOTION_PREVIEW,
  TEAM_EVAL_MATRIX_REPORT
} from './team-packs-eval-fixture-data'
import { FRESH_TEAM_PACK_REPORT, STALE_TEAM_PACK_REPORT } from './team-packs-review-fixture-data'

const NOOP = () => {}

export const teamPackReviewFreshUnapproved = defineFixture({
  width: 960,
  render: () => (
    <div data-messenger-shell="" className="h-[920px] bg-background">
      <TeamPackReviewDialog
        open
        report={FRESH_TEAM_PACK_REPORT}
        onOpenChange={NOOP}
        onApprove={NOOP}
      />
    </div>
  )
})

export const teamPackReviewStaleGate = defineFixture({
  width: 960,
  render: () => (
    <div data-messenger-shell="" className="h-[1020px] bg-background">
      <TeamPackReviewDialog
        open
        report={STALE_TEAM_PACK_REPORT}
        onOpenChange={NOOP}
        onApprove={NOOP}
      />
    </div>
  )
})

export const teamEvalReportMatrix = defineFixture({
  width: 1080,
  render: () => (
    <div data-messenger-shell="" className="bg-background p-5 text-foreground">
      <TeamEvalReportView
        report={TEAM_EVAL_MATRIX_REPORT}
        defaultExpandedVariantIds={['claude-codex-cross']}
        promotionPreview={RULE_PROMOTION_PREVIEW}
        onRequestPromote={NOOP}
        onConfirmPromotion={NOOP}
        onDismissPromotion={NOOP}
      />
    </div>
  )
})

export const teamEvalReportEvalPromotion = defineFixture({
  width: 920,
  render: () => (
    <div data-messenger-shell="" className="bg-background p-5 text-foreground">
      <TeamEvalReportView
        report={TEAM_EVAL_MATRIX_REPORT}
        promotionPreview={EVAL_PROMOTION_PREVIEW}
        onConfirmPromotion={NOOP}
        onDismissPromotion={NOOP}
      />
    </div>
  )
})
