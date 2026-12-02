/**
 * Read which DSH homes the configured skill-filesystem providers scan.
 *
 * DSH 0.2.2-rc.5 exposes no service for this. In the web profile the active
 * providers are rows inside the agent-preset compositions (the top-level row is
 * disabled), and those rows' configs are not published by any service either.
 * So this module reads the Loader: a mounted top-level provider's effective
 * config, and otherwise the composed raw config of every enabled Loader entry,
 * walked for provider rows. A `dshHome` given as a `!!js` expression cannot be
 * evaluated here and is reported as unresolvable.
 */

/** Package name of DSH's filesystem skill provider. */
export const SKILL_FILESYSTEM_PLUGIN = '@deepseek-ai/dsh-skill-filesystem'

/** The slice of a Loader entry this module reads. */
export interface LoaderEntryLike {
  readonly options: { readonly name: string; readonly config?: unknown }
  readonly disabled: boolean
  readonly fiber?: { readonly effectiveConfig: unknown } | undefined
}

/** The slice of `ctx.loader` this module reads. */
export interface LoaderLike {
  entries(): Iterable<LoaderEntryLike>
}

/** The `dshHome` of every provider that scans the default user roots. */
export interface ProviderHomes {
  /** Configured homes in discovery order; `undefined` means unset (DSH_HOME or ~/.dsh). */
  readonly homes: readonly (string | undefined)[]
  /** Whether some provider's `dshHome` is an expression this plugin cannot evaluate. */
  readonly unresolvable: boolean
}

type Row = { readonly name: string; readonly disabled?: unknown; readonly config?: unknown }

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && typeof (value as { name?: unknown }).name === 'string'
}

/**
 * @param loader - the Host Loader, or undefined when none is running.
 * @returns the homes the configured providers scan.
 */
export function skillFilesystemHomes(loader: LoaderLike | undefined): ProviderHomes {
  const homes: (string | undefined)[] = []
  let unresolvable = false

  const addProvider = (config: unknown): void => {
    const { dshHome, includeDefaultRoots } = (typeof config === 'object' && config !== null ? config : {}) as
      { dshHome?: unknown; includeDefaultRoots?: unknown }
    if (includeDefaultRoots === false) return
    if (dshHome === undefined || dshHome === null) homes.push(undefined)
    else if (typeof dshHome === 'string') homes.push(dshHome)
    else unresolvable = true
  }

  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (typeof value !== 'object' || value === null) return
    if (isRow(value)) {
      // A `!!js` disabled condition cannot be evaluated here; treat the row as possibly enabled.
      if (value.disabled === true) return
      if (value.name === SKILL_FILESYSTEM_PLUGIN) addProvider(value.config)
      else walk(value.config)
      return
    }
    for (const child of Object.values(value)) walk(child)
  }

  for (const entry of loader?.entries() ?? []) {
    if (entry.disabled) continue
    if (entry.options.name === SKILL_FILESYSTEM_PLUGIN) {
      addProvider(entry.fiber === undefined ? entry.options.config : entry.fiber.effectiveConfig)
    } else {
      walk(entry.options.config)
    }
  }
  return { homes, unresolvable }
}
