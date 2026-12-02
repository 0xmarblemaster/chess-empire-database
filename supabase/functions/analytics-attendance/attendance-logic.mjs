// Pure helpers for analytics-attendance (imported by index.ts and the node tests).

// PostgREST on this project caps every response at max_rows = 1000.
export const PAGE_SIZE = 1000

// Fetch every row of a query, paging past the 1000-row cap. buildQuery must
// return a fresh query each call, ordered on a unique key so pages don't
// overlap or skip rows.
export async function fetchAll(buildQuery, pageSize = PAGE_SIZE) {
  const out = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1)
    if (error) throw error
    const rows = data || []
    out.push(...rows)
    if (rows.length < pageSize) break
  }
  return out
}

// First and last calendar day of a month as YYYY-MM-DD. The old code always
// used day 31, which Postgres rejects for 30-day months and February.
export function monthRange(year, month) {
  const y = parseInt(year, 10)
  const m = parseInt(month, 10)
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return null
  const mm = String(m).padStart(2, '0')
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(lastDay).padStart(2, '0')}` }
}
