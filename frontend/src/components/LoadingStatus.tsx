import { useEffect, useState } from 'react'

export const ANNOUNCE_DELAY_MS = 100

interface LoadingStatusProps {
  loading: boolean
  label?: string
}

/**
 * Tells screen readers that the page is loading, since they don't see the placeholders
 * (#468). Render one per page and keep `loading` true from the first request to the last:
 * each time it turns true it is announced again.
 */
function LoadingStatus({ loading, label = 'Loading…' }: LoadingStatusProps) {
  return loading ? <Announcement label={label} /> : null
}

// Added empty and filled a moment later, because screen readers often skip a live
// region that arrives with its text
function Announcement({ label }: { label: string }) {
  const [text, setText] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setText(label), ANNOUNCE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [label])
  return <p className="visually-hidden" role="status">{text}</p>
}

export default LoadingStatus
