export const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000
export const SESSION_IDLE_WARNING_MS = 60 * 1000

type IdleStatus = 'active' | 'warning'

export function startIdleSessionMonitor(
  sessionId: string,
  callbacks: { onStatus: (status: IdleStatus) => void; onExpire: () => void; onError: (error: unknown) => void },
) {
  const key = `appointcare:last-activity:${sessionId}`
  let timer: number | undefined
  let stopped = false
  let initialized = false
  let lastWrite = 0

  const stop = () => {
    stopped = true
    window.clearTimeout(timer)
    for (const event of activityEvents) window.removeEventListener(event, activity)
    window.removeEventListener('storage', storageChanged)
    window.removeEventListener('pageshow', check)
    window.removeEventListener('focus', check)
    document.removeEventListener('visibilitychange', check)
  }

  const fail = (error: unknown) => {
    stop()
    callbacks.onError(error)
  }

  const readLastActivity = () => {
    const value = window.localStorage.getItem(key)
    if (value === null && !initialized) {
      const now = Date.now()
      window.localStorage.setItem(key, String(now))
      initialized = true
      lastWrite = now
      return now
    }
    const timestamp = Number(value)
    if (value === null || !Number.isFinite(timestamp) || timestamp <= 0 || timestamp > Date.now()) {
      throw new Error('The session inactivity timestamp is unavailable or invalid.')
    }
    initialized = true
    return timestamp
  }

  function check() {
    if (stopped) return
    try {
      const elapsed = Date.now() - readLastActivity()
      if (elapsed >= SESSION_IDLE_TIMEOUT_MS) {
        stop()
        callbacks.onExpire()
        return
      }
      const warning = elapsed >= SESSION_IDLE_TIMEOUT_MS - SESSION_IDLE_WARNING_MS
      callbacks.onStatus(warning ? 'warning' : 'active')
      window.clearTimeout(timer)
      timer = window.setTimeout(check, warning
        ? SESSION_IDLE_TIMEOUT_MS - elapsed
        : SESSION_IDLE_TIMEOUT_MS - SESSION_IDLE_WARNING_MS - elapsed)
    } catch (error) {
      fail(error)
    }
  }

  function updateActivity(force: boolean) {
    if (stopped) return
    try {
      const now = Date.now()
      const elapsed = now - readLastActivity()
      if (elapsed >= SESSION_IDLE_TIMEOUT_MS || (!force && elapsed >= SESSION_IDLE_TIMEOUT_MS - SESSION_IDLE_WARNING_MS)) {
        check()
        return
      }
      if (force || now - lastWrite >= 1000) {
        window.localStorage.setItem(key, String(now))
        lastWrite = now
      }
      check()
    } catch (error) {
      fail(error)
    }
  }

  function activity() {
    updateActivity(false)
  }

  function storageChanged(event: StorageEvent) {
    if (event.key === key || event.key === null) check()
  }

  const activityEvents = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const
  for (const event of activityEvents) window.addEventListener(event, activity, { passive: true })
  window.addEventListener('storage', storageChanged)
  window.addEventListener('pageshow', check)
  window.addEventListener('focus', check)
  document.addEventListener('visibilitychange', check)
  check()

  return { staySignedIn: () => updateActivity(true), stop }
}
