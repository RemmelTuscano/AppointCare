import 'server-only'

import ExcelJS from 'exceljs'
import { createAdminClient } from '@/lib/supabase/admin'
import { maskEmail, maskPhone } from '@/lib/privacy-masking'

export const ADMIN_BACKUP_BUCKET = 'admin_backups'
export const ADMIN_BACKUP_RETENTION_DAYS = 30
export const ADMIN_BACKUP_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export const ADMIN_BACKUP_TABLES = ['profiles', 'clinics', 'doctors', 'appointments', 'notifications', 'clinic_ratings', 'follow_up_reminders', 'clinic_supporting_documents'] as const

const PAGE_SIZE = 1000
const backupFilenamePattern = /^appointcare-redacted-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.xlsx$/
const legacyBackupFilenamePattern = /^appointcare-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.xlsx$/

type AdminBackupClient = NonNullable<ReturnType<typeof createAdminClient>>

export function createAdminBackupFilename(date = new Date()) {
  return `appointcare-redacted-${date.toISOString().replace(/[:.]/g, '-')}.xlsx`
}

export function isAdminBackupFilename(filename: string) {
  return backupFilenamePattern.test(filename)
}

export function isRetainedBackupFilename(filename: string) {
  return isAdminBackupFilename(filename) || legacyBackupFilenamePattern.test(filename)
}

const exportedFields: Partial<Record<typeof ADMIN_BACKUP_TABLES[number], string[]>> = {
  profiles: ['id', 'full_name', 'role', 'email', 'phone', 'created_at'],
  appointments: ['id', 'clinic_id', 'doctor_id', 'scheduled_at', 'status', 'created_at'],
  notifications: ['id', 'type', 'is_read', 'created_at'],
  clinic_ratings: ['clinic_id', 'stars', 'created_at', 'updated_at'],
  follow_up_reminders: ['id', 'status', 'email_status', 'sms_status', 'created_at', 'updated_at'],
  clinic_supporting_documents: ['id', 'clinic_id', 'status', 'created_at'],
}

export async function createAdminBackupWorkbook(admin: AdminBackupClient) {
  const exportedAt = new Date().toISOString()
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'AppointCare'
  workbook.created = new Date(exportedAt)

  for (const table of ADMIN_BACKUP_TABLES) {
    const rows: Record<string, unknown>[] = []
    for (let offset = 0; ; offset += PAGE_SIZE) {
      let query = admin
        .from(table)
        .select('*')
        .order(table === 'clinic_ratings' ? 'clinic_id' : 'id', { ascending: true })
      if (table === 'clinic_ratings') query = query.order('patient_id', { ascending: true })
      const { data, error } = await query.range(offset, offset + PAGE_SIZE - 1)

      if (error) throw new Error(`Backup failed while reading ${table}: ${error.message}`)
      rows.push(...((data || []) as Record<string, unknown>[]).map((row) => {
        const fields = exportedFields[table]
        if (!fields) return row
        const safe = Object.fromEntries(fields.filter((field) => field in row).map((field) => [field, row[field]]))
        if (table === 'profiles') {
          safe.email = typeof row.email === 'string' ? maskEmail(row.email) : null
          safe.phone = typeof row.phone === 'string' ? maskPhone(row.phone) : null
        }
        return safe
      }))
      if (!data || data.length < PAGE_SIZE) break
    }

    const worksheet = workbook.addWorksheet(table.charAt(0).toUpperCase() + table.slice(1))
    const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))]

    if (keys.length > 0) {
      worksheet.columns = keys.map((key) => ({
        header: key,
        key,
        width: Math.min(Math.max(key.length + 2, 14), 32),
      }))
      worksheet.addRows(rows.map((row) => Object.fromEntries(keys.map((key) => [key, formatCell(row[key])]))) )
      worksheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
      worksheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF174C40' } }
      worksheet.views = [{ state: 'frozen', ySplit: 1 }]
      worksheet.autoFilter = { from: 'A1', to: `${worksheet.getColumn(keys.length).letter}1` }
    } else {
      worksheet.addRow(['No records'])
    }
  }

  return {
    buffer: await workbook.xlsx.writeBuffer(),
    exportedAt,
    tables: ADMIN_BACKUP_TABLES,
  }
}

function formatCell(value: unknown): string | number | boolean | Date | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  return JSON.stringify(value)
}
