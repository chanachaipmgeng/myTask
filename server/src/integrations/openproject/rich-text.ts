/**
 * OpenProject "formattable" fields (description, comments) come as `{ format, raw, html }`.
 * `raw` is CommonMark mixed with OpenProject HTML (mentions, figures, escaped characters), which
 * reads as noise when shown as-is. The Scorecard shows these fields as plain text, so this turns
 * the rendered HTML (or the raw text when no HTML is given) into readable lines.
 */
export type OpFormattable = string | { raw?: string | null; html?: string | null } | null | undefined;

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    const lower = name.toLowerCase();
    if (lower in ENTITIES) return ENTITIES[lower]!;
    if (lower.startsWith('#x')) return String.fromCodePoint(parseInt(lower.slice(2), 16));
    if (lower.startsWith('#')) return String.fromCodePoint(parseInt(lower.slice(1), 10));
    return whole;
  });
}

/** Applies a replacement until the text stops changing, so nested or split tags cannot survive one pass. */
function replaceUntilStable(text: string, pattern: RegExp, replacement: string): string {
  let previous: string;
  let current = text;
  do {
    previous = current;
    current = current.replace(pattern, replacement);
  } while (current !== previous);
  return current;
}

/** HTML → plain text with line breaks for blocks and bullets for list items. */
export function htmlToPlainText(html: string): string {
  const text = replaceUntilStable(html, /<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<img\b[^>]*>/gi, ' [รูปภาพ] ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<\/li>/gi, '')
    .replace(/<\/(ul|ol)>/gi, '\n\n')
    .replace(/<\/(p|div|h[1-6]|tr|blockquote|pre|figure|table)>/gi, '\n')
    .replace(/<(td|th)\b[^>]*>/gi, ' | ');
  return tidy(decodeEntities(replaceUntilStable(text, /<[^>]+>/g, '')));
}

/** Raw OpenProject markdown → plain text (fallback when the API gave no HTML). */
export function rawToPlainText(raw: string): string {
  const withoutMarkup = raw
    .replace(/<mention\b[^>]*data-text="([^"]*)"[^>]*>[\s\S]*?<\/mention>/gi, '$1')
    .replace(/<img\b[^>]*>/gi, ' [รูปภาพ] ')
    .replace(/<br\s*\/?>/gi, '\n');
  const withoutHtml = replaceUntilStable(withoutMarkup, /<[^>]+>/g, '');
  // Bold markers go before un-escaping, so escaped "\*" stays a literal asterisk.
  const text = decodeEntities(withoutHtml)
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_m, label: string, url: string) => (label === url ? url : `${label} (${url})`));
  return tidy(text);
}

function tidy(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Tickets sometimes carry server logins ("pass: …"). The Scorecard never needs them, so the
 * value after a password/secret/token label is hidden before the text leaves the API.
 */
const SECRET_LABEL = /((?<![a-z])(?:pass(?:word|wd)?|pwd|รหัสผ่าน|secret|token|api[ _-]?key)\s*[:=：]\s*)([^\n]+)/gi;

export function maskSecrets(text: string): string {
  return text.replace(SECRET_LABEL, (_m, label: string) => `${label}•••••• (ซ่อนโดยระบบ)`);
}

export function opFormattableToText(value: OpFormattable): string {
  if (value == null) return '';
  if (typeof value === 'string') return maskSecrets(rawToPlainText(value));
  if (value.html && value.html.trim()) return maskSecrets(htmlToPlainText(value.html));
  return maskSecrets(rawToPlainText(value.raw ?? ''));
}

/** Extracts unique positive OpenProject attachment IDs referenced inline in description/comment HTML or markdown. */
export function extractInlineAttachmentIds(value: OpFormattable): number[] {
  if (value == null) return [];
  const sources: string[] =
    typeof value === 'string'
      ? [value]
      : [value.html ?? '', value.raw ?? ''].filter((s) => typeof s === 'string' && s.length > 0);
  const seen = new Set<number>();
  const out: number[] = [];
  const pattern = /(?:\/api\/v3)?\/attachments\/(\d+)\/content/gi;
  for (const src of sources) {
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(src)) !== null) {
      const id = Number(m[1]);
      if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out;
}
