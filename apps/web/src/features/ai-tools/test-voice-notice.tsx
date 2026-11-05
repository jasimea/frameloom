import { TriangleAlert } from 'lucide-react'

/**
 * Shown when voiceovers would come from the test stand-in (no ElevenLabs key on a test server): it
 * makes a tone with the rhythm of speech, not a voice, which is easy to mistake for a broken feature.
 */
export function TestVoiceNotice() {
  return (
    <div
      role="status"
      data-testid="test-voice-notice"
      className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-sm"
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
      <p>
        <span className="font-medium">Voiceover is a test tone, not a real voice.</span>{' '}
        <span className="text-muted-foreground">
          No voice provider is set up. Add <code className="font-mono text-xs">ELEVENLABS_API_KEY</code> to the server (
          <code className="font-mono text-xs">apps/web/.dev.vars</code> locally) and restart it for real voices.
        </span>
      </p>
    </div>
  )
}
