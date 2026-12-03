import { describe, expect, it } from 'vitest'
import { ROUTE_PATH } from '../src/protocol.ts'
import { createSkillManagerRoute } from '../src/route.ts'
import { manager, pdf } from './support/skill-dir.ts'

function routeOver() {
  const fixture = manager({ 'anthropics/skills/pdf': pdf })
  const route = createSkillManagerRoute(fixture.manager)
  const send = async (body: unknown) => {
    const response = await route.fetch(new Request(`http://dsh.invalid${ROUTE_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }))
    return { status: response.status, body: await response.json() as unknown }
  }
  return { send, manager: fixture.manager }
}

describe('list and uninstall over the route', () => {
  it('lists Managed skills with their local state, then uninstalls once confirmed', async () => {
    const { send, manager: skills } = routeOver()
    await skills.install({ id: 'anthropics/skills/pdf' })
    expect(await send({ method: 'list' })).toMatchObject({ status: 200, body: { ok: true, value: { skills: [{ skill: { id: 'anthropics/skills/pdf' }, local: 'unchanged' }] } } })
    expect(await send({ method: 'uninstall', payload: { id: 'anthropics/skills/pdf' } })).toMatchObject({ status: 200, body: { value: { status: 'confirm', local: 'unchanged' } } })
    expect(await send({ method: 'uninstall', payload: { id: 'anthropics/skills/pdf', confirmed: true } })).toMatchObject({ status: 200, body: { value: { status: 'uninstalled' } } })
    expect(await send({ method: 'list' })).toMatchObject({ body: { value: { skills: [] } } })
  })

  it('maps an unknown Skill ID to skill-manager/not-managed', async () => {
    const { send } = routeOver()
    expect(await send({ method: 'uninstall', payload: { id: 'anthropics/skills/pdf', confirmed: true } })).toMatchObject({ status: 404, body: { ok: false, error: { code: 'skill-manager/not-managed' } } })
  })

  it.each([
    ['a non-boolean confirmation', { id: 'anthropics/skills/pdf', confirmed: 'yes' }],
    ['a non-boolean discardEdits', { id: 'anthropics/skills/pdf', confirmed: true, discardEdits: 1 }],
    ['a path escape', { id: '../../x', confirmed: true }],
    ['no payload', undefined],
  ])('rejects %s', async (_, payload) => {
    const { send } = routeOver()
    expect(await send({ method: 'uninstall', payload })).toMatchObject({ status: 400, body: { ok: false, error: { code: 'skill-manager/bad-request' } } })
  })

  it('accepts a non-Installable Skill ID for Remove record only', async () => {
    const { send } = routeOver()
    // Past validation: the Skill Manager answers that no such record exists.
    expect(await send({ method: 'uninstall', payload: { id: 'mintlify.com/x', confirmed: true, recordOnly: true } })).toMatchObject({ status: 404, body: { ok: false, error: { code: 'skill-manager/not-managed' } } })
    expect(await send({ method: 'uninstall', payload: { id: 'mintlify.com/x', confirmed: true } })).toMatchObject({ status: 400, body: { ok: false, error: { code: 'skill-manager/bad-request' } } })
  })
})

describe('updates over the route', () => {
  it('checks for updates and updates one skill once confirmed', async () => {
    const { send, manager: skills } = routeOver()
    await skills.install({ id: 'anthropics/skills/pdf' })
    expect(await send({ method: 'checkUpdates' })).toMatchObject({
      status: 200, body: { ok: true, value: { failed: [], skills: [{ skill: { id: 'anthropics/skills/pdf' }, remote: { state: 'up-to-date' } }] } },
    })
    expect(await send({ method: 'update', payload: { id: 'anthropics/skills/pdf' } })).toMatchObject({ body: { value: { status: 'confirm', local: 'unchanged' } } })
    expect(await send({ method: 'update', payload: { id: 'anthropics/skills/pdf', confirmed: true } })).toMatchObject({ body: { value: { status: 'updated' } } })
  })

  it.each([
    ['recordOnly', { id: 'anthropics/skills/pdf', confirmed: true, recordOnly: true }],
    ['a non-boolean confirmation', { id: 'anthropics/skills/pdf', confirmed: 1 }],
    ['an uninstallable id', { id: 'mintlify.com/x', confirmed: true }],
  ])('rejects an update with %s', async (_, payload) => {
    const { send } = routeOver()
    expect(await send({ method: 'update', payload })).toMatchObject({ status: 400, body: { ok: false, error: { code: 'skill-manager/bad-request' } } })
  })

  it('rejects a payload for checkUpdates', async () => {
    const { send } = routeOver()
    expect(await send({ method: 'checkUpdates', payload: { all: true } })).toMatchObject({ status: 400 })
  })
})

describe('update all and summary over the route', () => {
  it('lists, runs and summarizes', async () => {
    const { send, manager: skills } = routeOver()
    await skills.install({ id: 'anthropics/skills/pdf' })
    expect(await send({ method: 'summary' })).toMatchObject({ status: 200, body: { value: { updates: 0, checking: false } } })
    expect(await send({ method: 'updateAll', payload: {} })).toMatchObject({ status: 200, body: { value: { status: 'confirm', skills: [] } } })
    expect(await send({ method: 'updateAll', payload: { confirmed: true, ids: ['anthropics/skills/pdf'] } })).toMatchObject({
      status: 200, body: { value: { status: 'done', results: [{ id: 'anthropics/skills/pdf', outcome: 'updated' }] } },
    })
  })

  it.each([
    ['a non-list of ids', { confirmed: true, ids: 'anthropics/skills/pdf' }],
    ['an uninstallable id', { confirmed: true, ids: ['../../x'] }],
    ['a non-boolean confirmation', { confirmed: 'yes' }],
    ['no payload', undefined],
  ])('rejects updateAll with %s', async (_, payload) => {
    const { send } = routeOver()
    expect(await send({ method: 'updateAll', payload })).toMatchObject({ status: 400, body: { ok: false, error: { code: 'skill-manager/bad-request' } } })
  })

  it('rejects a non-boolean summary refresh', async () => {
    const { send } = routeOver()
    expect(await send({ method: 'summary', payload: { refresh: 'yes' } })).toMatchObject({ status: 400 })
  })
})
