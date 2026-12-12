import { stations } from './station-codes.mjs';

// Keep the reference as one string in the embedded JavaScript VM. Only destinations
// actually observed on this route need an allocated lookup entry.
const recent = new Map();
const aliases = {
  'WATFORD JUNCTION DC': 'WATFORD JUNCTION',
  'LICHFIELD TRENT VALLEY HL': 'LICHFIELD TRENT VALLEY',
  'LICHFIELD TRENT VALLEY LL': 'LICHFIELD TRENT VALLEY',
  'EDINBURGH WAVERLEY': 'EDINBURGH',
};
function stationCode(destination) {
  const name = destination.trim().toUpperCase();
  if (recent.has(name)) return recent.get(name);
  const key = '\n' + (aliases[name] || name) + '|';
  const at = /[\n\r|]/.test(name) ? -1 : stations.indexOf(key);
  const code = at < 0 ? '' : stations.slice(at + key.length, at + key.length + 3);
  if (recent.size >= 128) recent.clear();
  recent.set(name, code);
  return code;
}

// Wembley Suburban train describer, on the part of the Bakerloo north of Kenton
// shown by this map. Includes Harrow's reversing siding and its access berths.
// Route letters: https://www.davros.org/rail/simsig/wembleysub-manual.html
const bakerlooBerths = new Set(['WS0051', 'WS0052', 'WS0053', 'WS0054', 'WS0055', 'WS0056',
  'WS0305', 'WS0306', 'WS0307']);
const bakerlooRoutes = {
  A: ['EPH', 'To Elephant & Castle'], F: ['QPW', "To Queen's Park"],
  H: ['WIJ', 'To Willesden Junction'], I: ['SBP', 'To Stonebridge Park'],
  J: ['HRW', 'To Harrow & Wealdstone'], K: ['WAT', 'To Waterloo'],
  O: ['LRD', 'Empty to London Road depot'], P: ['QPW', "Empty to Queen's Park"],
  S: ['DEP', 'Stonebridge Park depot working'], T: ['HRW', 'Empty to Harrow & Wealdstone'],
  W: ['KBN', 'Empty to Kilburn High Road'],
};
export function bakerlooWorking(berth, head, service) {
  if (service?.id || service?.ambiguous || !bakerlooBerths.has(berth) || !/^[A-Z][0-9]{3}$/.test(head)) return;
  return bakerlooRoutes[head[0]];
}

// These former stations have no current CRS entry. Use mnemonic labels only
// for the Polar Express demo and leave the service's destination intact.
const historicalPolarStops = {HOLLYBUSH:'HOL', YELVERTON:'YEL'};
const tubeCodes = { ANGEL: 'ZAN', 'QUEENS PARK': 'QPW', WATERLOO: 'WAT', RICHMOND: 'RMD',
  'LONDON ROAD DEPOT': 'LRD', 'STONEBRIDGE PARK DEPOT': 'DEP', 'EDGWARE ROAD': 'EDR' };
function tubeStationCode(destination) {
  const name = destination.toUpperCase().trim().replace(/\s+(?:UNDERGROUND(?: STATION)?|LT|LUL|D\.?C\.?)$/, '')
    .replaceAll('&', 'AND').replace(/['’]/g, '');
  return tubeCodes[name] || stationCode(name);
}

// Three-letter destination plus optional operator. A lone TfL operator keeps
// its roundel alongside the original headcode when no abbreviation is known.
export function trainLabel(service, tube) {
  if (tube) return tube[0] + 'LT';
  if (!service?.id || service.ambiguous) return '';
  if (/\bfreight$/i.test(service.freightCategory || '')) return service.operator === 'se' ? 'FRTse' : 'FRT';
  const op = service.operator;
  const destination = typeof service.destination === 'string' ? service.destination : '';
  const destinationCode = op === 'LT' ? tubeStationCode(destination) : stationCode(destination);
  const crs = destinationCode || (op === 'px' && historicalPolarStops[destination.trim().toUpperCase()]);
  if (!crs) return op === 'LO' || op === 'LT' ? op : '';
  return crs + (op === 'px' || op === 'bd' || (op !== 'ZZ' && /^[A-Z]{2}$/.test(op)) ? op : '');
}

// Branded short name, tag background and foreground in both map themes.
export const operatorTags = {
  // Lowercase keys are reserved for the synthetic recording. SE is a real TOC.
  bd: ['BD', 0x58355c, 0xffe4b6],
  px: ['PX', 0x11294a, 0xf6c25e],
  se: ['SE', 0x76252c, 0xffebc1],
  VT: ['AV', 0x183e42, 0xa6ded1],
  NT: ['NT', 0x29395a, 0xd1defd],
  TP: ['TPE', 0x382c5c, 0xe2d5ff],
  LF: ['LU', 0x173d60, 0xc0e6ff],
  LD: ['LU', 0x173d60, 0xc0e6ff],
  LM: ['WM', 0x512e24, 0xffd6be],
  AW: ['TfW', 0x5c2837, 0xffd7df],
  XC: ['XC', 0x512a43, 0xffd8e9],
  EM: ['EMR', 0x48315f, 0xefddff],
  LO: ['LO', 0x482e0e, 0xffdda7],
  SN: ['SN', 0x15483d, 0xb7f1d3],
};
