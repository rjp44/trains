import { schedulePath } from './hemel.mjs';

// CIF End User Specification, Appendix A, Train Category. These describe
// the booked working. Historic business names in CIF are not operator IDs.
const categories = {
  H2: 'Automotive freight', H3: 'Automotive freight', J2: 'Automotive parts freight',
  H1: 'Intermodal freight', H9: 'Intermodal freight', J9: 'Intermodal freight',
  B1: 'Metals freight', B4: 'Aggregates freight', B5: 'Waste freight',
  B6: 'Building materials freight', J6: 'Building materials freight',
  B7: 'Petroleum freight', J5: 'Chemicals freight', J4: 'Industrial minerals freight',
  A0: 'Coal freight', E0: 'Coal freight', J3: 'Food freight', J8: 'General merchandise freight',
  DD: 'Departmental train', DH: 'Civil engineering train', DI: 'Mechanical and electrical engineering train',
  DQ: 'Stores train', DT: 'Test train', DY: 'Signalling and telecoms engineering train',
  ZZ: 'Light locomotive', ZB: 'Locomotive and brake van',
  EE: 'Empty coaching stock', EL: 'Empty metro stock', ES: 'Empty coaching stock and staff',
};

// Read only the summary and activation fields. Overnight workings can have
// timing rows on two dates, while the schedule itself is keyed by its origin day.
export function readFreightCategory(html, service, path) {
  const heading = /<h2\b[^>]*>([^<]*)<\/h2>/i.exec(html)?.[1];
  const day = /Real time data is shown for \w+ (\d\d\/\d\d\/\d\d)\s*<\/td>/i.exec(html)?.[1];
  if (!heading?.includes('(' + service.uid + ')') || !day || !path.endsWith('/' + day)) return;
  const activations = html.matchAll(/<td>\s*Activated\s*<\/td>\s*<td\b[^>]*>\s*Train ID = "([A-Z0-9]+)"/gi);
  let matched = false;
  for (const [, id] of activations) {
    if (id !== service.id) return;
    matched = true;
  }
  if (!matched) return;
  const codes = new Set(Array.from(
    html.matchAll(/<td>\s*Train category\s*<\/td>\s*<td>\s*([A-Z0-9]{2})\s*<\/td>/gi),
    (m) => m[1].toUpperCase(),
  ));
  if (codes.size === 1) {
    const [code] = codes;
    if (categories[code]) return categories[code];
  }
  if (/<td>\s*Train Status\s*<\/td>\s*<td>\s*[F2]\s*<\/td>/i.test(html)) return 'Freight';
}

export function createFreightCategories({ formatDay, url = (path) => path } = {}) {
  const records = new Map();
  let busy = false;
  const key = (s) => s.id + '/' + s.uid + '/' + s.startTime;
  const get = (s) => records.get(key(s))?.label;
  async function refresh(services, fresh) {
    if (busy) return;
    const now = Date.now();
    for (const [berth, s] of Object.entries(services)) {
      if (!/^[A-Z0-9]{10}$/.test(s.id) || !fresh(berth.slice(0, 2))) continue;
      if (s.operator !== 'ZZ' && !/^[4678][A-Z]\d{2}$/.test(berth.slice(3))) continue;
      const id = key(s);
      const entry = records.get(id);
      if (entry && (entry.label || now < entry.retry)) continue;
      const path = schedulePath(s, undefined, formatDay);
      if (!path) continue;
      if (!entry && records.size >= 256) records.delete(records.keys().next().value);
      const record = { retry: now + 300000 };
      records.set(id, record);
      busy = true;
      try {
        const res = await fetch(url(path), { signal: AbortSignal.timeout(8000) });
        if (res.ok) record.label = readFreightCategory(await res.text(), s, path);
        return record.label;
      } catch {
        // Timetable failures leave train tracking and feed freshness alone.
        return;
      } finally {
        busy = false;
      }
    }
  }
  return { get, refresh };
}
