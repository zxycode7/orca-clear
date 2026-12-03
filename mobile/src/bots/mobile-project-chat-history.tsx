import { projectChatCitation } from '../../../src/shared/bots/project-chat-citation'
import { useCallback, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { BottomDrawer } from '../components/bottom-drawer/BottomDrawer'
import { MobileSearchField } from '../components/controls/MobileSearchField'
import { SheetSecondaryButton } from '../components/sheets/SheetSecondaryButton'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { useMobileTranslation, useMobileUiLocale } from '../i18n/use-mobile-translation'
import { intlLocaleFor } from '../i18n/ui-intl-locale'
import { formatEventTime } from '../i18n/event-time-format'
import { spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { useMobileProjectHistoryRead } from './use-mobile-project-history-read'

type Place = { client: RpcClient; groupId: string; threadId?: string }

export function useMobileProjectChatHistory(
  place: Place,
  available: boolean,
  onQuote: (text: string) => void
) {
  const { client, groupId, threadId } = place
  const [target, setTarget] = useState<(Place & { id?: string }) | null>(null)
  const open = useCallback(
    (id?: string) => setTarget({ client, groupId, threadId, id }),
    [client, groupId, threadId]
  )
  const close = useCallback(() => setTarget(null), [])
  const here =
    available &&
    target?.client === client &&
    target.groupId === groupId &&
    target.threadId === threadId
  return {
    search: available ? () => open() : undefined,
    cite: available ? open : undefined,
    sheet: here ? (
      <MobileProjectChatHistorySheet
        key={target.id ?? 'search'}
        {...place}
        initialId={target.id}
        onQuote={(text) => {
          onQuote(text)
          close()
        }}
        onClose={close}
      />
    ) : null
  }
}

function MobileProjectChatHistorySheet({
  client,
  groupId,
  threadId,
  initialId,
  onClose,
  onQuote
}: Place & { initialId?: string; onClose: () => void; onQuote: (text: string) => void }) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const [query, setQuery] = useState('')
  const { page, request, error, busy, read } = useMobileProjectHistoryRead(
    { client, groupId, threadId },
    initialId,
    onClose
  )
  const find = () => read({ query: query.trim() || undefined })
  const title = t('session.terminalMoreKeys.searchHistory', 'Search history')
  const locale = intlLocaleFor(useMobileUiLocale())
  return (
    <BottomDrawer visible fillAvailable onClose={onClose}>
      <SheetHeader
        title={title}
        onClose={onClose}
        onBack={
          request.messageId
            ? { label: t('common.back', 'Back'), onPress: () => void find() }
            : undefined
        }
      />
      {!request.messageId && (
        <MobileSearchField
          value={query}
          placeholder={title}
          onChangeText={setQuery}
          onClear={() => {
            setQuery('')
            void read({})
          }}
          onSubmitEditing={() => void find()}
        />
      )}
      {busy && <Text style={styles.meta}>{t('common.loading', 'Loading…')}</Text>}
      {error && (
        <Text accessibilityRole="alert" style={styles.meta}>
          {error}
        </Text>
      )}
      {page?.entries.map((entry) => {
        const label = entry.authorId === 'owner' ? t('bots.groups.you', 'You') : entry.authorName
        const more = entry.offset + Array.from(entry.text).length
        const detail = !!request.messageId
        const body = (
          <>
            <Text style={styles.meta}>
              {label} · {formatEventTime(entry.createdAt, locale)}
            </Text>
            <Text selectable={detail} style={styles.text} numberOfLines={detail ? undefined : 2}>
              {entry.text}
            </Text>
            {entry.attachments.length > 0 && (
              <Text style={styles.meta}>{entry.attachments.join(', ')}</Text>
            )}
          </>
        )
        return detail ? (
          <View
            key={entry.id}
            style={[styles.row, entry.id === request.messageId && styles.selected]}
          >
            {body}
            {entry.id === request.messageId && (
              <SheetSecondaryButton
                label={t('chat.selectionQuote.action', 'Quote')}
                onPress={() => onQuote(projectChatCitation(label, entry.id))}
              />
            )}
            {entry.id === request.messageId && more < entry.length && (
              <SheetSecondaryButton
                disabled={busy}
                label={t('bots.items.view.showMore', 'Show more')}
                onPress={() => void read({ messageId: entry.id, offset: more })}
              />
            )}
          </View>
        ) : (
          <Pressable
            key={entry.id}
            accessibilityRole="button"
            style={styles.row}
            onPress={() => void read({ messageId: entry.id })}
          >
            {body}
          </Pressable>
        )
      })}
      {page?.entries.length === 0 && (
        <Text style={styles.meta}>{t('common.noMatch.title', 'No matches')}</Text>
      )}
      {page?.nextBefore != null && !request.messageId && (
        <SheetSecondaryButton
          disabled={busy}
          label={t('bots.groups.loadEarlierMessages', 'Load earlier messages')}
          onPress={() => void read({ ...request, before: page.nextBefore ?? undefined })}
        />
      )}
    </BottomDrawer>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  row: { paddingVertical: spacing.md, paddingHorizontal: spacing.sm, gap: spacing.xs },
  selected: { backgroundColor: colors.bgRaised },
  meta: { ...type.meta, color: colors.textSecondary },
  text: { ...type.body, color: colors.textPrimary }
}))
