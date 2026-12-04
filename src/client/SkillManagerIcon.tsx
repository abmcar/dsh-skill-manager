/** Settings navigation icon for the Skill Manager section: DSH's skill glyph, with the update count. */
import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { IconSkillOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { BADGE_POLL_MS, type UpdateBadge } from './update-badge.ts'
import css from './SkillManagerIcon.module.css'

/** Owner props of `settings.section.icon`, plus the shared update count. */
export interface SkillManagerIconProps {
  /** Requested square edge in pixels. */
  readonly size: number
  /** Shared update count; without it no badge is drawn. */
  readonly badge?: UpdateBadge
}

/** The update count in DSH's brand badge color, drawn only when updates are available. */
function UpdateDot({ badge }: { readonly badge: UpdateBadge }): ReactNode {
  const count = useSyncExternalStore(badge.subscribe, badge.count)
  useEffect(() => {
    void badge.refresh()
    const timer = setInterval(() => { void badge.refresh() }, BADGE_POLL_MS)
    return () => { clearInterval(timer) }
  }, [badge])
  // Decorative like the glyph: the Installed tab names the count for assistive technology.
  return count === 0 ? null : <span className={css.badge} data-testid="update-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>
}

/**
 * @param props - icon size from the Settings navigation row, and the shared update count.
 * @returns the glyph in the current text color, with a count badge when updates exist.
 */
export function SkillManagerIcon({ size, badge }: SkillManagerIconProps): ReactNode {
  return (
    <span className={css.icon}>
      <IconSkillOutlineRegular size={size} aria-hidden="true" />
      {badge !== undefined && <UpdateDot badge={badge} />}
    </span>
  )
}
