export const DIRECTORY_PAGE_SIZE = 10

export function directoryPage(value: string | string[] | undefined) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return 1
  const page = Number(value)
  return Number.isSafeInteger(page) && page <= 100000 ? page : 1
}
