// Reading a list of clients: pasted (a line per client: a name and a phone number, in any order,
// from WhatsApp, Excel or a note), a table (.csv) or a contacts file (.vcf, from a phone).
// No page needed, so the tests read lists with it too (test/client-list.test.js).

const EMAIL_IN = /[^\s@,;<>()"']+@[^\s@,;<>()"']+\.[^\s@,;<>()"']+/g;
// The marks WhatsApp and phones put around numbers and names to keep their direction (invisible).
const MARKS = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\u00ad]/g;
// A phone number inside a line: digits with spaces, dashes, dots or brackets between them.
const PHONE_IN = /(?:\+|00|\()?\d[\d\s().\-–]{5,}\d/g;
export const IMPORT_CHUNK = 2000; // as the server takes at once (worker/index.js → IMPORT_MAX)

/** A phone number as the client list keeps it: digits only, Israeli numbers from 0. */
export function phoneDigits(phone) {
  let d = String(phone ?? '').replace(/\D+/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('9720')) d = d.slice(3);
  else if (d.startsWith('972')) d = `0${d.slice(3)}`;
  // Excel keeps a phone number as a number and drops its 0: 501234567 → 0501234567.
  if (/^[57]\d{8}$/.test(d) || /^[2-489]\d{7}$/.test(d)) d = `0${d}`;
  return d;
}
const phoneOk = (d) => d.length >= 7 && d.length <= 15;
// Israeli numbers come first when a line has more than one number (a date, an id, …).
const israeli = (d) => /^0\d{8,9}$/.test(d);

/** 050-123-4567, 03-123-4567, or the digits as they are. */
export function prettyPhone(d) {
  if (/^0[57]\d{8}$/.test(d)) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  if (/^0[2-489]\d{7}$/.test(d)) return `${d.slice(0, 2)}-${d.slice(2, 5)}-${d.slice(5)}`;
  return d;
}

const cleanName = (s) =>
  String(s ?? '')
    .replace(/[,;|\t:]+/g, ' ')
    .replace(/\(\s*\)|^\s*[()]|[()]\s*$/g, ' ') // (brackets left from a number like (050) 555-4444)
    .replace(/["'״]+/g, (q) => (q === '״' ? q : ' ')) // (keep ״ inside Hebrew names, like צ״ח)
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–.]+|[\s\-–.]+$/g, '')
    .slice(0, 80)
    .trim();

/** A line per client: a name and a phone number in any order (an email too, if there is one). */
function parseLines(text) {
  const clients = [];
  const skipped = [];
  for (const line of String(text).split(/\r?\n/)) {
    const raw = line.replace(MARKS, '').replace(/\u00a0/g, ' ').trim();
    if (!raw) continue;
    const email = (raw.match(EMAIL_IN) || [])[0] || '';
    const rest = raw.replace(EMAIL_IN, ' ');
    const numbers = (rest.match(PHONE_IN) || []).map(phoneDigits).filter(phoneOk);
    const phone = numbers.find(israeli) || numbers[0] || '';
    const name = cleanName(rest.replace(PHONE_IN, ' '));
    if (!phone) skipped.push({ line: raw, why: 'noPhone' });
    else if ([...name].length < 2) skipped.push({ line: raw, why: 'noName' });
    else clients.push({ name, phone, email });
  }
  return { clients, skipped };
}

/** Quoted-printable (older Android phones write Hebrew names this way), as UTF-8. */
function decodeQP(s) {
  const bytes = [];
  const enc = new TextEncoder();
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9a-f]{2}$/i.test(s.slice(i + 1, i + 3))) {
      bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const cp = s.codePointAt(i);
      if (cp > 0xffff) i++;
      bytes.push(...enc.encode(String.fromCodePoint(cp)));
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

const unescapeV = (s) => s.replace(/\\([nN,;:\\])/g, (_, c) => (c === 'n' || c === 'N' ? ' ' : c));

/** A contacts file (vCard, .vcf): its name, a phone number (the mobile first) and an email. */
function parseVCards(text) {
  // Long lines go on in the next line, which starts with a space; quoted-printable ones end with =.
  const lines = [];
  for (const line of String(text).split(/\r?\n/)) {
    const last = lines.length - 1;
    if (/^[ \t]/.test(line) && last >= 0) lines[last] += line.slice(1);
    else if (last >= 0 && /QUOTED-PRINTABLE/i.test(lines[last].split(':')[0]) && lines[last].endsWith('=')) lines[last] = lines[last].slice(0, -1) + line;
    else lines.push(line);
  }
  const clients = [];
  const skipped = [];
  let card = null;
  for (const line of lines) {
    if (/^BEGIN:VCARD/i.test(line)) {
      card = { fn: '', n: '', org: '', tels: [], email: '' };
      continue;
    }
    if (!card) continue;
    if (/^END:VCARD/i.test(line)) {
      const name = cleanName(card.fn || card.n || card.org);
      const tels = card.tels.map((x) => ({ ...x, d: phoneDigits(x.value) })).filter((x) => phoneOk(x.d));
      const phone = (tels.find((x) => x.mobile) || tels.find((x) => israeli(x.d)) || tels[0])?.d || '';
      if (!phone) skipped.push({ line: name || '—', why: 'noPhone' });
      else if ([...name].length < 2) skipped.push({ line: prettyPhone(phone), why: 'noName' });
      else clients.push({ name, phone, email: card.email });
      card = null;
      continue;
    }
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const head = line.slice(0, colon);
    const key = head.split(';')[0].replace(/^.*\./, '').toUpperCase(); // (item1.TEL → TEL)
    let value = line.slice(colon + 1);
    if (/ENCODING=QUOTED-PRINTABLE|;QUOTED-PRINTABLE/i.test(head)) value = decodeQP(value);
    value = unescapeV(value).replace(MARKS, '').trim();
    if (key === 'FN') card.fn = value;
    else if (key === 'N') {
      const [last = '', first = '', middle = ''] = value.split(';');
      card.n = [first, middle, last].filter(Boolean).join(' ');
    } else if (key === 'ORG') card.org = value.split(';')[0];
    else if (key === 'TEL') card.tels.push({ value, mobile: /CELL|MOBILE|IPHONE/i.test(head) });
    else if (key === 'EMAIL' && !card.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) card.email = value;
  }
  return { clients, skipped };
}

/**
 * Whatever was pasted or chosen → the clients in it (once per phone number) and the lines that
 * couldn't be read (no phone number, or no name).
 */
export function parseClients(text) {
  const { clients, skipped } = /BEGIN:VCARD/i.test(text) ? parseVCards(text) : parseLines(text);
  const seen = new Set();
  const once = clients.filter((c) => !seen.has(c.phone) && seen.add(c.phone));
  return { clients: once, skipped, repeated: clients.length - once.length };
}

/** A file as text: UTF-8, or the older Hebrew encoding Excel saves CSV files in. */
export async function readText(file) {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1255').decode(buf);
  }
}

/** A contacts file → the same lines as a pasted list ("name 050-123-4567"), so it can be edited. */
export const asLines = (clients) => clients.map((c) => [c.name, prettyPhone(c.phone), c.email].filter(Boolean).join(' ')).join('\n');
