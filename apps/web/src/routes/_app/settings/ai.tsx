import { createFileRoute } from '@tanstack/react-router'
import { AiSettingsCard } from '@/features/settings/ai-settings-card'
import { SettingsHeader } from '../settings'

export const Route = createFileRoute('/_app/settings/ai')({
  component: () => (
    <>
      <SettingsHeader
        title="AI and models"
        description="Which model the assistant and AI tools use, and the monthly budget."
      />
      <AiSettingsCard />
    </>
  ),
})
