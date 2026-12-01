export const CLINIC_TYPES = [
  'General Medicine',
  'Dental',
  'Pediatrics',
  'OB-GYN',
  'Specialty Medicine',
  'Diagnostic Laboratory',
  'Medical Imaging',
  'Physical Therapy',
] as const

export const UNCLASSIFIED_CLINIC_TYPE = 'Unclassified'
export type ClinicCategory = typeof CLINIC_TYPES[number] | typeof UNCLASSIFIED_CLINIC_TYPE

export function clinicCategory(type: string | null): ClinicCategory {
  return CLINIC_TYPES.find((category) => category === type) ?? UNCLASSIFIED_CLINIC_TYPE
}
