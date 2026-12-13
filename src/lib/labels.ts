// How an expense is named in lists: your note first, merchant underneath.
// Statement imports keep the raw bank narration in the note, so they use the merchant as the name.

interface Nameable { note: string; merchant: string; source?: string | null; category_name?: string | null }

export function expenseTitle(e: Nameable): string {
  const useNote = e.note.trim() && e.source !== 'statement';
  return (useNote ? e.note : e.merchant || e.note || e.category_name || 'Expense').trim();
}

/** Merchant shown under the title when the note is the title; '' otherwise. */
export function expenseSubtitle(e: Nameable): string {
  return e.note.trim() && e.source !== 'statement' && e.merchant ? e.merchant : '';
}
