import { describe, expect, it } from 'vitest'
import type { ConnectionFetchRoute, HostConnectionFetch } from '@deepseek-ai/dsh-client-connection'
import { ROUTE_PATH } from '../src/protocol.ts'
import { createSkillManagerRoute, registerSkillManagerRoute } from '../src/route.ts'
import { SkillManager } from '../src/skill-manager.ts'

const SKILL_DIR = '/tmp/dsh-home/skills'
const manager = () => new SkillManager({ skillDir: SKILL_DIR })

function route(): ConnectionFetchRoute {
  return createSkillManagerRoute(manager())
}

function post(body: unknown, contentType = 'application/json'): Request {
  return new Request(`http://dsh.invalid${ROUTE_PATH}`, {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function send(request: Request): Promise<{ status: number, body: unknown }> {
  const response = await route().fetch(request)
  return { status: response.status, body: await response.json() }
}

describe('Skill Manager route registration', () => {
  it('registers one exact POST route on the owner-only /api channel', () => {
    const registered: ConnectionFetchRoute[] = []
    const registry: HostConnectionFetch = {
      register: (entry) => {
        registered.push(entry)
        return async () => {}
      },
    }
    registerSkillManagerRoute(registry, manager())
    expect(registered).toHaveLength(1)
    // DSH answers 403 to every non-owner principal before an exact /api Fetch route runs.
    expect(registered[0]).toMatchObject({ path: '/api/skill-manager', methods: ['POST'], requestBody: 'buffered' })
  })

  it('keeps the path an exact single segment below /api, which is what DSH\'s owner-only gate covers', () => {
    // Owner-only enforcement is delegated to DSH (ADR-0002): its shared /api handler
    // refuses non-owner principals before an exact route runs. That only holds for an
    // exact path under /api, so a trailing slash, wildcard, parameter or other prefix
    // would move the route outside the gate.
    const { path } = route()
    expect(path).toBe(ROUTE_PATH)
    expect(path).toMatch(/^\/api\/[a-z][a-z0-9-]*$/)
  })
})

describe('Skill Manager route dispatch', () => {
  it('returns the DSH skill directory for an info request', async () => {
    expect(await send(post({ method: 'info' }))).toEqual({
      status: 200,
      body: { ok: true, value: { skillDir: SKILL_DIR } },
    })
  })

  it('rejects an unknown method', async () => {
    expect(await send(post({ method: 'delete-everything' }))).toMatchObject({
      status: 400,
      body: { ok: false, error: { code: 'skill-manager/unknown-method' } },
    })
  })

  it('does not treat inherited object keys as methods', async () => {
    expect(await send(post({ method: 'toString' }))).toMatchObject({
      status: 400,
      body: { ok: false, error: { code: 'skill-manager/unknown-method' } },
    })
  })
})

describe('Skill Manager route input validation', () => {
  it('rejects a body that is not JSON', async () => {
    expect(await send(post('{not json'))).toMatchObject({
      status: 400,
      body: { ok: false, error: { code: 'skill-manager/bad-request' } },
    })
  })

  it('rejects a non-JSON content type', async () => {
    expect(await send(post({ method: 'info' }, 'text/plain'))).toMatchObject({
      status: 415,
      body: { ok: false, error: { code: 'skill-manager/bad-request' } },
    })
  })

  it.each([
    ['an array', []],
    ['null', null],
    ['a missing method', { payload: {} }],
    ['a non-string method', { method: 42 }],
  ])('rejects an envelope that is %s', async (_, envelope) => {
    expect(await send(post(envelope))).toMatchObject({
      status: 400,
      body: { ok: false, error: { code: 'skill-manager/bad-request' } },
    })
  })

  it('rejects a payload for info, which takes none', async () => {
    expect(await send(post({ method: 'info', payload: { path: '/etc' } }))).toMatchObject({
      status: 400,
      body: { ok: false, error: { code: 'skill-manager/bad-request' } },
    })
  })
})
