/** Local calendar date as YYYY-MM-DD. */
export function localDate(ms: number = Date.now()): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** The calendar date before the given YYYY-MM-DD date. */
export function previousDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return localDate(new Date(y, m - 1, d - 1).getTime());
}

/** ISO 8601 timestamp with the local UTC offset, e.g. 2026-12-04T09:30:12.000+09:00. */
export function localIso(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

export function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  if (max <= 1) return chars.slice(0, max).join('');
  return chars.slice(0, max - 1).join('') + '…';
}

/** m:ss, or h:mm:ss from one hour. */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/**
 * Split text into pages of at most `maxChars` characters, breaking at paragraph, line, sentence
 * or word boundaries where possible.
 */
export function paginate(text: string, maxChars: number): string[] {
  const pages: string[] = [];
  let rest = Array.from(text.trim());
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars).join('');
    const min = Math.floor(maxChars * 0.5);
    let cut = -1;
    for (const separator of ['\n\n', '\n', '. ', '。', ' ']) {
      const at = window.lastIndexOf(separator);
      if (at >= min) {
        cut = Array.from(window.slice(0, at + separator.length)).length;
        break;
      }
    }
    if (cut <= 0) cut = maxChars;
    pages.push(rest.slice(0, cut).join('').trim());
    rest = Array.from(rest.slice(cut).join('').trimStart());
  }
  if (rest.length > 0) pages.push(rest.join(''));
  return pages.length > 0 ? pages : [''];
}
