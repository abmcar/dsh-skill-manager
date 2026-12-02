import { describe, expect, it } from 'vitest'
import { OFFICIAL_BASE_URLS, SkillsShError, createSkillsShClient, type SkillsShClientOptions } from '../src/skills-sh/client.ts'

type Reply = Response | Error | ((url: string, init: RequestInit) => Promise<Response>)

/** A scripted fake skills.sh: answers each request with the next reply and records every URL asked for. */
function fakeSkillsSh(...replies: Reply[]) {
  const urls: string[] = []
  const sleeps: number[] = []
  const fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = String(input)
    urls.push(url)
    const next = replies.shift()
    if (next === undefined) throw new Error(`unexpected request ${url}`)
    if (next instanceof Error) throw next
    if (typeof next === 'function') return next(url, init)
    return next
  }
  const options = (overrides: Partial<SkillsShClientOptions> = {}): SkillsShClientOptions => ({
    fetch,
    sleep: async (ms: number) => { sleeps.push(ms) },
    random: () => 0.5,
    ...overrides,
  })
  return { urls, sleeps, options }
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers })
const text = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html', ...headers } })

async function failure(promise: Promise<unknown>): Promise<SkillsShError> {
  try {
    await promise
  } catch (error: unknown) {
    if (error instanceof SkillsShError) return error
    throw error
  }
  throw new Error('expected a SkillsShError')
}

describe('skills.sh network client: success', () => {
  it('fetches JSON from www.skills.sh first', async () => {
    const fake = fakeSkillsSh(json({ hello: 'world' }))
    const client = createSkillsShClient(fake.options())
    expect(await client.getJson('/api/search?q=react')).toEqual({ hello: 'world' })
    expect(fake.urls).toEqual(['https://www.skills.sh/api/search?q=react'])
  })

  it('fetches text', async () => {
    const fake = fakeSkillsSh(text('<html></html>'))
    const client = createSkillsShClient(fake.options())
    expect(await client.getHtml('/a/b/c')).toBe('<html></html>')
  })

  it('only ever talks to the two official hosts by default', () => {
    expect(OFFICIAL_BASE_URLS).toEqual(['https://www.skills.sh', 'https://skills.sh'])
  })
})

describe('skills.sh network client: redirects', () => {
  const redirect = (location: string) => new Response(null, { status: 308, headers: { location } })

  it('follows a redirect between the official hosts', async () => {
    const fake = fakeSkillsSh(redirect('https://skills.sh/a/b/c'), text('page'))
    const client = createSkillsShClient(fake.options())
    expect(await client.getHtml('/a/b/c')).toBe('page')
    expect(fake.urls).toEqual(['https://www.skills.sh/a/b/c', 'https://skills.sh/a/b/c'])
  })

  it('refuses a redirect to any other host', async () => {
    const fake = fakeSkillsSh(redirect('https://evil.example.com/a'))
    const client = createSkillsShClient(fake.options())
    expect((await failure(client.getHtml('/a'))).kind).toBe('bad-response')
    expect(fake.urls).toEqual(['https://www.skills.sh/a'])
  })

  it('stops after too many redirects', async () => {
    const fake = fakeSkillsSh(...Array.from({ length: 6 }, () => redirect('https://skills.sh/a')))
    const client = createSkillsShClient(fake.options({ maxAttempts: 1 }))
    expect((await failure(client.getHtml('/a'))).kind).toBe('bad-response')
  })
})

