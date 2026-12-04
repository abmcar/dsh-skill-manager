/** Settings navigation icon for the Skill Manager section: DSH's skill glyph, with an update dot. */
import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { IconSkillOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { BADGE_POLL_MS, type UpdateBadge } from './update-badge.ts'
import css from './SkillManagerIcon.module.css'

/** Owner props of `settings.section.icon`, plus the shared update count. */
export interface SkillManagerIconProps {
  /** Requested square edge in pixels. */
  readonly size: number
  /** Shared update count; without it no dot is drawn. */
  readonly badge?: UpdateBadge
}

/** DSH's update dot (as on the Desktop update indicator), drawn only when updates are available. */
function UpdateDot({ badge }: { readonly badge: UpdateBadge }): ReactNode {
  const count = useSyncExternalStore(badge.subscribe, badge.count)
  useEffect(() => {
    void badge.refresh()
    const timer = setInterval(() => { void badge.refresh() }, BADGE_POLL_MS)
    return () => { clearInterval(timer) }
  }, [badge])
  // The nav label stays the accessible name; the number itself shows on the Installed tab.
  return count === 0 ? null : <span className={css.dot} data-testid="update-count" data-count={count} aria-hidden="true" />
}

/**
 * @param props - icon size from the Settings navigation row, and the shared update count.
 * @returns the glyph in the current text color, with a dot when updates exist.
 */
export function SkillManagerIcon({ size, badge }: SkillManagerIconProps): ReactNode {
  return (
    <span className={css.icon}>
      <IconSkillOutlineRegular size={size} aria-hidden="true" />
      {badge !== undefined && <UpdateDot badge={badge} />}
    </span>
  )
}
