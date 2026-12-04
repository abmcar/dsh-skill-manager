/** DSH's list skeleton (as on the plugin Discover tab), for a list whose first load has no rows yet. */
import type { ReactNode } from 'react'
import ui from './entry.module.css'

/**
 * @param props - the loading text, read by assistive technology only.
 * @returns four placeholder cards inside a status region.
 */
export function ListSkeleton({ label }: { readonly label: string }): ReactNode {
  const bar = (size: string | undefined): string => `${ui.skeletonBar as string} ${size as string} ${ui.skeletonFill as string}`
  return (
    <div role="status">
      <span className={ui.visuallyHidden}>{label}</span>
      <ul className={ui.list} aria-busy="true">
        {[0, 1, 2, 3].map(index => (
          <li key={index} className={ui.card} aria-hidden="true">
            <span className={`${ui.icon as string} ${ui.skeletonFill as string}`} />
            <div className={ui.main}>
              <span className={bar(ui.skeletonTitle)} />
              <span className={bar(ui.skeletonDescription)} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
