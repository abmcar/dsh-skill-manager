/** Settings navigation icon for the Skill Manager section: a stack of cards, with the update count. */
import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { BADGE_POLL_MS, type UpdateBadge } from './update-badge.ts'

/** Owner props of `settings.section.icon`, plus the shared update count. */
export interface SkillManagerIconProps {
  /** Requested square edge in pixels. */
  readonly size: number
  /** Shared update count; without it no badge is drawn. */
  readonly badge?: UpdateBadge
}

/** Badge for the stack icon, drawn only when updates are available. */
function UpdateCount({ badge }: { readonly badge: UpdateBadge }): ReactNode {
  const count = useSyncExternalStore(badge.subscribe, badge.count)
  useEffect(() => {
    void badge.refresh()
    const timer = setInterval(() => { void badge.refresh() }, BADGE_POLL_MS)
    return () => { clearInterval(timer) }
  }, [badge])
  if (count === 0) return null
  return (
    <span
      data-testid="update-count"
      style={{
        position: 'absolute', top: -5, right: -8, minWidth: 14, height: 14, padding: '0 3px', borderRadius: 7,
        fontSize: 10, lineHeight: '14px', textAlign: 'center', fontWeight: 600,
        background: 'var(--color-accent, #3b82f6)', color: '#fff',
      }}
    >
      {count > 99 ? '99+' : count}
    </span>
  )
}

/**
 * @param props - icon size from the Settings navigation row, and the shared update count.
 * @returns a stroke icon that follows the current text color, with a count badge when updates exist.
 */
export function SkillManagerIcon({ size, badge }: SkillManagerIconProps): ReactNode {
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }}>
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinejoin="round" aria-hidden="true">
        <path d="M8 1.75 14.25 5 8 8.25 1.75 5Z" />
        <path d="m1.75 8 6.25 3.25L14.25 8" />
        <path d="m1.75 11 6.25 3.25L14.25 11" />
      </svg>
      {badge !== undefined && <UpdateCount badge={badge} />}
    </span>
  )
}
