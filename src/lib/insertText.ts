/** Insert text at a cursor/selection range (indices are UTF-16 units). */
export function insertAtCursor(
  value: string,
  start: number,
  end: number,
  insert: string,
): string {
  return value.slice(0, start) + insert + value.slice(end);
}
