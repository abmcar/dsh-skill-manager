import { describe, expect, it } from 'vitest'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { createRpcHandler } from '../src/rpc.ts'
import { SkillManager } from '../src/skill-manager.ts'

const SKILL_DIR = '/tmp/dsh-home/skills'

function peer(kind: string): PeerScope {
  return { principal: { kind } } as unknown as PeerScope
}

function handler() {
  return createRpcHandler(new SkillManager({ skillDir: SKILL_DIR }))
}

const signal = new AbortController().signal

describe('Skill Manager RPC handler', () => {
  it('returns the DSH skill directory to the owner', async () => {
    const result = await handler()('info', undefined, signal, peer('owner'))
    expect(result).toEqual({ ok: true, value: { skillDir: SKILL_DIR } })
  })

  it('rejects a caller that is not the owner without dispatching', async () => {
    const result = await handler()('info', undefined, signal, peer('viewer'))
    expect(result).toMatchObject({ ok: false, error: { code: 'skill-manager/forbidden' } })
    expect(JSON.stringify(result)).not.toContain(SKILL_DIR)
  })

  it('rejects an unknown method', async () => {
    const result = await handler()('delete-everything', undefined, signal, peer('owner'))
    expect(result).toMatchObject({ ok: false, error: { code: 'skill-manager/unknown-method' } })
  })

  it('does not treat inherited object keys as methods', async () => {
    const result = await handler()('toString', undefined, signal, peer('owner'))
    expect(result).toMatchObject({ ok: false, error: { code: 'skill-manager/unknown-method' } })
  })
})
