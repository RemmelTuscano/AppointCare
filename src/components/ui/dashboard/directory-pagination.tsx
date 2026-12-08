import Link from 'next/link'
import { DIRECTORY_PAGE_SIZE } from '@/lib/directory-pagination'

export function DirectoryPagination({ path, page, total, label }: {
  path: string
  page: number
  total: number
  label: string
}) {
  if (page === 1 && total <= DIRECTORY_PAGE_SIZE) return null
  return (
    <nav aria-label={`${label} pages`} className="flex items-center gap-4 border-t px-5 py-4 text-sm">
      {page > 1 && <Link href={`${path}?page=${page - 1}`} className="font-semibold text-emerald-700">Previous</Link>}
      <span>Page {page}</span>
      {page * DIRECTORY_PAGE_SIZE < total && <Link href={`${path}?page=${page + 1}`} className="font-semibold text-emerald-700">Next</Link>}
    </nav>
  )
}
