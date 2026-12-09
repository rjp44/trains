export function timeWindow(saved) {
  const valid = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (valid(saved?.from) && valid(saved?.to))
    return { enabled: saved.enabled === true, from: saved.from, to: saved.to };
  return { enabled: false, from: '22:00', to: '07:00' };
}

export function inWindow(window, now = Date.now()) {
  if (!window.enabled) return false;
  const local = new Date(now);
  const time = String(local.getHours()).padStart(2, '0') + ':' + String(local.getMinutes()).padStart(2, '0');
  return window.from > window.to ? time >= window.from || time < window.to : time >= window.from && time < window.to;
}
