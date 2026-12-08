'use client'

import { useCallback, useEffect, useState } from 'react'

type Document = { id: string; description: string; status: 'uploading' | 'ready' | 'deleting'; url: string | null }

export function ClinicSupportingDocuments() {
  const [documents, setDocuments] = useState<Document[]>([])
  const [description, setDescription] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const response = await fetch('/api/clinics/supporting-documents', { cache: 'no-store' })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Unable to load documents.')
    setDocuments(data.documents)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh().catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Unable to load documents.')) }, 0)
    return () => window.clearTimeout(timer)
  }, [refresh])

  const submit = async () => {
    if (!file || !description.trim()) return
    setBusy(true)
    setMessage(null)
    try {
      const body = new FormData()
      body.append('document', file)
      body.append('description', description)
      const response = await fetch('/api/clinics/supporting-documents', { method: 'POST', body })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to upload document.')
      setFile(null)
      setDescription('')
      setMessage('Supporting document uploaded.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to upload document.')
    } finally {
      try { await refresh() } catch (error) { setMessage(error instanceof Error ? error.message : 'Unable to refresh documents.') }
      setBusy(false)
    }
  }

  const remove = async (id: string) => {
    setBusy(true)
    setMessage(null)
    try {
      const response = await fetch('/api/clinics/supporting-documents', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to remove document.')
      setMessage('Supporting document removed.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to remove document.')
    } finally {
      try { await refresh() } catch (error) { setMessage(error instanceof Error ? error.message : 'Unable to refresh documents.') }
      setBusy(false)
    }
  }

  return <div className="space-y-3">
    <h3 className="text-sm font-medium">Specialization supporting documents</h3>
    <p className="text-sm text-muted-foreground">Upload at least one permit or supporting document relevant to your specialization in addition to the general permit. JPG, PNG, GIF or PDF, up to 5 MB each; maximum 10 documents. Changing documents does not revoke existing verification.</p>
    {documents.map((document) => <div key={document.id} className="flex items-center justify-between gap-3 text-sm">
      {document.url ? <a href={document.url} target="_blank" rel="noopener noreferrer" className="text-emerald-700 underline">{document.description}</a> : <span>{document.description} ({document.status === 'uploading' ? 'upload incomplete' : 'removal incomplete'})</span>}
      <button type="button" disabled={busy} onClick={() => void remove(document.id)} className="text-red-700 underline disabled:opacity-50">Remove</button>
    </div>)}
    <label className="block text-sm">Document description<input value={description} onChange={(event) => setDescription(event.target.value)} maxLength={100} className="mt-1 block w-full rounded-md border p-2" /></label>
    <label className="block text-sm">Select document<input type="file" accept="image/jpeg,image/png,image/gif,application/pdf" onChange={(event) => setFile(event.target.files?.[0] || null)} className="mt-1 block w-full" /></label>
    <button type="button" disabled={busy || !file || !description.trim()} onClick={() => void submit()} className="rounded-md bg-emerald-800 px-3 py-2 text-sm text-white disabled:opacity-50">{busy ? 'Working...' : 'Upload supporting document'}</button>
    {message && <p role="status" className="text-sm">{message}</p>}
  </div>
}
