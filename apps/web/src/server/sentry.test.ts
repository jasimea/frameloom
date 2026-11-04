import { describe, expect, it } from 'vitest'
import { buildEnvelope, parseDsn, stackFrames } from './sentry'

describe('sentry', () => {
  it('parses DSNs', () => {
    expect(parseDsn('https://abc123@o42.ingest.sentry.io/4507')).toEqual({
      url: 'https://o42.ingest.sentry.io/api/4507/envelope/',
      key: 'abc123',
    })
    expect(parseDsn('https://k@self.hosted/sentry/12')?.url).toBe('https://self.hosted/sentry/api/12/envelope/')
    expect(parseDsn('')).toBeNull()
    expect(parseDsn('https://o42.ingest.sentry.io/4507')).toBeNull()
    expect(parseDsn('not a url')).toBeNull()
  })

  it('builds a three-line envelope', () => {
    const { body, eventId } = buildEnvelope(
      {
        message: 'boom',
        name: 'TypeError',
        source: 'client',
        url: 'https://app/edit/1',
        stack: 'TypeError: boom\n    at f (https://app/a.js:1:2)',
      },
      'https://k@h/1',
      new Date('2026-11-04T00:00:00Z'),
    )
    const [head, item, event] = body.split('\n').map((l) => JSON.parse(l))
    expect(head.event_id).toBe(eventId)
    expect(item.type).toBe('event')
    expect(event.exception.values[0]).toMatchObject({ type: 'TypeError', value: 'boom' })
    expect(event.tags.source).toBe('client')
  })

  it('parses V8 and Firefox stacks', () => {
    expect(stackFrames('Error\n    at run (https://a/b.js:10:5)\n    at https://a/c.js:1:1')?.frames).toHaveLength(2)
    expect(stackFrames('run@https://a/b.js:10:5')?.frames[0]).toMatchObject({ function: 'run', lineno: 10 })
    expect(stackFrames(undefined)).toBeUndefined()
  })
})