describe('skills.sh network client: retries and host fallback', () => {
  it('retries a network error on the other official host', async () => {
    const fake = fakeSkillsSh(new TypeError('fetch failed'), json({ ok: 1 }))
    const client = createSkillsShClient(fake.options())
    expect(await client.getJson('/api/x')).toEqual({ ok: 1 })
    expect(fake.urls).toEqual(['https://www.skills.sh/api/x', 'https://skills.sh/api/x'])
  })

  it('retries a 5xx with exponential backoff', async () => {
    const fake = fakeSkillsSh(json({}, 503), json({}, 502), json({ ok: 1 }))
    const client = createSkillsShClient(fake.options({ baseDelayMs: 100 }))
    expect(await client.getJson('/api/x')).toEqual({ ok: 1 })
    // random() = 0.5 → jitter factor 1: 100, then 200.
    expect(fake.sleeps).toEqual([100, 200])
    expect(fake.urls).toEqual(['https://www.skills.sh/api/x', 'https://skills.sh/api/x', 'https://www.skills.sh/api/x'])
  })

  it('keeps the jittered backoff under the ceiling', async () => {
    const fake = fakeSkillsSh(json({}, 500), json({ ok: 1 }))
    const client = createSkillsShClient(fake.options({ baseDelayMs: 1000, maxDelayMs: 1000, random: () => 0.99 }))
    await client.getJson('/api/x')
    expect(fake.sleeps).toEqual([1000])
  })

  it('gives up with a network error after the last attempt', async () => {
    const fake = fakeSkillsSh(json({}, 500), json({}, 500), json({}, 500))
    const client = createSkillsShClient(fake.options({ maxAttempts: 3 }))
    const error = await failure(client.getJson('/api/x'))
    expect(error.kind).toBe('network')
    expect(fake.urls).toHaveLength(3)
  })

  it('treats a hung request as a network error after the timeout', async () => {
    const hang = (_: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error))
    })
    const fake = fakeSkillsSh(hang)
    const client = createSkillsShClient(fake.options({ timeoutMs: 5, maxAttempts: 1 }))
    expect((await failure(client.getJson('/api/x'))).kind).toBe('network')
  })
})

describe('skills.sh network client: rate limiting', () => {
  it('honours Retry-After in seconds on a 429', async () => {
    const fake = fakeSkillsSh(json({}, 429, { 'retry-after': '2' }), json({ ok: 1 }))
    const client = createSkillsShClient(fake.options({ baseDelayMs: 100 }))
    expect(await client.getJson('/api/x')).toEqual({ ok: 1 })
    expect(fake.sleeps).toEqual([2000])
  })

  it('honours Retry-After as an HTTP date', async () => {
    const now = Date.parse('2026-12-02T00:00:00Z')
    const fake = fakeSkillsSh(json({}, 429, { 'retry-after': new Date(now + 3000).toUTCString() }), json({ ok: 1 }))
    const client = createSkillsShClient(fake.options({ now: () => now }))
    await client.getJson('/api/x')
    expect(fake.sleeps).toEqual([3000])
  })

  it('reports rate-limited when skills.sh asks to wait longer than the cap', async () => {
    const fake = fakeSkillsSh(json({}, 429, { 'retry-after': '3600' }))
    const client = createSkillsShClient(fake.options({ maxRetryAfterMs: 10_000 }))
    const error = await failure(client.getJson('/api/x'))
    expect(error.kind).toBe('rate-limited')
    expect(error.retryAfterMs).toBe(3_600_000)
    expect(fake.sleeps).toEqual([])
  })

  it('reports rate-limited when every attempt is a 429', async () => {
    const fake = fakeSkillsSh(json({}, 429), json({}, 429))
    const client = createSkillsShClient(fake.options({ maxAttempts: 2 }))
    expect((await failure(client.getJson('/api/x'))).kind).toBe('rate-limited')
  })
})

