import { describe, expect, it } from 'vitest'
import { ROUTE_PATH } from '../src/protocol.ts'
import { createSkillManagerRoute } from '../src/route.ts'
import { SkillManager } from '../src/skill-manager.ts'
import { createSkillsShClient, type FetchLike } from '../src/skills-sh/client.ts'

function routeOver(fetch: FetchLike) {
  const urls: string[] = []
  const skillsSh = createSkillsShClient({
    maxAttempts: 2,
    sleep: async () => {},
    fetch: async (input, init) => {
      urls.push(input)
      return fetch(input, init)
    },
  })
  const route = createSkillManagerRoute(new SkillManager({ skillDir: '/tmp/dsh/skills', skillsSh }))
  const send = async (body: unknown) => {
    const response = await route.fetch(new Request(`http://dsh.invalid${ROUTE_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }))
    return { status: response.status, body: await response.json() as unknown }
  }
  return { send, urls }
}

const searchBody = {
  skills: [{ id: 'a/b/c', source: 'a/b', skillId: 'c', name: 'C', installs: 7 }],
}

describe('search over the route', () => {
  it('returns mapped results', async () => {
    const { send, urls } = routeOver(async () => Response.json(searchBody))
    expect(await send({ method: 'search', payload: { query: '  react ' } })).toEqual({
      status: 200,
      body: {
        ok: true,
        value: {
          query: 'react',
          results: [{ id: 'a/b/c', source: 'a/b', slug: 'c', name: 'C', installs: 7, installable: true, pageUrl: 'https://skills.sh/a/b/c' }],
        },
      },
    })
    expect(urls).toEqual(['https://www.skills.sh/api/search?q=react&limit=100'])
  })

  it.each([
    ['no payload', undefined],
    ['a non-string query', { query: 1 }],
    ['a too-short query', { query: ' a ' }],
    ['a too-long query', { query: 'x'.repeat(201) }],
  ])('rejects %s without calling skills.sh', async (_, payload) => {
    const { send, urls } = routeOver(async () => Response.json(searchBody))
    expect(await send({ method: 'search', payload })).toMatchObject({
      status: 400,
      body: { ok: false, error: { code: 'skill-manager/bad-request' } },
    })
    expect(urls).toEqual([])
  })

  it('maps an unreachable skills.sh to skills-sh/network', async () => {
    const { send } = routeOver(async () => { throw new TypeError('fetch failed') })
    expect(await send({ method: 'search', payload: { query: 'react' } })).toMatchObject({
      status: 502,
      body: { ok: false, error: { code: 'skills-sh/network' } },
    })
  })

  it('maps a rate limit to skills-sh/rate-limited', async () => {
    const { send } = routeOver(async () => Response.json({}, { status: 429 }))
    expect(await send({ method: 'search', payload: { query: 'react' } })).toMatchObject({
      status: 502,
      body: { ok: false, error: { code: 'skills-sh/rate-limited' } },
    })
  })

  it('passes on how long skills.sh asked to wait', async () => {
    const { send } = routeOver(async () => Response.json({}, { status: 429, headers: { 'retry-after': '120' } }))
    expect(await send({ method: 'search', payload: { query: 'react' } })).toMatchObject({
      status: 502,
      body: { ok: false, error: { code: 'skills-sh/rate-limited', retryAfterMs: 120_000 } },
    })
  })
})

describe('the describe method over the route', () => {
  it('returns the page details', async () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      '@type': 'SoftwareApplication', description: 'Does C', publisher: { name: 'a' }, interactionStatistic: { userInteractionCount: 9 },
    })}</script>`
    const { send, urls } = routeOver(async () => new Response(html, { headers: { 'content-type': 'text/html' } }))
    expect(await send({ method: 'describe', payload: { id: 'a/b/c' } })).toEqual({
      status: 200,
      body: { ok: true, value: { id: 'a/b/c', description: 'Does C', installs: 9, publisher: 'a' } },
    })
    expect(urls).toEqual(['https://www.skills.sh/a/b/c'])
  })

  it.each([
    ['a non-installable Source', { id: 'mintlify.com/mintlify' }],
    ['a path escape', { id: '../../x/y' }],
    ['a non-string id', { id: ['a/b/c'] }],
  ])('rejects %s without calling skills.sh', async (_, payload) => {
    const { send, urls } = routeOver(async () => new Response(''))
    expect(await send({ method: 'describe', payload })).toMatchObject({
      status: 400,
      body: { ok: false, error: { code: 'skill-manager/bad-request' } },
    })
    expect(urls).toEqual([])
  })

  it('maps a missing page to skills-sh/not-found', async () => {
    const { send } = routeOver(async () => Response.json({ error: 'not_found' }, { status: 404 }))
    expect(await send({ method: 'describe', payload: { id: 'a/b/c' } })).toMatchObject({
      status: 502,
      body: { ok: false, error: { code: 'skills-sh/not-found' } },
    })
  })
})

describe('cancelled calls', () => {
  it('finish quietly when the page has gone', async () => {
    const controller = new AbortController()
    const skillsSh = createSkillsShClient({
      fetch: async (_input, init) => new Promise<Response>((_resolve, reject) => {
        if (init.signal?.aborted) reject(init.signal.reason as Error)
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error))
      }),
    })
    const route = createSkillManagerRoute(new SkillManager({ skillDir: '/tmp/dsh/skills', skillsSh }))
    const started = route.fetch(new Request(`http://dsh.invalid${ROUTE_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'search', payload: { query: 'react' } }),
      signal: controller.signal,
    }))
    setTimeout(() => controller.abort(), 5)
    const response = await started
    expect(response.status).toBe(499)
    expect(await response.json()).toMatchObject({ ok: false, error: { code: 'skill-manager/cancelled' } })
  })
})
