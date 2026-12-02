'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'

export function DocumentOcr({ url, isPdf }: { url: string; isPdf: boolean }) {
  const [loading, setLoading] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  const scan = async () => {
    setLoading(true)
    setText('')
    setError(null)
    try {
      const response = await fetch(url, { cache: 'no-store' })
      if (!response.ok) throw new Error('The document could not be loaded. Refresh and try again.')
      const file = await response.blob()
      const { createWorker } = await import('tesseract.js')
      const worker = await createWorker('eng', 1, {
        workerPath: '/ocr-assets/worker.min.js',
        corePath: '/ocr-assets',
        langPath: '/ocr-assets',
        cacheMethod: 'none',
      })
      try {
        let result = ''
        if (isPdf) {
          const pdfjs = await import('pdfjs-dist')
          pdfjs.GlobalWorkerOptions.workerSrc = '/ocr-assets/pdf.worker.min.mjs'
          const document = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise
          try {
            if (document.numPages > 20) throw new Error('This PDF has more than 20 pages. Please review it manually.')
            for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
              const page = await document.getPage(pageNumber)
              const viewport = page.getViewport({ scale: 2 })
              if (viewport.width * viewport.height > 16_000_000) {
                throw new Error('A PDF page is too large to scan. Please review it manually.')
              }
              const canvas = window.document.createElement('canvas')
              canvas.width = Math.ceil(viewport.width)
              canvas.height = Math.ceil(viewport.height)
              await page.render({ canvas, viewport }).promise
              const output = await worker.recognize(canvas)
              result += `${pageNumber > 1 ? '\n\n' : ''}Page ${pageNumber}\n${output.data.text}`
              canvas.width = 0
              canvas.height = 0
              page.cleanup()
            }
          } finally {
            await document.destroy()
          }
        } else {
          const output = await worker.recognize(file)
          result = output.data.text
        }
        if (!result.trim()) throw new Error('No text was detected. Please review the document manually.')
        setText(result)
      } finally {
        await worker.terminate()
      }
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : 'Scanning failed. Please review the document manually.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-3">
      <Button type="button" variant="outline" onClick={scan} disabled={loading}>
        {loading ? 'Scanning document...' : 'Scan document text'}
      </Button>
      <p className="text-xs text-muted-foreground">Text is scanned in your browser and may contain errors. OCR does not verify authenticity; review the original document.</p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {text && <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border border-emerald-100 bg-emerald-50/30 p-3 text-sm">{text}</pre>}
    </div>
  )
}
