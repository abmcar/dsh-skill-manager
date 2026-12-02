import { describe, expect, it } from 'vitest'
import { describeSkill, searchSkills } from '../src/skills-sh/api.ts'
import { SkillsShError, createSkillsShClient } from '../src/skills-sh/client.ts'
import { isInstallableSkillId, isInstallableSource, skillPageUrl } from '../src/skill-id.ts'

/** A fake skills.sh answering by path. */
function fakeSite(routes: Record<string, () => Response>) {
  const urls: string[] = []
  const client = createSkillsShClient({
    sleep: async () => {},
    maxAttempts: 1,
    fetch: async (input) => {
      urls.push(input)
      const url = new URL(input)
      const route = routes[url.pathname + url.search] ?? routes[url.pathname]
      return route === undefined ? Response.json({ error: 'not_found' }, { status: 404 }) : route()
    },
  })
  return { client, urls }
}

const page = (...blocks: unknown[]) => new Response(
  `<html><head>${blocks.map(block => `<script type="application/ld+json">${JSON.stringify(block)}</script>`).join('\n')}</head></html>`,
  { headers: { 'content-type': 'text/html' } },
)

describe('Skill IDs', () => {
  it.each([
    ['vercel-labs/agent-skills', true],
    ['mintlify.com/mintlify', false],
    ['open.feishu.cn', false],
    ['a/b/c', false],
    ['owner/..', false],
    ['-bad/repo', false],
  ])('Source %s installable: %s', (source, expected) => {
    expect(isInstallableSource(source)).toBe(expected)
  })

  it.each([
    ['vercel-labs/agent-skills/vercel-react-best-practices', true],
    ['mintlify.com/mintlify/docs', false],
    ['owner/repo/..', false],
    ['owner/repo/a%2Fb', false],
    ['owner/repo', false],
    ['owner/repo/slug/extra', false],
    ['owner/repo/sl ug', false],
  ])('Skill ID %s installable: %s', (id, expected) => {
    expect(isInstallableSkillId(id)).toBe(expected)
  })

  it('builds the page URL from the Skill ID', () => {
    expect(skillPageUrl('vercel-labs/agent-skills/react')).toBe('https://skills.sh/vercel-labs/agent-skills/react')
    expect(skillPageUrl('open.feishu.cn/lark-event')).toBe('https://skills.sh/open.feishu.cn/lark-event')
  })
})

describe('searchSkills', () => {
  it('asks for 100 results and maps each one', async () => {
    const site = fakeSite({
      '/api/search?q=react+hooks&limit=100': () => Response.json({
        query: 'react hooks',
        count: 2,
        skills: [
          { id: 'vercel-labs/agent-skills/react-best', source: 'vercel-labs/agent-skills', skillId: 'react-best', name: 'React Best', installs: 953224 },
          { id: 'open.feishu.cn/lark-event', source: 'open.feishu.cn', skillId: 'lark-event', name: 'lark-event', installs: 5 },
        ],
      }),
    })
    expect(await searchSkills(site.client, 'react hooks')).toEqual({
      query: 'react hooks',
      results: [
        {
          id: 'vercel-labs/agent-skills/react-best',
          source: 'vercel-labs/agent-skills',
          slug: 'react-best',
          name: 'React Best',
          installs: 953224,
          installable: true,
          pageUrl: 'https://skills.sh/vercel-labs/agent-skills/react-best',
        },
        {
          id: 'open.feishu.cn/lark-event',
          source: 'open.feishu.cn',
          slug: 'lark-event',
          name: 'lark-event',
          installs: 5,
          installable: false,
          pageUrl: 'https://skills.sh/open.feishu.cn/lark-event',
        },
      ],
    })
  })

  it('skips malformed entries and fills a missing name from the slug', async () => {
    const site = fakeSite({
      '/api/search': () => Response.json({
        skills: [
          null,
          { id: 42 },
          { id: 'a/b/c', source: 'x/y', skillId: 'c', name: 'mismatched source' },
          { id: 'a/b/c', source: 'a/b', skillId: 'c' },
        ],
      }),
    })
    const { results } = await searchSkills(site.client, 'ab')
    expect(results).toEqual([
      { id: 'a/b/c', source: 'a/b', slug: 'c', name: 'c', installs: 0, installable: true, pageUrl: 'https://skills.sh/a/b/c' },
    ])
  })

  it('keeps at most 100 results even when upstream sends more', async () => {
    const skills = Array.from({ length: 150 }, (_, index) => ({ id: `o/r/s${index}`, source: 'o/r', skillId: `s${index}` }))
    const site = fakeSite({ '/api/search': () => Response.json({ skills }) })
    expect((await searchSkills(site.client, 'ss')).results).toHaveLength(100)
  })

  it('skips an ID with a lone surrogate instead of failing the search', async () => {
    const site = fakeSite({
      '/api/search': () => new Response(
        '{"skills":[{"id":"a/b/c","source":"a/b","skillId":"c"},{"id":"a/b/\\ud800","source":"a/b","skillId":"\\ud800"}]}',
        { headers: { 'content-type': 'application/json' } },
      ),
    })
    expect((await searchSkills(site.client, 'ab')).results.map(result => result.id)).toEqual(['a/b/c'])
  })

  it('reports bad-response when no entry of a non-empty list is readable', async () => {
    const site = fakeSite({ '/api/search': () => Response.json({ skills: [{ name: 'x' }, { id: 1 }] }) })
    await expect(searchSkills(site.client, 'ab')).rejects.toMatchObject({ kind: 'bad-response' })
  })

  it('reports bad-response when the body has no skills list', async () => {
    const site = fakeSite({ '/api/search': () => Response.json({ error: 'nope' }) })
    await expect(searchSkills(site.client, 'ab')).rejects.toMatchObject({ kind: 'bad-response' })
  })

  it('refuses a query shorter than 2 characters without a request', async () => {
    const site = fakeSite({})
    await expect(searchSkills(site.client, ' a ')).rejects.toThrow(/at least 2/)
    expect(site.urls).toEqual([])
  })
})