describe('skills.sh network client: shared cooldown', () => {
  it('holds back every later call until a 429\'s Retry-After has passed', async () => {
    const fake = fakeSkillsSh(json({}, 429, { 'retry-after': '10' }), json({ ok: 1 }))
    const client = createSkillsShClient(fake.options({ maxAttempts: 1, now: () => 0 }))
    expect((await failure(client.getJson('/api/a'))).kind).toBe('rate-limited')
    // Another call (another description) waits out the same cooldown before reaching skills.sh.
    expect(await client.getJson('/api/b')).toEqual({ ok: 1 })
    expect(fake.sleeps).toEqual([10_000])
  })

  it('checks the cooldown again when another call extends it during the wait', async () => {
    const fake = fakeSkillsSh(json({}, 429, { 'retry-after': '1' }), json({}, 429, { 'retry-after': '20' }))
    let sleeps = 0
    const client = createSkillsShClient(fake.options({
      maxAttempts: 1,
      maxRetryAfterMs: 10_000,
      now: () => 0,
      // While the second call waits, a third one is rate-limited for longer.
      sleep: async () => {
        if (sleeps++ === 0) await client.getJson('/api/c').catch(() => {})
      },
    }))
    await failure(client.getJson('/api/a'))
    const error = await failure(client.getJson('/api/b'))
    expect(error).toMatchObject({ kind: 'rate-limited', retryAfterMs: 20_000 })
    expect(fake.urls.map(url => new URL(url).pathname)).toEqual(['/api/a', '/api/c'])
  })

  it('ignores a Retry-After too large to represent', async () => {
    const fake = fakeSkillsSh(json({}, 429, { 'retry-after': '9'.repeat(400) }), json({ ok: 1 }))
    const client = createSkillsShClient(fake.options({ maxAttempts: 1, now: () => 0 }))
    await failure(client.getJson('/api/a'))
    // No permanent cooldown: the next call reaches skills.sh.
    expect(await client.getJson('/api/b')).toEqual({ ok: 1 })
  })

  it('holds back a redirect hop while another call\'s cooldown runs', async () => {
    let rateLimit = async (): Promise<void> => {}
    const fake = fakeSkillsSh(
      async () => {
        // While this request is answered, another call is rate-limited for a minute.
        await rateLimit()
        return new Response(null, { status: 308, headers: { location: 'https://www.skills.sh/a/b/c' } })
      },
      json({}, 429, { 'retry-after': '60' }),
    )
    const client = createSkillsShClient(fake.options({ now: () => 0 }))
    rateLimit = async () => { await failure(client.getJson('/api/other')) }
    const error = await failure(client.getHtml('/a/b/c'))
    expect(error).toMatchObject({ kind: 'rate-limited', retryAfterMs: 60_000 })
    // The redirected GET never went out.
    expect(fake.urls).toHaveLength(2)
  })

  it('fails later calls at once while a cooldown longer than the cap runs', async () => {
    const fake = fakeSkillsSh(json({}, 429, { 'retry-after': '3600' }))
    const client = createSkillsShClient(fake.options({ maxRetryAfterMs: 10_000, now: () => 0 }))
    await failure(client.getJson('/api/a'))
    const error = await failure(client.getJson('/api/b'))
    expect(error).toMatchObject({ kind: 'rate-limited', retryAfterMs: 3_600_000 })
    expect(fake.urls).toHaveLength(1)
  })
})

describe('skills.sh network client: pages', () => {
  it('refuses a page request answered with JSON', async () => {
    const fake = fakeSkillsSh(json({ error: 'proxy says no' }))
    const client = createSkillsShClient(fake.options())
    expect((await failure(client.getHtml('/a/b/c'))).kind).toBe('bad-response')
  })
})

