import { expect, test } from '@stablyai/playwright-test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { pairedRuntimeConnectionFromOffer } from '../../../src/shared/remote-runtime/pairing/paired-runtime-connection'
import { decodePairingOffer } from '../../../src/shared/remote-runtime/pairing/pairing'
import { sendRemoteRuntimeRequestOnSocket } from '../../../src/shared/remote-runtime/requests/remote-runtime-request-socket'
import { ProjectChatHistoryPageSchema } from '../../../src/shared/bots/project-chat-history'
import {
  cliServeProfile,
  startCliServe,
  type CliServe
} from '../remote/paired-runtime/client-hosts/orca-serve-cli-host'
import { seedTaskProject, advanceTaskTarget } from '../fixtures/project-chat-provider/task-project'

test('@golden a standalone Electron host finishes a paired owner’s task while every client is disconnected', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'orca-project-standalone-'))
  let host: CliServe | undefined
  try {
    const { project, provider } = await seedTaskProject(scratch)
    const profile = cliServeProfile(scratch)
    const data = path.join(profile.userDataDir, 'orca-data.json')
    const config = z
      .object({ settings: z.record(z.string(), z.unknown()).optional() })
      .passthrough()
      .parse(JSON.parse(await readFile(data, 'utf8')))
    await writeFile(
      data,
      JSON.stringify({
        ...config,
        settings: { ...config.settings, agentCmdOverrides: { codex: provider } }
      })
    )
    host = await startCliServe(profile, {
      ORCA_SERVE_RUNTIME: 'electron',
      ORCA_BACKGROUND_LAUNCH: '1'
    })
    const { pairing } = z
      .object({ pairing: z.object({ url: z.string().min(1) }) })
      .parse(host.readiness)
    const connection = pairedRuntimeConnectionFromOffer(decodePairingOffer(pairing.url))
    const call = async (method: string, params: Record<string, unknown>) => {
      const answer = await sendRemoteRuntimeRequestOnSocket(connection, method, params, 15_000)
      if (!answer.ok) {
        throw new Error(`${method}: ${answer.error.code}`)
      }
      return answer.result
    }
    const { repo } = z
      .object({ repo: z.object({ id: z.string() }) })
      .parse(await call('repo.add', { path: project, kind: 'git' }))
    const botIds: string[] = []
    for (const name of ['Planner', 'Builder']) {
      const { bot } = z
        .object({ bot: z.object({ id: z.string() }) })
        .parse(await call('bots.create', { name, agent: 'codex', takingOver: true }))
      botIds.push(bot.id)
    }
    const { group } = z.object({ group: z.object({ id: z.string(), revision: z.number() }) }).parse(
      await call('bots.groups.create', {
        name: 'Paired task',
        projectId: repo.id,
        conversationKind: 'task',
        botIds,
        replyMode: { kind: 'bot', botId: botIds[0] },
        memberProfiles: [{ botId: botIds[0], readOnly: true }]
      })
    )
    await call('bots.groups.send', {
      groupId: group.id,
      revision: group.revision,
      messageId: randomUUID(),
      text: 'Prepare the windowless fixture plan.'
    })
    // Each paired request closes its socket. Observe the server directly until the owner reconnects.
    const steps = () => readFile(path.join(scratch, 'steps'), 'utf8').catch(() => '')
    await expect.poll(steps, { timeout: 45000 }).toContain('planner-started')
    await writeFile(path.join(scratch, 'continue'), '')
    await expect.poll(steps, { timeout: 45000 }).toContain('builder-committed')
    await advanceTaskTarget(project)
    await writeFile(path.join(scratch, 'integrate'), '')
    const db = new DatabaseSync(path.join(profile.userDataDir, 'orchestration.db'), {
      readOnly: true
    })
    try {
      await expect
        .poll(
          () =>
            db
              .prepare(
                `SELECT count(*) AS count FROM bot_group_messages m,json_each(m.record,'$.turns') t WHERE group_id=? AND json_extract(t.value,'$.reply')=?`
              )
              .get(group.id, 'Final handoff confirmed.')?.count,
          { timeout: 45000 }
        )
        .toBe(1)
    } finally {
      db.close()
    }
    const history = ProjectChatHistoryPageSchema.parse(
      await call('bots.groups.history', { groupId: group.id, query: 'Git commit' })
    )
    expect(history.entries.filter((row) => row.id.startsWith('git-delivery:'))).toHaveLength(1)
  } finally {
    await host?.stop()
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 })
  }
})
