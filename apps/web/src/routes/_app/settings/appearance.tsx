import { createFileRoute } from '@tanstack/react-router'
import { Card, CardContent } from '@/components/ui/card'
import { type ThemeMode, useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'
import { SettingsHeader } from '../settings'

export const Route = createFileRoute('/_app/settings/appearance')({ component: Appearance })

const themes: { id: ThemeMode; label: string; preview: string }[] = [
  { id: 'dark', label: 'Dark', preview: 'bg-[#09090b]' },
  { id: 'light', label: 'Light', preview: 'bg-white' },
  { id: 'system', label: 'Match system', preview: 'bg-[linear-gradient(90deg,#09090b_50%,#fff_50%)]' },
]

function Appearance() {
  const { mode, setMode } = useTheme()
  return (
    <>
      <SettingsHeader
        title="Appearance"
        description="The video preview always stays dark so colors are judged correctly."
      />
      <Card>
        <CardContent className="grid grid-cols-3 gap-4" role="radiogroup" aria-label="Theme">
          {themes.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={mode === t.id}
              onClick={() => setMode(t.id)}
              className="flex flex-col gap-2 text-left"
              data-testid={`theme-${t.id}`}
            >
              <span className={cn('h-20 rounded-lg border', t.preview, mode === t.id && 'border-2 border-primary')} />
              <span className="text-sm">{t.label}</span>
            </button>
          ))}
        </CardContent>
      </Card>
    </>
  )
}
