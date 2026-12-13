import { describe, expect, it } from 'vitest'
import type { BotGroupMessage } from '../../shared/bots/bot-group'
import { isReadOnlyProjectChatSession } from '../../shared/bots/project-chat-session-id'
import { TaskRunContext, taskTurnBody } from './bot-task-turn'
import { createAdversarialAgendaFixture } from './project-agenda-adversarial.test-fixture'
import {
  finishAgendaTurn,
  submitAdversarialCritique,
  submitStructuredAgendaReport,
  submitStructuredAgendaReview
} from './project-agenda-runtime'
import { roomAgendas } from './room-agendas'

type Fixture = ReturnType<typeof createAdversarialAgendaFixture>

function settleTurn(
  groups: Fixture['groups'],
  fixture: Fixture,
  post: BotGroupMessage,
  reply: string
) {
  return finishAgendaTurn(
    groups,
    fixture.room,
    post,
    post.turns[0],
    reply,
    fixture.bots,
    fixture.gateOpts
  )
}

describe('project-agenda-adversarial', () => {
  it('dispatches parallel read-only heterogeneous reviewers, validates critique rules, and delivers when only warning/nit exist', async () => {
    const fixture = createAdversarialAgendaFixture()
    const { room, source } = fixture
    let groups = fixture.groups
    try {
      const workPost = await fixture.approvePlan()
      submitStructuredAgendaReport(groups, room, workPost, workPost.turns[0], {
        item: 1,
        status: 'ok',
        summary: 'Implemented export handler with boundary check.',
        artifacts: [{ kind: 'commit', ref: 'a1b2c3d' }]
      })
      const reviewerPosts = (await settleTurn(groups, fixture, workPost, 'Done.'))!

      expect(reviewerPosts).toHaveLength(2)
      const advPlan = roomAgendas(groups, room.id)[0].agenda
      expect(advPlan.phase).toBe('adversarial-review')
      expect(advPlan.adversarial?.passIndex).toBe(1)
      expect(advPlan.adversarial?.reviewers.every((r) => r.heterogeneous)).toBe(true)

      for (const post of reviewerPosts) {
        expect(isReadOnlyProjectChatSession(post.turns[0].sessionId)).toBe(true)
        const ctx = TaskRunContext.parse(
          JSON.parse(groups.store.pendingContext(post.turns[0].operationId)!)
        )
        expect(ctx.profile.readOnly).toBe(true)
        expect(ctx.adversarialStep?.planId).toBe(source.id)
        const body = taskTurnBody(post, post.turns[0], ctx)
        const prompt = body.blocks[0]?.type === 'text' ? body.blocks[0].text : ''
        expect(prompt).toContain('readOnly=true')
        expect(prompt).toContain('bot agenda critique')
        expect(prompt).not.toContain('MEMORY.md')
        expect(prompt).not.toContain('Orca-Task-Delivery')
      }

      const [archPost, secPost] = reviewerPosts
      expect(() =>
        submitAdversarialCritique(
          groups,
          room,
          archPost,
          { ...archPost.turns[0], sessionId: 'bot-group-member-run-writable' },
          { planId: source.id, verdict: 'approve', findings: [] }
        )
      ).toThrow(/read-only/i)
      expect(() =>
        submitAdversarialCritique(groups, room, archPost, archPost.turns[0], {
          planId: source.id,
          verdict: 'request-changes',
          findings: [{ severity: 'blocking', evidence: 'too short' }]
        })
      ).toThrow()
      expect(() =>
        submitAdversarialCritique(groups, room, secPost, secPost.turns[0], {
          planId: source.id,
          verdict: 'request-changes',
          findings: [
            {
              severity: 'blocking',
              filePath: '../escape.ts',
              evidence: 'Attempted parent directory path traversal in finding.'
            }
          ]
        })
      ).toThrow(/traversal|\.\./i)
      expect(() =>
        submitAdversarialCritique(groups, room, secPost, secPost.turns[0], {
          planId: source.id,
          verdict: 'request-changes',
          findings: [{ severity: 'nit', evidence: 'Prefer renaming local helper variable.' }]
        })
      ).toThrow(/blocking/i)

      submitAdversarialCritique(groups, room, archPost, archPost.turns[0], {
        planId: source.id,
        reviewerId: 'arch-rev',
        verdict: 'approve',
        summary: 'Clean architecture.',
        findings: [{ severity: 'nit', evidence: 'Rename helper variable for clearer intent.' }]
      })
      groups = fixture.restart()
      expect(await settleTurn(groups, fixture, archPost, 'Approved.')).toEqual([])

      submitAdversarialCritique(groups, room, secPost, secPost.turns[0], {
        planId: source.id,
        reviewerId: 'sec-rev',
        verdict: 'approve',
        summary: 'Boundaries validated.',
        findings: [
          {
            severity: 'warning',
            filePath: 'src/export.ts',
            lineStart: 12,
            evidence: 'Consider adding explicit rate limiting for very large batch exports.'
          }
        ]
      })
      const [leadPost] = (await settleTurn(groups, fixture, secPost, 'Looks safe.'))!
      const leadPayload = JSON.parse(leadPost.text)
      expect(leadPayload.adversarialReview.blockingFindings).toEqual([])
      expect(leadPayload.adversarialReview.optionalPolishCounts).toEqual({ warning: 1, nit: 1 })
      expect(leadPayload.adversarialReview.allReviewersFailed).toBe(false)
      expect(await settleTurn(groups, fixture, secPost, 'Replay')).toEqual([])

      submitStructuredAgendaReview(groups, room, leadPost, leadPost.turns[0], {
        planId: source.id,
        verdict: 'deliver',
        summary: 'Verified with heterogeneous approval.'
      })
      await settleTurn(groups, fixture, leadPost, 'Delivered.')
      const finalPlan = roomAgendas(groups, room.id)[0].agenda
      expect(finalPlan.phase).toBe('delivered')
      expect(finalPlan.adversarial?.findings).toHaveLength(2)
    } finally {
      fixture.dispose()
    }
  })

  it('routes blocking filePath:lineStart findings to targeted repair and re-runs adversarial review pass #2', async () => {
    const fixture = createAdversarialAgendaFixture()
    const { groups, room, source } = fixture
    try {
      const workPost = await fixture.approvePlan()
      const [arch1, sec1] = (await settleTurn(groups, fixture, workPost, 'Initial work.'))!

      submitAdversarialCritique(groups, room, arch1, arch1.turns[0], {
        planId: source.id,
        verdict: 'approve',
        findings: []
      })
      await settleTurn(groups, fixture, arch1, 'OK')

      submitAdversarialCritique(groups, room, sec1, sec1.turns[0], {
        planId: source.id,
        verdict: 'request-changes',
        findings: [
          {
            severity: 'blocking',
            itemNumber: 1,
            filePath: 'src/foo.ts',
            lineStart: 42,
            lineEnd: 55,
            evidence: 'Path check skipped symlink resolution, allowing escape outside task root.',
            requiredFix: 'Resolve realpath before containment check.'
          }
        ]
      })
      const [lead1] = (await settleTurn(groups, fixture, sec1, 'Blocked.'))!
      const blocking = JSON.parse(lead1.text).adversarialReview.blockingFindings
      expect(blocking).toHaveLength(1)
      expect(blocking[0]).toMatchObject({ filePath: 'src/foo.ts', lineStart: 42, lineEnd: 55 })

      submitStructuredAgendaReview(groups, room, lead1, lead1.turns[0], {
        planId: source.id,
        verdict: 'repair',
        summary: 'Fix security finding on src/foo.ts:42.',
        repairs: [
          {
            itemNumber: 1,
            category: 'blocking-defect',
            filePath: 'src/foo.ts',
            line: 42,
            evidence: 'Resolve realpath before containment check.'
          }
        ]
      })
      const [repairPost] = (await settleTurn(groups, fixture, lead1, 'Repair.'))!
      expect(repairPost.turns[0].botId).toBe('dev')
      expect(repairPost.text).toContain('src/foo.ts:42')

      const [arch2, sec2] = (await settleTurn(groups, fixture, repairPost, 'Fixed realpath.'))!
      expect(roomAgendas(groups, room.id)[0].agenda.adversarial?.passIndex).toBe(2)

      submitAdversarialCritique(groups, room, arch2, arch2.turns[0], {
        planId: source.id,
        verdict: 'approve',
        findings: []
      })
      await settleTurn(groups, fixture, arch2, 'OK')
      submitAdversarialCritique(groups, room, sec2, sec2.turns[0], {
        planId: source.id,
        verdict: 'approve',
        findings: []
      })
      const [lead2] = (await settleTurn(groups, fixture, sec2, 'Verified.'))!
      expect(JSON.parse(lead2.text).adversarialReview.blockingFindings).toEqual([])
      submitStructuredAgendaReview(groups, room, lead2, lead2.turns[0], {
        planId: source.id,
        verdict: 'deliver',
        summary: 'Verified after repair.'
      })
      await settleTurn(groups, fixture, lead2, 'Delivered.')
      expect(roomAgendas(groups, room.id)[0].agenda.phase).toBe('delivered')
    } finally {
      fixture.dispose()
    }
  })

  it('degrades crashed or timed-out reviewers to abstain and never fakes approval', async () => {
    const fixture = createAdversarialAgendaFixture()
    const { groups, room } = fixture
    try {
      const workPost = await fixture.approvePlan()
      const [archPost, secPost] = (await settleTurn(groups, fixture, workPost, 'Done.'))!
      const crashedArch: BotGroupMessage = {
        ...archPost,
        turns: [{ ...archPost.turns[0], error: 'Reviewer turn timed out' }]
      }
      expect(await settleTurn(groups, fixture, crashedArch, '')).toEqual([])

      const [leadPost] = (await settleTurn(groups, fixture, secPost, 'Unstructured prose only'))!
      const plan = roomAgendas(groups, room.id)[0].agenda
      expect(plan.phase).toBe('review')
      expect(plan.adversarial?.reviewers.every((r) => r.verdict === 'abstain' && r.failed)).toBe(
        true
      )
      const leadPayload = JSON.parse(leadPost.text)
      expect(leadPayload.adversarialReview.allReviewersFailed).toBe(true)
      expect(
        leadPayload.adversarialReview.verdicts.every(
          (v: { verdict: string }) => v.verdict === 'abstain'
        )
      ).toBe(true)
    } finally {
      fixture.dispose()
    }
  })
})
