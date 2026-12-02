/**
 * Read which DSH homes the running skill-filesystem providers scan. DSH
 * 0.2.2-rc.5 exposes no service for this, so the plugin reads the providers'
 * effective config through the Loader, as DSH's own plugin inventory reads
 * Loader entries.
 */

/** Package name of DSH's filesystem skill provider. */
export const SKILL_FILESYSTEM_PLUGIN = '@deepseek-ai/dsh-skill-filesystem'

/** The slice of a Loader entry this module reads. */
export interface LoaderEntryLike {
  readonly options: { readonly name: string }
  readonly disabled: boolean
  readonly fiber?: { readonly effectiveConfig: unknown } | undefined
}

/** The slice of `ctx.loader` this module reads. */
export interface LoaderLike {
  entries(): Iterable<LoaderEntryLike>
}

/**
 * @param loader - the Host Loader, or undefined when none is running.
 * @returns the configured `dshHome` (undefined when unset) of every mounted,
 *   enabled provider that scans the default user roots.
 */
export function skillFilesystemHomes(loader: LoaderLike | undefined): (string | undefined)[] {
  if (loader === undefined) return []
  const homes: (string | undefined)[] = []
  for (const entry of loader.entries()) {
    if (entry.options.name !== SKILL_FILESYSTEM_PLUGIN || entry.disabled || entry.fiber === undefined) continue
    const config = (entry.fiber.effectiveConfig ?? {}) as { dshHome?: unknown; includeDefaultRoots?: unknown }
    if (config.includeDefaultRoots === false) continue
    homes.push(typeof config.dshHome === 'string' ? config.dshHome : undefined)
  }
  return homes
}
