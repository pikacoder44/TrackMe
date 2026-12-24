/** PostgREST returns at most this many rows per request and says nothing about the rest. */
export const PAGE_ROWS = 1000;
const MAX_PAGES = 20;

/**
 * Every row of a query that can outgrow one response. The query needs a unique
 * last sort column, or rows can move between pages.
 */
export async function allRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<{ data: T[]; error: unknown }> {
  const rows: T[] = [];
  for (let i = 0; i < MAX_PAGES; i++) {
    const { data, error } = await page(i * PAGE_ROWS, (i + 1) * PAGE_ROWS - 1);
    if (error) return { data: rows, error };
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < PAGE_ROWS) break;
  }
  return { data: rows, error: null };
}
