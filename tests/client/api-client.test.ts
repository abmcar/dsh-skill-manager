import { describe, expect, it } from 'vitest'
import { createSkillManagerApi } from '../../src/client/api-client.ts'

type Sent = { input: string, init: RequestInit }

function fakeFetch(response: Response, sent: Sent[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    sent.push({ input: String(input), init: init ?? {} })
    return response
  }) as typeof fetch
}

describe('Skill Manager API client', () => {
  it('posts a { method, payload } envelope to the document-relative route', async () => {
    const sent: Sent[] = []
    const api = createSkillManagerApi(fakeFetch(Response.json({ ok: true, value: { status: 'ok', skillDir: '/x/skills' } }), sent))
    await expect(api.call('info', undefined)).resolves.toEqual({ ok: true, value: { status: 'ok', skillDir: '/x/skills' } })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.input).toBe('api/skill-manager')
    expect(sent[0]?.init.method).toBe('POST')
    expect(new Headers(sent[0]?.init.headers).get('content-type')).toBe('application/json')
    expect(JSON.parse(String(sent[0]?.init.body))).toEqual({ method: 'info' })
  })

  it('returns a failed result the Host answered with an error status', async () => {
    const body = { ok: false, error: { code: 'skill-manager/bad-request', message: 'nope' } }
    const api = createSkillManagerApi(fakeFetch(Response.json(body, { status: 400 })))
    await expect(api.call('info', undefined)).resolves.toEqual(body)
  })

  it('throws when the request never reached the route (for example a 403 for a non-owner)', async () => {
    const api = createSkillManagerApi(fakeFetch(new Response('forbidden', { status: 403 })))
    await expect(api.call('info', undefined)).rejects.toThrow('HTTP 403')
  })
  it('throws on a JSON body that is not a Skill Manager result', async () => {
    const api = createSkillManagerApi(fakeFetch(Response.json({ error: 'not_found' }, { status: 404 })))
    await expect(api.call('info', undefined)).rejects.toThrow('HTTP 404')
  })
  it.each([
    ['a null value', { ok: true, value: null }],
    ['a missing skillDir', { ok: true, value: { status: 'ok' } }],
    ['a non-string skillDir', { ok: true, value: { status: 'ok', skillDir: 42 } }],
  ])('throws on a malformed info success with %s', async (_, body) => {
    const api = createSkillManagerApi(fakeFetch(Response.json(body)))
    await expect(api.call('info', undefined)).rejects.toThrow('malformed info result')
  })
})
