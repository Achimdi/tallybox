import { useEffect, useState, type DependencyList, type HTMLAttributes } from 'react'

/**
 * For a box that scrolls sideways when its content is too wide (a table on a
 * narrow screen): whether it does right now, and the attributes that let
 * keyboard and screen reader users reach and scroll it, given only then.
 * Give `attach` to the box as its `ref`.
 */
export function useScrollsSideways<T extends HTMLElement>(label: string, deps: DependencyList) {
  const [element, setElement] = useState<T | null>(null)
  const [scrolls, setScrolls] = useState(false)
  useEffect(() => {
    if (!element || typeof ResizeObserver === 'undefined') return
    const check = () => setScrolls(element.scrollWidth > element.clientWidth + 1)
    check()
    const observer = new ResizeObserver(check)
    observer.observe(element)
    return () => observer.disconnect()
    // The caller lists what changes the content's width.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [element, ...deps])
  const props: HTMLAttributes<T> = scrolls
    ? { tabIndex: 0, role: 'region', 'aria-label': `${label}, scrolls sideways` }
    : {}
  return { attach: setElement, scrolls, props }
}
