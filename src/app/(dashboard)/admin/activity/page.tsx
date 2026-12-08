import { Activity, Building2, CalendarDays, Clock3, ShieldCheck, UserRound } from 'lucide-react'
import { requireAdminClient } from '@/lib/supabase/admin-access'
import { maskEmail } from '@/lib/privacy-masking'
import Link from 'next/link'

type ActivityRow = {
  id: string
  action: string
  entity_type: string
  created_at: string
  actor_id: string | null
  actor_identifier: string | null
  actor_role: string | null
  entity_id: string | null
  actor_is_admin: boolean
  actor: { full_name: string | null; email: string } | null
}

function formatActivityDate(value: string) {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

function retentionCutoff() {
  return new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString()
}

function ActivityIcon({ entityType }: { entityType: string }) {
  if (entityType === 'clinic') return <Building2 className="h-4 w-4" />
  if (entityType === 'appointment') return <CalendarDays className="h-4 w-4" />
  if (entityType === 'profile') return <UserRound className="h-4 w-4" />
  return <ShieldCheck className="h-4 w-4" />
}

export default async function AdminActivityPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  const admin = await requireAdminClient()
  const requested = (await searchParams).page
  const number = typeof requested === 'string' && /^[1-9]\d*$/.test(requested) ? Number(requested) : 1
  const page = Number.isSafeInteger(number) && number <= 100000 ? number : 1
  const pageSize = 50
  const start = (page - 1) * pageSize
  const cutoff = retentionCutoff()
  const { data: activityRows, error: activityError } = admin
    ? await admin.from('activity_logs').select('id, action, entity_type, entity_id, created_at, actor_id, actor_identifier, actor_role, actor_is_admin, actor:profiles!activity_logs_actor_id_fkey(full_name, email)')
      .gte('created_at', cutoff).order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(start, start + pageSize).overrideTypes<ActivityRow[], { merge: false }>()
    : { data: [], error: new Error('Admin database is not configured.') }
  if (activityError) console.error('Could not load activity:', activityError)
  const activities = (activityRows || []).slice(0, pageSize)
  const hasNext = (activityRows?.length || 0) > pageSize

  return (
    <div className="space-y-7 pb-10">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-700">System visibility</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight text-emerald-950">Activity log</h1>
          <p className="mt-2 text-gray-600">Review recorded user, clinic, administrator, and system changes.</p>
        </div>
        <div className="inline-flex items-center gap-2 text-sm font-medium text-emerald-700"><Activity className="h-4 w-4" /> Last 90 days</div>
      </div>

      {activityError && (
        <div className="border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
          Activity logging is not available. Check the server logs and ensure the administrator activity migration has been applied.
        </div>
      )}

      <section className="border border-emerald-100 bg-white shadow-sm">
        <div className="border-b border-emerald-100 px-5 py-4"><h2 className="font-semibold text-emerald-950">Recent activity</h2><p className="mt-1 text-sm text-gray-500">Newest events appear first.</p></div>
        {activityError ? null : activities.length === 0 ? (
          <div className="px-5 py-16 text-center"><Clock3 className="mx-auto h-8 w-8 text-emerald-300" /><p className="mt-3 font-semibold text-emerald-950">No activity on this page</p><p className="mt-1 text-sm text-gray-500">Recorded changes will appear here.</p></div>
        ) : (
          <div className="divide-y divide-emerald-50">{activities.map((event) => { const actor = event.actor; const actorId = event.actor_identifier || event.actor_id; return <div key={event.id} className="flex gap-4 px-5 py-5"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-emerald-100 text-emerald-700"><ActivityIcon entityType={event.entity_type} /></span><div className="min-w-0 flex-1"><div className="flex flex-col justify-between gap-1 sm:flex-row"><p className="font-semibold text-emerald-950">{event.action.replaceAll('_', ' ')}</p><time className="shrink-0 text-xs text-gray-500">{formatActivityDate(event.created_at)}</time></div><p className="mt-1 text-sm text-gray-500">{actor?.full_name || (actor?.email ? maskEmail(actor.email) : actorId ? 'Former or unknown user' : 'System or unattributed')} · {event.actor_role || (event.actor_is_admin ? 'admin' : 'unknown')}</p>{actorId && <p className="mt-1 break-all text-xs text-gray-500">Actor ID: {actorId}</p>}{event.entity_id && <p className="mt-1 break-all text-xs text-gray-500">Record ID: {event.entity_id}</p>}</div></div> })}</div>
        )}
        {!activityError && <nav aria-label="Activity pages" className="flex items-center gap-4 border-t px-5 py-4 text-sm">
          {page > 1 && <Link href={`/admin/activity?page=${page - 1}`} className="font-semibold text-emerald-700">Previous</Link>}
          <span>Page {page}</span>
          {hasNext && <Link href={`/admin/activity?page=${page + 1}`} className="font-semibold text-emerald-700">Next</Link>}
        </nav>}
      </section>
    </div>
  )
}