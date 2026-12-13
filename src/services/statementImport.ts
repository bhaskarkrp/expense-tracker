import { File } from 'expo-file-system';

export { importStatement, type ImportSummary } from './statementCore';

/** Opens the file picker and returns the chosen file's text, or null if cancelled. */
export async function pickStatementText(): Promise<{ name: string; text: string } | null> {
  const res = await File.pickFileAsync({ mimeTypes: ['text/csv', 'text/comma-separated-values', 'text/plain', 'application/csv', 'application/vnd.ms-excel', '*/*'] });
  if (res.canceled) return null;
  const file = res.result;
  if (/\.(xlsx?|pdf)$/i.test(file.name)) {
    throw new Error('Only CSV statements are supported. In net banking, download the statement as CSV (or "Delimited"), or open the Excel file and save it as CSV.');
  }
  return { name: file.name, text: await file.text() };
}

