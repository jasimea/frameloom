import { toast } from 'sonner'

/** Copy text; if the browser refuses (permissions, insecure context) say so instead of failing silently. */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    toast.error('Your browser blocked copying. Select the text and copy it yourself.')
    return false
  }
}
