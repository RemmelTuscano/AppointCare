import { Check, Clock3, Eye, Search } from 'lucide-react'
import Link from 'next/link'
import { requireAdminClient } from '@/lib/supabase/admin-access'
import { ClinicVerificationButton } from '@/components/ui/clinic-verification-button'
import { maskEmail } from '@/lib/privacy-masking'
import { DIRECTORY_PAGE_SIZE, directoryPage } from '@/lib/directory-pagination'
import { DirectoryPagination } from '@/components/ui/dashboard/directory-pagination'

function formatDate(value: string) {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value))
}

export default async function AdminClinicsPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  const admin = await requireAdminClient()
  const page = directoryPage((await searchParams).page)
  const start = (page - 1) * DIRECTORY_PAGE_SIZE
  const [{ data: clinicRows, count, error }, verified] = await Promise.all([
    admin.from('clinics').select('id, name, address, email, is_verified, created_at', { count: 'exact' })
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(start, start + DIRECTORY_PAGE_SIZE - 1),
    admin.from('clinics').select('id', { count: 'exact', head: true }).eq('is_verified', true),
  ])
  if (error || verified.error || count === null || verified.count === null || !clinicRows) {
    console.error('Unable to load clinic directory:', error?.message || verified.error?.message || 'Count unavailable')
    return <p role="alert" className="text-sm text-red-700">Could not load the clinic directory. Please refresh the page.</p>
  }
  const clinics = clinicRows
  const verifiedCount = verified.count
  const pendingCount = count - verifiedCount

  return (
    <div className="space-y-7 pb-10">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div><p className="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-700">Directory control</p><h1 className="mt-2 text-3xl font-bold tracking-tight text-emerald-950">Clinic management</h1><p className="mt-2 text-gray-600">Review submissions and keep the care directory trustworthy.</p></div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Summary label="All clinics" value={String(count)} tone="text-emerald-950" />
        <Summary label="Awaiting review" value={String(pendingCount)} tone="text-amber-700" />
        <Summary label="Verified" value={String(verifiedCount)} tone="text-blue-700" />
      </div>

      <section className="border border-emerald-100 bg-white shadow-sm">
        <div className="flex flex-col justify-between gap-4 border-b border-emerald-100 p-5 sm:flex-row sm:items-center">
          <div><h2 className="font-semibold text-emerald-950">Clinic directory</h2><p className="mt-1 text-sm text-gray-500">Search and review every clinic on AppointCare.</p></div>
          <label className="relative block sm:w-72"><Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" /><input aria-label="Search clinics" placeholder="Search clinics" className="h-9 w-full rounded-md border border-emerald-100 bg-emerald-50/30 pl-9 pr-3 text-sm outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100" /></label>
        </div>
        <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-emerald-50/50 text-xs uppercase tracking-wide text-gray-500"><tr><th className="px-5 py-3 font-semibold">Clinic</th><th className="px-5 py-3 font-semibold">Contact</th><th className="px-5 py-3 font-semibold">Submitted</th><th className="px-5 py-3 font-semibold">Status</th><th className="px-5 py-3 text-right">Actions</th></tr></thead><tbody className="divide-y divide-emerald-50">{clinics.length === 0 ? <tr><td colSpan={5} className="px-5 py-12 text-center text-gray-500">No clinics found in the database.</td></tr> : clinics.map((clinic) => <tr key={clinic.id} className="hover:bg-emerald-50/30"><td className="px-5 py-4"><p className="font-semibold text-emerald-950">{clinic.name}</p><p className="mt-1 text-gray-500">{clinic.address}</p></td><td className="px-5 py-4 text-gray-600">{maskEmail(clinic.email) || 'No email'}</td><td className="px-5 py-4 text-gray-600">{formatDate(clinic.created_at)}</td><td className="px-5 py-4"><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${clinic.is_verified ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{clinic.is_verified ? <Check className="h-3 w-3" /> : <Clock3 className="h-3 w-3" />}{clinic.is_verified ? 'Verified' : 'Pending review'}</span></td><td className="px-5 py-4 text-right"><div className="flex justify-end gap-2"><Link href={`/admin/clinics/${clinic.id}`} className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"><Eye className="h-3.5 w-3.5" />Details</Link><ClinicVerificationButton clinicId={clinic.id} clinicName={clinic.name} verified={Boolean(clinic.is_verified)} /></div></td></tr>)}</tbody></table></div>
        <DirectoryPagination path="/admin/clinics" page={page} total={count} label="Clinic" />
      </section>
    </div>
  )
}

function Summary({ label, value, tone }: { label: string; value: string; tone: string }) {
  return <div className="border border-emerald-100 bg-white p-5 shadow-sm"><p className="text-sm text-gray-500">{label}</p><p className={`mt-2 text-3xl font-bold ${tone}`}>{value}</p></div>
}