import { Mail, Search, ShieldCheck, UserRound } from 'lucide-react'
import Link from 'next/link'
import { requireAdminClient } from '@/lib/supabase/admin-access'
import { maskEmail, maskPhone } from '@/lib/privacy-masking'
import { accountRoleLabel } from '@/lib/account-role-label'
import { DIRECTORY_PAGE_SIZE, directoryPage } from '@/lib/directory-pagination'
import { DirectoryPagination } from '@/components/ui/dashboard/directory-pagination'

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  const admin = await requireAdminClient()
  const page = directoryPage((await searchParams).page)
  const start = (page - 1) * DIRECTORY_PAGE_SIZE
  const { data: userRows, error: usersError, count } = await admin.from('profiles')
    .select('id, full_name, email, role, phone, created_at', { count: 'exact' })
    .order('created_at', { ascending: false }).order('id', { ascending: false })
    .range(start, start + DIRECTORY_PAGE_SIZE - 1)
  if (usersError || count === null || !userRows) {
    console.error('Unable to load user directory:', usersError?.message || 'Count unavailable')
    return <p role="alert" className="text-sm text-red-700">Could not load the user directory. Please refresh the page.</p>
  }
  const users = userRows
  const userIds = users.map((user) => user.id)
  const reviewQueries = []
  for (let index = 0; index < userIds.length; index += 100) {
    reviewQueries.push(admin.from('user_identity_verifications').select('user_id').eq('status', 'pending').in('user_id', userIds.slice(index, index + 100)))
  }
  const reviewResults = await Promise.all(reviewQueries)
  const reviewError = reviewResults.find((result) => result.error)?.error
  if (reviewError) console.error('Unable to load pending identity reviews:', reviewError.message)
  const pendingIds = new Set(reviewResults.flatMap((result) => (result.data || []).map((review) => review.user_id)))

  return (
    <div className="space-y-7 pb-10">
      <div><p className="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-700">Access control</p><h1 className="mt-2 text-3xl font-bold tracking-tight text-emerald-950">User directory</h1><p className="mt-2 text-gray-600">Keep account roles, contact details, and access states easy to review.</p></div>
      <div className="flex flex-col justify-between gap-4 border border-emerald-100 bg-white p-5 shadow-sm sm:flex-row sm:items-center"><div><h2 className="font-semibold text-emerald-950">All accounts</h2><p className="mt-1 text-sm text-gray-500">{count} registered users across all roles.</p></div><label className="relative block sm:w-72"><Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" /><input aria-label="Search users" placeholder="Search users" className="h-9 w-full rounded-md border border-emerald-100 bg-emerald-50/30 pl-9 pr-3 text-sm outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100" /></label></div>
      {reviewError && <p role="alert" className="text-sm text-red-700">Pending identity reviews could not be loaded.</p>}
      <section className="border border-emerald-100 bg-white shadow-sm"><div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-emerald-50/50 text-xs uppercase tracking-wide text-gray-500"><tr><th className="px-5 py-3 font-semibold">User</th><th className="px-5 py-3 font-semibold">Role</th><th className="px-5 py-3 font-semibold">Phone</th><th className="px-5 py-3 font-semibold">State</th><th className="px-5 py-3" /></tr></thead><tbody className="divide-y divide-emerald-50">{users.length === 0 ? <tr><td colSpan={5} className="px-5 py-12 text-center text-gray-500">No users found in the database.</td></tr> : users.map((user) => <tr key={user.id} className="hover:bg-emerald-50/30"><td className="px-5 py-4"><div className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-full bg-emerald-100 text-emerald-700">{user.role === 'admin' ? <ShieldCheck className="h-4 w-4" /> : <UserRound className="h-4 w-4" />}</span><div><p className="font-semibold text-emerald-950">{user.full_name || 'Unnamed user'}</p><p className="mt-1 flex items-center gap-1 text-gray-500"><Mail className="h-3 w-3" />{maskEmail(user.email) || 'No email'}</p></div></div></td><td className="px-5 py-4"><span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold capitalize text-gray-700">{accountRoleLabel(user.role)}</span></td><td className="px-5 py-4 text-gray-600">{maskPhone(user.phone) || 'Missing phone'}</td><td className="px-5 py-4"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${user.phone ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{user.phone ? 'Active' : 'Needs phone'}</span>{pendingIds.has(user.id) && <p className="mt-1 text-xs text-amber-800">ID review pending</p>}</td><td className="px-5 py-4 text-right"><Link href={`/admin/users/${user.id}`} className="text-sm font-semibold text-emerald-700 hover:text-emerald-900">View profile</Link></td></tr>)}</tbody></table></div></section>
      <DirectoryPagination path="/admin/users" page={page} total={count} label="User" />
    </div>
  )
}