'use client'

import { useEffect, useRef, useState } from 'react'
import type { AuthChangeEvent, Session } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import { startIdleSessionMonitor } from '@/lib/idle-session'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

function sessionIdFromToken(token: string): string | null {
  try {
    const payload = JSON.parse(window.atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return typeof payload.session_id === 'string' ? payload.session_id : null
  } catch {
    return null
  }
}

export function SessionTimeout({ sessionId, children }: { sessionId: string; children: React.ReactNode }) {
  const [status, setStatus] = useState<'checking' | 'active' | 'warning' | 'signing-out'>('checking')
  const monitorRef = useRef<ReturnType<typeof startIdleSessionMonitor> | null>(null)

  useEffect(() => {
    const supabase = createClient()
    let active = true
    let signingOut = false

    const signOut = async (storageError = false) => {
      if (signingOut || !active) return
      signingOut = true
      setStatus('signing-out')
      let message = storageError
        ? 'Session security could not be checked. Please sign in again.'
        : 'Your session expired after 30 minutes of inactivity. Please sign in again.'
      try {
        if (!supabase) throw new Error('Authentication is not configured.')
        const { data, error: sessionError } = await supabase.auth.getSession()
        if (sessionError) throw sessionError
        if (data.session) {
          const currentSessionId = sessionIdFromToken(data.session.access_token)
          if (!currentSessionId) throw new Error('Could not identify the current session.')
          if (currentSessionId !== sessionId) {
            window.location.reload()
            return
          }
          const { error } = await supabase.auth.signOut({ scope: 'local' })
          if (error) throw error
        }
      } catch (error) {
        console.error('Unable to complete inactivity sign-out:', error)
        message = 'Session sign-out could not be completed. Please sign in again and contact support if the problem persists.'
      }
      if (active) window.location.replace(`/login?message=${encodeURIComponent(message)}`)
    }

    if (!supabase) {
      void signOut(true)
      return
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event: AuthChangeEvent, session: Session | null) => {
      if (!active || signingOut) return
      if (event === 'SIGNED_OUT') {
        setStatus('signing-out')
        window.location.replace('/login?message=Please%20sign%20in%20again.')
      } else if (session && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION')) {
        const currentSessionId = sessionIdFromToken(session.access_token)
        if (!currentSessionId) {
          console.error('Unable to identify the current authentication session.')
          window.setTimeout(() => { void signOut(true) }, 0)
        } else if (currentSessionId !== sessionId) {
          window.location.reload()
        }
      }
    })

    const monitor = startIdleSessionMonitor(sessionId, {
      onStatus: (nextStatus) => { if (active && !signingOut) setStatus(nextStatus) },
      onExpire: () => { void signOut() },
      onError: (error) => {
        console.error('Session inactivity monitoring failed:', error)
        void signOut(true)
      },
    })
    monitorRef.current = monitor
    return () => {
      active = false
      monitor.stop()
      monitorRef.current = null
      subscription.unsubscribe()
    }
  }, [sessionId])

  if (status === 'checking' || status === 'signing-out') {
    return <div role="status" className="p-8 text-center text-sm text-muted-foreground">{status === 'checking' ? 'Checking your session...' : 'Ending your session...'}</div>
  }

  return (
    <>
      {children}
      <Dialog open={status === 'warning'}>
        <DialogContent role="dialog" aria-modal="true" aria-labelledby="session-timeout-title" aria-describedby="session-timeout-description">
          <DialogHeader>
            <DialogTitle id="session-timeout-title">Session expiring soon</DialogTitle>
            <DialogDescription id="session-timeout-description">
              You will be signed out after 30 minutes of inactivity. Select Stay signed in within one minute to continue.
            </DialogDescription>
          </DialogHeader>
          <Button type="button" className="mt-4" autoFocus onClick={() => monitorRef.current?.staySignedIn()}>Stay signed in</Button>
        </DialogContent>
      </Dialog>
    </>
  )
}
