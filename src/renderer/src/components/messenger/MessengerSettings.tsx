import { ArrowLeft, ChevronRight, SlidersHorizontal } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { setFoldChatReplies, useFoldChatReplies } from '@/lib/project-chat-selection'
import { Button } from '@/components/ui/button'
import { SettingsGroup } from '@/components/settings/section-layout/SettingsGroup'
import { SettingsSwitchRow } from '@/components/settings/form-controls/SettingsFormControls'
import { AppearanceChatSection } from '@/components/settings/appearance/chat/AppearanceChatSection'

export default function MessengerSettings({ onBack }: { onBack: () => void }) {
  const t = useTranslate()
  const fold = useFoldChatReplies()
  const settings = useAppStore((s) => s.settings)
  const update = useAppStore((s) => s.updateSettings)
  return (
    <main
      className="settings-view-shell scrollbar-sleek min-w-0 flex-1 overflow-y-auto bg-background"
      data-messenger-settings=""
    >
      <div className="mx-auto max-w-[720px] space-y-6 px-4 py-6 sm:px-8">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft />
          {t('messenger.messages', 'Messages')}
        </Button>
        <h1 className="text-xl font-semibold">
          {t('messenger.chatSettings', 'Orca Clear chat settings')}
        </h1>
        <SettingsGroup title={t('messenger.messages', 'Messages')}>
          <SettingsSwitchRow
            label={t('messenger.foldReplies', 'Fold long bot replies')}
            checked={fold}
            onChange={() => setFoldChatReplies(!fold)}
          />
        </SettingsGroup>
        {settings && (
          <SettingsGroup title={t('messenger.chatAppearance', 'Chat appearance')}>
            <AppearanceChatSection
              settings={settings}
              updateSettings={update}
              forceVisiblePrimary
            />
          </SettingsGroup>
        )}
        <Button variant="outline" onClick={() => useAppStore.getState().openSettingsPage()}>
          <SlidersHorizontal />
          {t('messenger.advancedSettings', 'All workspace settings')}
          <ChevronRight />
        </Button>
      </div>
    </main>
  )
}
