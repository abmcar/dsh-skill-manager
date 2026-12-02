/**
 * The skills.sh calls the Skill Manager makes, on top of the network client:
 * keyword search, and a skill's description from its page's structured data.
 * Untrusted responses are validated and mapped to the wire types here.
 */
import { MAX_QUERY_LENGTH, MIN_QUERY_LENGTH, type SearchResponse, type SearchResult, type SkillDescription } from '../protocol.ts'
import { isInstallableSkillId, isInstallableSource, skillPageUrl } from '../skill-id.ts'
import { SkillsShError, type SkillsShClient } from './client.ts'

/** Results requested per query; skills.sh has no pagination. */
export const SEARCH_LIMIT = 100

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

function toResult(raw: unknown): SearchResult | undefined {
  if (!isObject(raw)) return undefined
  const { id, source, skillId, name, installs } = raw
  if (typeof id !== 'string' || typeof source !== 'string' || typeof skillId !== 'string') return undefined
  // The ID must be exactly `<source>/<slug>`, so the page link and later downloads name the same skill.
  if (source === '' || skillId === '' || skillId.includes('/') || id !== `${source}/${skillId}`) return undefined
  // A lone surrogate cannot be percent-encoded into the page URL.
  if (!id.isWellFormed()) return undefined
  return {
    id,
    source,
    slug: skillId,
    name: typeof name === 'string' && name.trim() !== '' ? name : skillId,
    installs: isCount(installs) ? installs : 0,
    installable: isInstallableSource(source) && isInstallableSkillId(id),
    pageUrl: skillPageUrl(id),
  }
}

/**
 * Search skills.sh by keyword.
 * @param client - the network client.
 * @param query - keyword; trimmed, at least {@link MIN_QUERY_LENGTH} characters.
 * @param signal - aborts the request.
 * @returns up to {@link SEARCH_LIMIT} results, in skills.sh's order.
 */
export async function searchSkills(client: SkillsShClient, query: string, signal?: AbortSignal): Promise<SearchResponse> {
  const keyword = query.trim()
  if (keyword.length < MIN_QUERY_LENGTH || keyword.length > MAX_QUERY_LENGTH) {
    throw new RangeError(`search keyword must be at least ${MIN_QUERY_LENGTH} and at most ${MAX_QUERY_LENGTH} characters`)
  }
  const params = new URLSearchParams({ q: keyword, limit: String(SEARCH_LIMIT) })
  const body = await client.getJson(`/api/search?${params}`, signal)
  if (!isObject(body) || !Array.isArray(body.skills)) {
    throw new SkillsShError('bad-response', 'skills.sh search answered without a skills list')
  }
  const results: SearchResult[] = []
  const seen = new Set<string>()
  for (const raw of body.skills as unknown[]) {
    if (results.length >= SEARCH_LIMIT) break
    const result = toResult(raw)
    if (result === undefined || seen.has(result.id)) continue
    seen.add(result.id)
    results.push(result)
  }
  // Malformed rows are skipped, but a list with none readable is a format problem, not "no matches".
  if (results.length === 0 && body.skills.length > 0) {
    throw new SkillsShError('bad-response', 'skills.sh search answered with no readable results')
  }
  return { query: keyword, results }
}

/** Every `<script type="application/ld+json">` body in a page. */
function* jsonLdBlocks(html: string): Generator<unknown> {
  const pattern = /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  for (const match of html.matchAll(pattern)) {
    try {
      yield JSON.parse(match[1] ?? '') as unknown
    } catch {
      // A broken block is ignored; others may still carry the data.
    }
  }
}

function findApplication(html: string): Record<string, unknown> | undefined {
  for (const block of jsonLdBlocks(html)) {
    const candidates = Array.isArray(block) ? block : isObject(block) && Array.isArray(block['@graph']) ? block['@graph'] : [block]
    for (const candidate of candidates as unknown[]) {
      if (isObject(candidate) && candidate['@type'] === 'SoftwareApplication') return candidate
    }
  }
  return undefined
}

/**
 * Read a skill's description, install count and publisher from its skills.sh page.
 * @param client - the network client.
 * @param id - an Installable Skill ID; others have no page and are refused without a request.
 * @param signal - aborts the request.
 * @returns the details; fields the page lacks are null.
 */
export async function describeSkill(client: SkillsShClient, id: string, signal?: AbortSignal): Promise<SkillDescription> {
  if (!isInstallableSkillId(id)) {
    throw new RangeError(`skill ${JSON.stringify(id)} is not installable via skills.sh, so it has no page to describe`)
  }
  const html = await client.getHtml(`/${id}`, signal)
  const app = findApplication(html)
  const description = app?.description
  const publisher = isObject(app?.publisher) ? app.publisher.name : undefined
  const counter = app?.interactionStatistic
  const installs = (Array.isArray(counter) ? counter : [counter])
    .map(entry => isObject(entry) ? entry.userInteractionCount : undefined)
    .find(isCount)
  return {
    id,
    description: typeof description === 'string' && description.trim() !== '' ? description.trim() : null,
    installs: installs ?? null,
    publisher: typeof publisher === 'string' && publisher !== '' ? publisher : null,
  }
}
