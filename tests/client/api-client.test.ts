import { afterEach, describe, expect, it, vi } from 'vitest'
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
    const api = createSkillManagerApi(fakeFetch(Response.json({ ok: true, value: { skillDir: '/x/skills' } }), sent))
    await expect(api.call('info', undefined)).resolves.toEqual({ ok: true, value: { skillDir: '/x/skills' } })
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
    ['a missing skillDir', { ok: true, value: {} }],
    ['a non-string skillDir', { ok: true, value: { skillDir: 42 } }],
  ])('throws on a malformed info success with %s', async (_, body) => {
    const api = createSkillManagerApi(fakeFetch(Response.json(body)))
    await expect(api.call('info', undefined)).rejects.toThrow('malformed info result')
  })

  it('rethrows an abort that happens while the body is read, instead of reporting a failed HTTP status', async () => {
    const controller = new AbortController()
    const response = Response.json({ ok: true, value: { skillDir: '/x/skills' } })
    const send = (async () => {
      controller.abort()
      return response
    }) as unknown as typeof fetch
    const failure = await createSkillManagerApi(send).call('info', undefined, controller.signal).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(DOMException)
    expect((failure as DOMException).name).toBe('AbortError')
  })
})

describe('Skill Manager API client transport', () => {
  const page = globalThis as { __DSH_TRANSPORT__?: { fetch?: typeof fetch } }

  afterEach(() => {
    delete page.__DSH_TRANSPORT__
    vi.unstubAllGlobals()
  })

  it('sends through the shell-supplied DSH transport when the Host runs elsewhere (worker WebUI)', async () => {
    const carried: Sent[] = []
    const browser = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', browser)
    page.__DSH_TRANSPORT__ = { fetch: fakeFetch(Response.json({ ok: true, value: { skillDir: '/w/skills' } }), carried) }
    await expect(createSkillManagerApi().call('info', undefined)).resolves.toEqual({ ok: true, value: { skillDir: '/w/skills' } })
    expect(carried.map(request => request.input)).toEqual(['api/skill-manager'])
    expect(browser).not.toHaveBeenCalled()
  })

  it('falls back to the browser fetch on a served page', async () => {
    const sent: Sent[] = []
    vi.stubGlobal('fetch', fakeFetch(Response.json({ ok: true, value: { skillDir: '/s/skills' } }), sent))
    await expect(createSkillManagerApi().call('info', undefined)).resolves.toEqual({ ok: true, value: { skillDir: '/s/skills' } })
    expect(sent).toHaveLength(1)
  })
})
