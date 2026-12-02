/** Settings navigation icon for the Skill Manager section: a stack of cards. */
import type { ReactNode } from 'react'

/** Owner props of `settings.section.icon`. */
export interface SkillManagerIconProps {
  /** Requested square edge in pixels. */
  readonly size: number
}

/**
 * @param props - icon size from the Settings navigation row.
 * @returns a stroke icon that follows the current text color.
 */
export function SkillManagerIcon({ size }: SkillManagerIconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinejoin="round" aria-hidden="true">
      <path d="M8 1.75 14.25 5 8 8.25 1.75 5Z" />
      <path d="m1.75 8 6.25 3.25L14.25 8" />
      <path d="m1.75 11 6.25 3.25L14.25 11" />
    </svg>
  )
}