describe('describeSkill', () => {
  const ID = 'vercel-labs/agent-skills/react-best'

  it('reads description, installs and publisher from the page structured data', async () => {
    const site = fakeSite({
      [`/${ID}`]: () => page(
        { '@type': 'BreadcrumbList', itemListElement: [] },
        {
          '@type': 'SoftwareApplication',
          name: 'react-best',
          description: 'React & Next.js guidelines',
          publisher: { '@type': 'Organization', name: 'vercel-labs' },
          interactionStatistic: { '@type': 'InteractionCounter', userInteractionCount: 953561 },
        },
      ),
    })
    expect(await describeSkill(site.client, ID)).toEqual({
      id: ID,
      description: 'React & Next.js guidelines',
      installs: 953561,
      publisher: 'vercel-labs',
    })
  })

  it('returns nulls when the page has no usable structured data', async () => {
    const site = fakeSite({ [`/${ID}`]: () => page({ '@type': 'SoftwareApplication' }) })
    expect(await describeSkill(site.client, ID)).toEqual({ id: ID, description: null, installs: null, publisher: null })
  })

  it('tolerates broken JSON-LD blocks', async () => {
    const site = fakeSite({
      [`/${ID}`]: () => new Response('<script type="application/ld+json">{oops</script>', { headers: { 'content-type': 'text/html' } }),
    })
    expect(await describeSkill(site.client, ID)).toMatchObject({ description: null })
  })

  it('maps a missing page to not-found', async () => {
    const site = fakeSite({})
    const error = await describeSkill(site.client, ID).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(SkillsShError)
    expect((error as SkillsShError).kind).toBe('not-found')
  })

  it('maps skills.sh\'s 200 placeholder for an unknown skill to not-found', async () => {
    // skills.sh answers 200 for any owner/repo/slug; an unknown one is a noindex shell without the app data.
    const site = fakeSite({
      [`/${ID}`]: () => new Response(
        '<html><head><meta name="robots" content="noindex, follow"/><script type="application/ld+json">{"@type":"WebSite"}</script></head>'
        + '<body><p class="mb-3 font-mono">404</p><h1 class="text-3xl">slug<!-- --> isn’t available in this repository.</h1></body></html>',
        { headers: { 'content-type': 'text/html' } },
      ),
    })
    const error = await describeSkill(site.client, ID).catch((caught: unknown) => caught)
    expect((error as SkillsShError).kind).toBe('not-found')
  })

  it('reads the robots tag whatever its attribute order', async () => {
    const site = fakeSite({
      [`/${ID}`]: () => new Response('<meta content="noindex" name="robots"><p>404</p><h1>x isn’t available in this repository.</h1>', { headers: { 'content-type': 'text/html' } }),
    })
    const error = await describeSkill(site.client, ID).catch((caught: unknown) => caught)
    expect((error as SkillsShError).kind).toBe('not-found')
  })

  it('does not take any noindex page without structured data for a missing skill', async () => {
    // A mirror's interstitial, or a real page that lost its JSON-LD: retryable, not "no such skill".
    const site = fakeSite({
      [`/${ID}`]: () => new Response('<meta name="robots" content="noindex"><p>Checking your browser…</p><!-- <p>404</p> -->', { headers: { 'content-type': 'text/html' } }),
    })
    expect(await describeSkill(site.client, ID)).toMatchObject({ description: null })
  })

  it('never requests a Skill ID that is not Installable', async () => {
    const site = fakeSite({})
    await expect(describeSkill(site.client, 'mintlify.com/mintlify')).rejects.toThrow(/not installable/)
    await expect(describeSkill(site.client, '../../etc/passwd')).rejects.toThrow(/not installable/)
    expect(site.urls).toEqual([])
  })
})
