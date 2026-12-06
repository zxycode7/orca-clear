import type { ReactNode } from 'react'
import { useSidebarResize, clampSidebarResizeWidth } from '@/hooks/useSidebarResize'

export function MessengerColumn({
  children,
  side,
  label,
  className,
  width,
  min,
  max,
  onResize
}: {
  children: ReactNode
  side: 'left' | 'right'
  label: string
  width: number
  min: number
  max: number
  className: string
  onResize: (width: number) => void
}) {
  const sign = side === 'left' ? 1 : -1
  const { containerRef, onResizeStart } = useSidebarResize<HTMLDivElement>({
    isOpen: true,
    width,
    minWidth: min,
    maxWidth: max,
    deltaSign: sign,
    setWidth: onResize,
    measureStartSize: (node) => node.clientWidth,
    measureMaxSize: (node) => {
      const region = side === 'left' ? node.closest('[data-messenger-shell]') : node.parentElement
      return Math.max(
        min,
        Math.min(max, (region?.clientWidth ?? max) - (side === 'left' ? 380 : 300))
      )
    }
  })
  return (
    <div ref={containerRef} className={className} data-messenger-column={side}>
      {children}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={width}
        className={`messenger-resize-seam ${side === 'left' ? 'right-0 translate-x-1/2' : 'left-0 -translate-x-1/2'}`}
        onMouseDown={onResizeStart}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
            event.preventDefault()
            const step = event.key === 'ArrowRight' ? 16 : -16
            onResize(
              clampSidebarResizeWidth(
                (containerRef.current?.clientWidth ?? width) + step * sign,
                min,
                max
              )
            )
          }
        }}
      />
    </div>
  )
}
