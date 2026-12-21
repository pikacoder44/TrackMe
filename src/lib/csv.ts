/**
 * One quoted CSV cell. Text that starts with = + - @ (or a tab or carriage
 * return) is read as a formula by Excel and Sheets, so a member could plant
 * one in a description and have it run when a manager opens the export. A
 * leading apostrophe keeps it plain text.
 */
export function csvText(value: string | null | undefined): string {
  let text = value ?? "";
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
