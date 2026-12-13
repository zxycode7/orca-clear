import { useMemo, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { CheckCircle2, ChevronLeft, RefreshCw, WifiOff } from 'lucide-react-native'
import {
  NEEDS_YOU_KINDS,
  countNeedsYouItemsByKind,
  sortNeedsYouItems,
  type NeedsYouHostStatus,
  type NeedsYouItem,
  type NeedsYouKind
} from '../../../src/shared/bots/needs-you-feed'
import { MobileStateView } from '../components/feedback/MobileStateView'
import { ListGroup, SectionHeader } from '../components/list/ListGroup'
import { FilterChip } from '../components/nav-bar/FilterChip'
import { NavBar } from '../components/nav-bar/NavBar'
import { NavBarButton } from '../components/nav-bar/NavBarButton'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { layout, radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { MobileNeedsYouRow } from './MobileNeedsYouRow'

const OFFLINE_VIEW_ONLY_LABEL = 'Host offline · view only'
const EMPTY_HOSTS: readonly NeedsYouHostStatus[] = []

type FilterKind = 'all' | NeedsYouKind

const FILTER_KINDS: readonly FilterKind[] = ['all', ...NEEDS_YOU_KINDS]

export type MobileNeedsYouScreenProps = {
  items: readonly NeedsYouItem[]
  hosts?: readonly NeedsYouHostStatus[]
  loading?: boolean
  refreshing?: boolean
  onRefresh?: () => void
  onBack?: () => void
  onSelectItem: (item: NeedsYouItem) => void
  onOpenEvidence?: (item: NeedsYouItem) => void
}

function shortKindLabel(t: ReturnType<typeof useMobileTranslation>, kind: FilterKind): string {
  switch (kind) {
    case 'all':
      return t('needsYou.filter.all', 'All')
    case 'clarification-or-approval':
      return t('needsYou.mobile.clarify', 'Clarify')
    case 'agenda-draft':
      return t('needsYou.mobile.agenda', 'Agenda')
    case 'decision-required':
      return t('needsYou.mobile.decision', 'Decision')
    case 'evidence-ready':
      return t('needsYou.mobile.evidence', 'Evidence')
  }
}

export function MobileNeedsYouScreen({
  items,
  hosts = EMPTY_HOSTS,
  loading = false,
  refreshing = false,
  onRefresh,
  onBack,
  onSelectItem,
  onOpenEvidence
}: MobileNeedsYouScreenProps) {
  const insets = useSafeAreaInsets()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const [kindFilter, setKindFilter] = useState<FilterKind>('all')

  const sortedItems = useMemo(() => sortNeedsYouItems(items), [items])
  const countsByKind = useMemo(() => countNeedsYouItemsByKind(sortedItems), [sortedItems])
  const hostById = useMemo(() => new Map(hosts.map((host) => [host.hostId, host])), [hosts])
  const offlineHosts = useMemo(() => hosts.filter((host) => host.state === 'offline'), [hosts])
  const visibleItems = useMemo(
    () =>
      kindFilter === 'all' ? sortedItems : sortedItems.filter((item) => item.kind === kindFilter),
    [sortedItems, kindFilter]
  )

  const subtitle =
    sortedItems.length === 0
      ? t('needsYou.mobile.allClearShort', 'All clear')
      : t('needsYou.mobile.pendingCount', '{{count}} pending', { count: sortedItems.length })

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <NavBar
        grouped
        title={t('needsYou.inboxTitle', 'Needs You')}
        subtitle={subtitle}
        refreshing={refreshing}
        leading={
          onBack ? (
            <NavBarButton
              icon={ChevronLeft}
              accessibilityLabel={t('common.back', 'Back')}
              onPress={onBack}
            />
          ) : undefined
        }
        trailing={
          onRefresh ? (
            <NavBarButton
              icon={RefreshCw}
              accessibilityLabel={t('common.refresh', 'Refresh')}
              disabled={refreshing}
              onPress={onRefresh}
            />
          ) : undefined
        }
        accessory={
          sortedItems.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterRow}
            >
              {FILTER_KINDS.map((kind) => {
                const count = kind === 'all' ? sortedItems.length : countsByKind[kind]
                return (
                  <FilterChip
                    key={kind}
                    label={`${shortKindLabel(t, kind)} ${count}`}
                    active={kindFilter === kind}
                    onPress={() => setKindFilter(kind)}
                  />
                )
              })}
            </ScrollView>
          ) : undefined
        }
      />

      {loading && sortedItems.length === 0 ? (
        <MobileStateView
          loading
          title={t('needsYou.mobile.loading', 'Checking connected projects...')}
          bottomInset={insets.bottom}
        />
      ) : sortedItems.length === 0 ? (
        <MobileStateView
          icon={CheckCircle2}
          title={t('needsYou.emptyTitle', 'All clear · No items need your decision')}
          message={t(
            'needsYou.mobile.emptyBody',
            'Clarifications, agenda drafts, escalations, and evidence bundles across projects will appear here.'
          )}
          bottomInset={insets.bottom}
        />
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
          showsVerticalScrollIndicator={false}
        >
          {offlineHosts.length > 0 ? (
            <View style={styles.offlineBanner}>
              <WifiOff size={14} color={colors.textMuted} />
              <Text style={styles.offlineBannerText}>
                {t('needsYou.offlineBadge', 'Host offline · view only')}
              </Text>
              <Text style={styles.offlineBannerHost} numberOfLines={1}>
                {offlineHosts.map((host) => host.hostLabel ?? host.hostId).join(', ')}
              </Text>
            </View>
          ) : null}

          {visibleItems.length === 0 ? (
            <MobileStateView
              title={t('needsYou.noFilterMatches', 'No items match the current filter.')}
              action={{
                label: t('needsYou.resetFilters', 'Reset filters'),
                onPress: () => setKindFilter('all')
              }}
            />
          ) : (
            <>
              <SectionHeader
                first
                title={t('needsYou.mobile.queueHeading', 'Priority queue')}
                count={visibleItems.length}
              />
              <ListGroup>
                {visibleItems.map((item) => {
                  const host = hostById.get(item.hostId)
                  const readOnly = item.readOnly === true || host?.state === 'offline'
                  const badge =
                    host?.state === 'offline'
                      ? host.badge
                      : (item.offlineBadge ?? OFFLINE_VIEW_ONLY_LABEL)
                  return (
                    <MobileNeedsYouRow
                      key={item.id}
                      item={item}
                      kindLabel={shortKindLabel(t, item.kind)}
                      readOnly={readOnly}
                      offlineBadge={badge}
                      onSelectItem={onSelectItem}
                      onOpenEvidence={onOpenEvidence}
                    />
                  )
                })}
              </ListGroup>
            </>
          )}
        </ScrollView>
      )}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  screen: { flex: 1, backgroundColor: colors.groupedPage },
  filterRow: { paddingHorizontal: layout.screenInset, gap: spacing.sm },
  scroll: { flex: 1 },
  content: { paddingHorizontal: layout.groupInset, paddingTop: spacing.sm },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.control,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  offlineBannerText: { ...type.badge, color: colors.textSecondary },
  offlineBannerHost: { ...type.meta, flex: 1, color: colors.textMuted, textAlign: 'right' }
}))
