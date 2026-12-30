import { useEffect } from 'react'

/**
 * Names the browser tab and history entry (#454). Every page must call it, since nothing
 * resets the title on leaving. Not React's own <title>, which would be added after the one
 * in index.html, and browsers use the first.
 */
export function usePageTitle(name: string) {
  useEffect(() => {
    document.title = `${name} · WeWatch`
  }, [name])
}
