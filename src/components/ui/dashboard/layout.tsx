import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { Sidebar } from '@/components/ui/dashboard/sidebar'
import { AIAssistant } from '@/components/ui/ai-assistant'
import { SessionTimeout } from '@/components/ui/dashboard/session-timeout'

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const supabase = await createClient()

  if (!supabase) {
    redirect('/login')
  }

  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims

  if (!claims?.sub || typeof claims.session_id !== 'string') {
    redirect('/login')
  }

  const user = { id: claims.sub, email: claims.email as string | undefined, user_metadata: (claims.user_metadata || {}) as Record<string, unknown> }
  let profile = null
  const metadataRole = user.user_metadata.role
  let role: 'admin' | 'clinic' | 'patient' = metadataRole === 'admin' || metadataRole === 'clinic' || metadataRole === 'patient' ? metadataRole : 'patient'

  // The profile is preferred, while Auth metadata keeps the dashboard available during RLS repairs.
  try {
    const { data: profileData } = await supabase
      .from('profiles')
      .select('full_name, role')
      .eq('id', user.id)
      .single()

    if (profileData) {
      profile = profileData
      role = profileData.role || 'patient'
    }
  } catch (err) {
    console.warn('⚠️ Could not fetch profile (RLS may be blocking):', err)
    // Continue with default patient role
  }

  return (
    <SessionTimeout sessionId={claims.session_id}>
      <div className="min-h-screen text-foreground lg:flex">
        <Sidebar role={role} userName={profile?.full_name || user.email || 'User'} />
        <main className="min-w-0 flex-1 overflow-auto px-4 pb-28 pt-4 sm:px-6 sm:pb-28 lg:px-10 lg:py-8 lg:pb-8 lg:pt-8">
          <div className="mx-auto w-full max-w-[1600px]">
            {children}
          </div>
        </main>
        {role !== 'admin' && <AIAssistant />}
      </div>
    </SessionTimeout>
  )
}