describe('skills.sh network client: 503 and body size', () => {
  it('honours Retry-After on a 503', async () => {
    const fake = fakeSkillsSh(json({}, 503, { 'retry-after': '5' }), json({ ok: 1 }))
    const client = createSkillsShClient(fake.options({ baseDelayMs: 100 }))
    await client.getJson('/api/x')
    expect(fake.sleeps).toEqual([5000])
  })

  it('maps a body larger than the limit to bad-response without retrying', async () => {
    const fake = fakeSkillsSh(text('x'.repeat(2048)))
    const client = createSkillsShClient(fake.options({ maxBodyBytes: 1024 }))
    expect((await failure(client.getHtml('/a'))).kind).toBe('bad-response')
    expect(fake.urls).toHaveLength(1)
  })

  it('refuses a declared length over the limit before reading', async () => {
    const fake = fakeSkillsSh(text('small', 200, { 'content-length': '999999' }))
    const client = createSkillsShClient(fake.options({ maxBodyBytes: 1024 }))
    expect((await failure(client.getHtml('/a'))).kind).toBe('bad-response')
  })

  it('decodes multi-byte text split across chunks', async () => {
    const bytes = new TextEncoder().encode('技能')
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 2))
        controller.enqueue(bytes.slice(2))
        controller.close()
      },
    })
    const fake = fakeSkillsSh(new Response(stream))
    expect(await createSkillsShClient(fake.options()).getHtml('/a')).toBe('技能')
  })
})

describe('skills.sh network client: typed outcomes', () => {
  it('maps a 404 to not-found without retrying', async () => {
    const fake = fakeSkillsSh(json({ error: 'not_found' }, 404))
    const client = createSkillsShClient(fake.options())
    expect((await failure(client.getJson('/api/download/a/b/c'))).kind).toBe('not-found')
    expect(fake.urls).toHaveLength(1)
  })

  it('maps another 4xx to bad-response without retrying', async () => {
    const fake = fakeSkillsSh(json({ error: 'bad' }, 400))
    const client = createSkillsShClient(fake.options())
    expect((await failure(client.getJson('/api/x'))).kind).toBe('bad-response')
    expect(fake.urls).toHaveLength(1)
  })

  it('maps a body that is not JSON to bad-response', async () => {
    const fake = fakeSkillsSh(text('<html>oops</html>'))
    const client = createSkillsShClient(fake.options())
    expect((await failure(client.getJson('/api/x'))).kind).toBe('bad-response')
  })

  it('rethrows the caller abort instead of retrying', async () => {
    const controller = new AbortController()
    const fake = fakeSkillsSh(async () => {
      controller.abort()
      throw new DOMException('aborted', 'AbortError')
    })
    const client = createSkillsShClient(fake.options())
    await expect(client.getJson('/api/x', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fake.urls).toHaveLength(1)
  })
})

describe('skills.sh network client: mirror base URL', () => {
  it('sends every request to the configured mirror only', async () => {
    const fake = fakeSkillsSh(new TypeError('fetch failed'), json({ ok: 1 }))
    const client = createSkillsShClient(fake.options({ mirrorUrl: 'https://mirror.example.com/skills/' }))
    expect(await client.getJson('/api/x?q=1')).toEqual({ ok: 1 })
    expect(fake.urls).toEqual([
      'https://mirror.example.com/skills/api/x?q=1',
      'https://mirror.example.com/skills/api/x?q=1',
    ])
  })

  it('ignores a blank mirror', async () => {
    const fake = fakeSkillsSh(json({ ok: 1 }))
    const client = createSkillsShClient(fake.options({ mirrorUrl: '   ' }))
    await client.getJson('/api/x')
    expect(fake.urls).toEqual(['https://www.skills.sh/api/x'])
  })

  it.each(['https://m.example.com/?', 'https://m.example.com/x#', 'ftp://mirror.example.com', 'not a url', 'https://user:pw@mirror.example.com', 'https://m.example.com/?q=1'])(
    'rejects an unusable mirror %s', (mirrorUrl) => {
      const fake = fakeSkillsSh()
      expect(() => createSkillsShClient(fake.options({ mirrorUrl }))).toThrow(/mirror/)
    })

  it('refuses a path that is not absolute', async () => {
    const fake = fakeSkillsSh()
    const client = createSkillsShClient(fake.options())
    await expect(client.getJson('//evil.example.com/x')).rejects.toThrow(/path/)
    await expect(client.getJson('api/x')).rejects.toThrow(/path/)
    expect(fake.urls).toEqual([])
  })
})
