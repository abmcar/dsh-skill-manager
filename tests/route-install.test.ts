import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ROUTE_PATH } from '../src/protocol.ts'
import { createSkillManagerRoute } from '../src/route.ts'
import { SkillManager } from '../src/skill-manager.ts'
import { createSkillsShClient } from '../src/skills-sh/client.ts'

let skillDir: string

beforeEach(async () => {
  skillDir = join(await mkdtemp(join(tmpdir(), 'skill-manager-route-')), 'skills')
  await mkdir(skillDir)
})

afterEach(async () => {
  await rm(join(skillDir, '..'), { recursive: true, force: true })
})

const snapshot = { files: [{ path: 'SKILL.md', contents: '---\nname: c\ndescription: C\n---\n' }], hash: 'snap' }

function routeOver(reply: () => Response) {
  const urls: string[] = []
  const skillsSh = createSkillsShClient({ maxAttempts: 1, fetch: async (url) => { urls.push(url); return reply() } })
  const route = createSkillManagerRoute(new SkillManager({ skillDir, skillsSh }))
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

describe('install over the route', () => {
  it('installs and then lists the Managed skill', async () => {
    const { send, urls } = routeOver(() => Response.json(snapshot))
    expect(await send({ method: 'install', payload: { id: 'a/b/c' } })).toMatchObject({
      status: 200,
      body: { ok: true, value: { status: 'installed', skill: { id: 'a/b/c', folder: 'c', snapshotHash: 'snap' } } },
    })
    expect(urls).toEqual(['https://www.skills.sh/api/download/a/b/c'])
    expect(await send({ method: 'managed' })).toMatchObject({ status: 200, body: { ok: true, value: { skills: [{ id: 'a/b/c' }] } } })
  })

  it('passes the overwrite intent through', async () => {
    const { send } = routeOver(() => Response.json(snapshot))
    await send({ method: 'install', payload: { id: 'a/b/c' } })
    expect(await send({ method: 'install', payload: { id: 'a/b/c' } })).toMatchObject({ body: { value: { status: 'confirm', reason: 'reinstall' } } })
    expect(await send({ method: 'install', payload: { id: 'a/b/c', overwrite: 'reinstall' } })).toMatchObject({ body: { value: { status: 'installed' } } })
  })

  it.each([
    ['a non-installable Source', { id: 'mintlify.com/mintlify' }],
    ['a path escape', { id: '../../x/y' }],
    ['an unknown intent', { id: 'a/b/c', overwrite: 'yes' }],
    ['an owner without the conflict intent', { id: 'a/b/c', overwrite: 'reinstall', owner: 'x/y/c' }],
    ['a non-string owner', { id: 'a/b/c', overwrite: 'conflict', owner: 1 }],
    ['no payload', undefined],
  ])('rejects %s without calling skills.sh', async (_, payload) => {
    const { send, urls } = routeOver(() => Response.json(snapshot))
    expect(await send({ method: 'install', payload })).toMatchObject({ status: 400, body: { ok: false, error: { code: 'skill-manager/bad-request' } } })
    expect(urls).toEqual([])
  })

  it('maps Source gone to skills-sh/not-found', async () => {
    const { send } = routeOver(() => Response.json({ error: 'not_found' }, { status: 404 }))
    expect(await send({ method: 'install', payload: { id: 'a/b/c' } })).toMatchObject({ status: 502, body: { ok: false, error: { code: 'skills-sh/not-found' } } })
  })

  it('maps an unsafe Snapshot to skill-manager/invalid-snapshot', async () => {
    const { send } = routeOver(() => Response.json({ files: [{ path: '../x', contents: '' }], hash: 'h' }))
    expect(await send({ method: 'install', payload: { id: 'a/b/c' } })).toMatchObject({ status: 502, body: { ok: false, error: { code: 'skill-manager/invalid-snapshot' } } })
    expect(await readdir(skillDir)).toEqual([])
  })

  it('maps a reserved folder to skill-manager/reserved-folder', async () => {
    const { send } = routeOver(() => Response.json(snapshot))
    expect(await send({ method: 'install', payload: { id: 'a/b/.system', overwrite: 'conflict' } })).toMatchObject({ status: 409, body: { ok: false, error: { code: 'skill-manager/reserved-folder' } } })
  })
})
