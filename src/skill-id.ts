/**
 * Skill ID rules shared by the Host and the browser halves (browser-safe).
 *
 * A Skill ID is `<source>/<slug>`. Only GitHub-backed Sources (`owner/repo`)
 * are Installable: skills.sh serves no download or skill page for others
 * (ADR-0001).
 */

/** The skills.sh site that page links point at. Links never use the mirror. */
export const SKILLS_SH_SITE = 'https://skills.sh'

/** GitHub user or organisation name. */
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
/** GitHub repository name. */
const REPO = /^[A-Za-z0-9._-]{1,100}$/
/** skills.sh slug. */
const SLUG = /^[A-Za-z0-9._-]{1,200}$/

const isDotSegment = (segment: string): boolean => segment === '.' || segment === '..'

/**
 * Whether a Source is a GitHub `owner/repo`.
 * @param source - Source as reported by skills.sh.
 * @returns true for an Installable Source.
 */
export function isInstallableSource(source: string): boolean {
  const parts = source.split('/')
  if (parts.length !== 2) return false
  const [owner = '', repo = ''] = parts
  return OWNER.test(owner) && REPO.test(repo) && !isDotSegment(repo)
}

/**
 * Whether a Skill ID is an Installable `owner/repo/slug`, safe to put in a skills.sh URL path.
 * @param id - untrusted Skill ID.
 * @returns true when the ID is GitHub-backed and every segment is a plain name.
 */
export function isInstallableSkillId(id: string): boolean {
  const index = id.lastIndexOf('/')
  if (index < 0) return false
  const slug = id.slice(index + 1)
  return isInstallableSource(id.slice(0, index)) && SLUG.test(slug) && !isDotSegment(slug)
}

/**
 * Build a skill's skills.sh page URL from its Skill ID (never from the display name).
 * @param id - Skill ID.
 * @returns the page URL, with each segment percent-encoded.
 */
export function skillPageUrl(id: string): string {
  return `${SKILLS_SH_SITE}/${id.split('/').map(encodeURIComponent).join('/')}`
}
