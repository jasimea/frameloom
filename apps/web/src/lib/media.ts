/**
 * Files the app makes for one video (AI voiceovers today) carry this tag. They are kept out of the
 * library's main view, grouped under their video, and deleted once no video uses them.
 */
export const GENERATED_TAG = 'ai'

export const isGenerated = (tags: readonly string[]) => tags.includes(GENERATED_TAG)
