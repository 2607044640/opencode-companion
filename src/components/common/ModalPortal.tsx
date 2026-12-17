import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

interface ModalPortalProps {
  children: ReactNode
}

/**
 * Portals full-screen `position: fixed` modals onto `document.body` so ancestor
 * `backdrop-blur`, `transform`, or translucent/Zen `opacity` wrappers cannot trap or dim them.
 */
export function ModalPortal({ children }: ModalPortalProps) {
  if (typeof document === 'undefined') return <>{children}</>
  return createPortal(children, document.body)
}
