import { currentRoomAgenda } from '../../../src/shared/bots/project-agenda'
import {
  agendaPhaseLabel,
  agendaDecisionLabel
} from '../../../src/shared/bots/project-agenda-labels'
import type { BotGroupTranscript } from '../../../src/shared/bots/bot-group-transcript'
import { CalendarDays, Check, Circle, Ellipsis, ListChecks } from 'lucide-react-native'
import { useState } from 'react'
import type { BotGroup } from '../../../src/shared/bots/bot-group'
import type { RoomAgenda } from '../../../src/shared/bots/project-agenda'
import { ActionSheetModal } from '../components/sheets/ActionSheetModal'
import { NavBarButton } from '../components/nav-bar/NavBarButton'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { randomV4Uuid } from '../platform/random-v4-uuid'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { botFailureMessage } from './bot-failure-message'
import { groupSend } from './bot-group-operations'

function MobileConversationAgenda({
  agendas,
  group,
  threadId,
  client,
  online,
  onRead,
  onError
}: {
  agendas: RoomAgenda[]
  group: BotGroup
  threadId?: string
  client: RpcClient
  online: boolean
  onRead?: (id: string) => void
  onError: (message: string) => void
}) {
  const t = useMobileTranslation()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<string>()
  const entry = agendas.find((a) => a.id === selected) ?? currentRoomAgenda(agendas)

  const plan = entry?.agenda
  const send = async (approve: boolean) => {
    if (approve && (!entry || !plan)) {
      return
    }
    setBusy(true)
    try {
      groupSend.interpret(
        await groupSend.request(client, {
          groupId: group.id,
          threadId,
          revision: group.revision,
          messageId: randomV4Uuid(),
          text: approve
            ? t(
                'agenda.confirmPost',
                'I confirm the assignments and acceptance criteria for {{title}}.',
                { title: plan?.title }
              )
            : t(
                'agenda.requestPost',
                'Draft an agenda from our discussion, with an owner and acceptance criterion for each item.'
              ),
          agendaAction: approve ? { kind: 'approve', plan: entry!.id } : { kind: 'draft' }
        })
      )
    } catch (e) {
      onError(botFailureMessage(e) ?? String(e))
    } finally {
      setBusy(false)
      setOpen(false)
    }
  }
  const title = t('agenda.title', 'Agenda')
  return (
    <>
      <NavBarButton
        icon={CalendarDays}
        active={open}
        accessibilityLabel={title}
        onPress={() => setOpen(true)}
      />
      <ActionSheetModal
        visible={open}
        onClose={() => setOpen(false)}
        title={plan?.title ?? title}
        message={
          plan
            ? [
                agendaPhaseLabel(t, plan.phase),
                plan.decisionReason && agendaDecisionLabel(t, plan.decisionReason),
                t('agenda.receipts', '{{done}} / {{total}} reported', {
                  done: plan.items.filter((i) => i.reported).length,
                  total: plan.items.length
                })
              ]
                .filter(Boolean)
                .join(' · ')
            : t(
                'agenda.empty',
                'Discuss the goal in chat, then ask the lead to draft the assignments here.'
              )
        }
        actions={[
          ...agendas
            .filter((a) => a.id !== entry?.id)
            .map((a) => ({
              id: a.id,
              label: a.agenda.title,
              hint: agendaPhaseLabel(t, a.agenda.phase),
              icon: CalendarDays,
              skipAutoClose: true,
              onPress: () => setSelected(a.id)
            })),
          ...(plan?.items.map((item, i) => ({
            id: item.id,
            label: `#${i + 1} · ${item.task}`,
            hint: [
              item.owner.name,
              item.accept,
              item.after?.length &&
                t('agenda.depends', 'Requires {{items}}', {
                  items: item.after.map((n) => `#${n}`).join(', ')
                }),
              item.blocker
            ]
              .filter(Boolean)
              .join(' · '),
            icon: item.reported ? Check : Circle,
            disabled: !item.receipt || !onRead,
            onPress: () => {
              if (item.receipt) {
                onRead?.(item.receipt)
              }
            }
          })) ?? []),
          ...(plan?.reviewReply && onRead
            ? [
                {
                  label: t('agenda.review', 'Lead review'),
                  onPress: () => onRead(plan.reviewReply!)
                }
              ]
            : []),
          {
            label:
              plan?.phase === 'draft'
                ? t('agenda.confirm', 'Confirm and assign')
                : t('agenda.request', 'Request a draft agenda'),
            icon: CalendarDays,
            disabled: !online || busy || group.archived,
            skipAutoClose: true,
            onPress: () => void send(plan?.phase === 'draft')
          }
        ]}
      />
    </>
  )
}

export function MobileGroupHeaderActions({
  group,
  data,
  threadId,
  client,
  connected,
  setError,
  itemsOnPhone,
  itemsOpen,
  setItemsOpen,
  onRead,
  onMenu
}: {
  group?: BotGroup
  data: BotGroupTranscript | null
  threadId?: string
  client: RpcClient
  connected: boolean
  setError: (message: string) => void
  itemsOnPhone: boolean
  itemsOpen: boolean
  setItemsOpen: (open: boolean) => void
  onRead?: (id: string) => void
  onMenu: () => void
}) {
  const t = useMobileTranslation()
  return (
    <>
      {group?.conversationKind === 'task' && data?.agendas && (
        <MobileConversationAgenda
          agendas={data.agendas}
          group={group}
          threadId={threadId}
          client={client}
          online={connected}
          onRead={onRead}
          onError={setError}
        />
      )}
      {itemsOnPhone ? (
        <NavBarButton
          icon={ListChecks}
          active={itemsOpen}
          accessibilityLabel={t('session.header.items', 'Items')}
          onPress={() => setItemsOpen(true)}
        />
      ) : null}
      <NavBarButton
        icon={Ellipsis}
        accessibilityLabel={t('bots.groups.groupActions', 'Group actions')}
        onPress={onMenu}
      />
    </>
  )
}
