/**
 * Urgent tickets that interrupted a ticket. myProject keeps them in two fields of the interrupted ticket:
 * the box "Effect from immediate" and the text "Immediate ID" (ticket numbers, such as 74049/74046).
 *
 * Returns undefined when the box is not ticked, and an empty list when it is but no ticket is named.
 */
export function interruptedByFrom(
  effectFromImmediate: boolean | null | undefined,
  immediateId: string | null | undefined,
  ownOpId: number,
): string[] | undefined {
  if (!effectFromImmediate) return undefined;
  const ids = (immediateId ?? '').match(/(?<!\d)\d{4,7}(?!\d)/g) ?? [];
  return [...new Set(ids.map((id) => `OP-${Number(id)}`))].filter((id) => id !== `OP-${ownOpId}`);
}

/** Label for lists: which urgent tickets interrupted this one; empty when none did. */
export function interruptedByLabel(ticket: { interruptedBy?: readonly string[] | null }): string {
  if (!ticket.interruptedBy) return '';
  return ticket.interruptedBy.length > 0 ? ticket.interruptedBy.join(', ') : 'ไม่ได้ระบุใบ';
}

/** The two myProject fields to save when someone reports which urgent tickets interrupted this one. */
export type InterruptEdits = { effectFromImmediate: true; immediateId: string };

/** Reads the urgent ticket numbers a person typed ("OP-74049, 74046") into the fields to save on myProject. */
export function interruptEdits(
  text: string,
  ownOpId: number,
): { ok: true; ids: string[]; edits: InterruptEdits } | { ok: false; message: string } {
  const typed = interruptedByFrom(true, text, 0) ?? [];
  const ids = typed.filter((id) => id !== `OP-${ownOpId}`);
  if (ids.length === 0) {
    return {
      ok: false,
      message: typed.length > 0 ? 'ใบงานแทรกตัวเองไม่ได้ ใส่เลขใบงานด่วนที่เข้ามาแทรก' : 'ใส่เลขใบงานด่วนที่เข้ามาแทรก เช่น OP-74049',
    };
  }
  return {
    ok: true,
    ids,
    edits: { effectFromImmediate: true, immediateId: ids.map((id) => id.slice(3)).join(',') },
  };
}
