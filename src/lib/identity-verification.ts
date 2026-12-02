export const IDENTITY_BUCKET = 'user_identity_documents'
export const IDENTITY_RETENTION_MS = 90 * 24 * 60 * 60 * 1000
export const IDENTITY_MAX_BYTES = 4 * 1024 * 1024

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const DOCUMENT_NAME = new RegExp(`^${UUID}\\.(?:jpg|png|gif|pdf)$`, 'i')
export const USER_ID = new RegExp(`^${UUID}$`, 'i')

export function identityDocumentUrlLifetime(reviewedAt: string | null, now = Date.now()) {
  if (!reviewedAt) return 900
  const remaining = Math.floor((new Date(reviewedAt).getTime() + IDENTITY_RETENTION_MS - now) / 1000)
  return Number.isFinite(remaining) ? Math.max(0, Math.min(900, remaining)) : 0
}

export function isIdentityDocumentPath(path: string, userId: string) {
  const parts = path.split('/')
  return USER_ID.test(userId) && parts.length === 2 && parts[0] === userId && DOCUMENT_NAME.test(parts[1])
}

export function identityDocumentType(bytes: Uint8Array): { type: string; extension: string } | null {
  const startsWith = (signature: number[]) => signature.every((value, index) => bytes[index] === value)
  if (startsWith([0xff, 0xd8, 0xff])) return { type: 'image/jpeg', extension: 'jpg' }
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { type: 'image/png', extension: 'png' }
  if (startsWith([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWith([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) return { type: 'image/gif', extension: 'gif' }
  if (startsWith([0x25, 0x50, 0x44, 0x46, 0x2d])) return { type: 'application/pdf', extension: 'pdf' }
  return null
}
