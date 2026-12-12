// Build a synthetic recording in the ordinary Hemel train-describer format.
// Timing-point names are drawn from Network Rail CORPUS and the historical stations.
import {readFileSync, writeFileSync} from 'node:fs';
import {berthDiagram, corridorTracks, junctionReplayPoints} from '../rail.mjs';
import {watchStations} from '../public/rail-watch.mjs';

const data = new URL('../public/data/', import.meta.url);
const layout = JSON.parse(readFileSync(new URL('corridor.json', data)));
const diagram = berthDiagram(layout), {positions} = diagram;
const startTime = Date.UTC(2026, 11, 25, 8, 25);
const stepMs = 3000, stepsPerTrip = 44;
const dc = layout.branches.find(b => b.id === 'dc');
const tunes = {
  jingle:'polar-express-jingle-bells.wav', deck:'santa-enterprises-deck-the-halls.wav',
  polar:'polar-express-theme.wav', wish:'we-wish-you-a-merry-christmas.wav',
  joy:'joy-to-the-world.wav', birthday:'happy-birthday.wav'
};
const routes = [
  {operator:'px', track:'DF', beforeHemel:2, trips:[
    ['1P25','polar','North Pole IEP Depot','Birmingham Snow Hill'],
    ['1H25','wish','Winterbourne','Hollybush'],
    ['1Y25','joy','Star Crossing Halt','Yelverton']]},
  {operator:'se', track:'US', beforeHemel:8, trips:[
    ['6S25','deck','Tinsley Yard','North Pole IEP Depot','Beech blocks and brass axles'],
    ['6B25','jingle','Bellingham Siding','Bellshill','Velvet ribbon and wrapping paper'],
    ['6T25','deck','Bellgrove','Tinsley Yard','Tinplate for clockwork locomotives']]},
  {operator:'LT', track:'up', offset:15, trips:[
    ['A125',null,'Watford Junction','Angel'],['A225',null,'Star Lane','Angel'],['A325',null,'Angel Road','Angel']]},
  {operator:'LO', track:'down', offset:22, trips:[
    ['2T25',null,"Shepherd's Bush",'Turkey Street'],['2S25',null,'Angel Road',"Shepherd's Bush"],['2W25',null,'Bellingham','Shepherds Well']]}
];
const allBerths = corridorTracks(layout).flatMap(track => track.berths);
const stationFor = new Map(watchStations(layout).flatMap(station => station.berths.map(([id]) => [id,station.id])));
const running = routes.map(route => {
  const track = [...layout.tracks, ...dc.tracks].find(t => t.id === route.track);
  const berths = [...track.berths];
  if (route.operator === 'LT' || route.operator === 'LO') {
    const platform = route.track === 'up' ? '3' : '2';
    berths.push(...dc.tracks.find(t => t.id === 'terminal').berths.filter(b => b.platform === platform));
  }
  const down = route.track === 'down' || track.direction === 1;
  berths.sort((a,b) => (positions.get(a.id) - positions.get(b.id)) * (down ? 1 : -1));
  const hemelIndex = berths.findIndex(b => b.mile === 0);
  const hemelStep = Math.ceil(hemelIndex * stepsPerTrip / berths.length);
  const offset = route.offset ?? hemelStep - route.beforeHemel;
  return {...route, berths, down, offset, hemelStep};
});
const hhmm = time => new Date(time).toISOString().slice(11,16).replace(':','');
const clock = time => new Date(time).toISOString().slice(11,16);
const frames = [], hemelCalls = {}, cues = [];
let previousValues = {}, previousServices = '';
const lastStation = new Map();
// Work backwards from the joint arrival, one berth per replay step. On the Abbey
// branch the ordinary panel uses station reports, then the real platform 11 berth.
const birthdayArrival = 124;
const watford = layout.stations.find(s => s.code === 'WFJ');
const hemel = layout.stations.find(s => s.code === 'HML');
const mainBerths = id => layout.tracks.find(t => t.id === id).berths;
const upFast = mainBerths('UF').filter(b => b.mile >= hemel.mile).sort((a,b) => b.mile - a.mile);
const downSlow = mainBerths('DS').filter(b => b.mile <= hemel.mile).sort((a,b) => a.mile - b.mile);
const points = junctionReplayPoints(layout, diagram);
const yard = points.find(p => p.id === 'WJXYRD'), merge = points.find(p => p.id === 'WJXUSJ');
const upSlow = [yard, merge, ...mainBerths('US').filter(b => positions.get(b.id) < merge.x)
  .sort((a,b) => b.mile - a.mile)];
const abbey = layout.branches.find(branch => branch.id === 'abbey');
const branchStops = abbey.stations.filter(s => s.code !== watford.code).sort((a,b) => b.distance-a.distance);
const platform11 = abbey.tracks[0].berths.filter(b => b.platform === '11');
const fastStart = birthdayArrival - upFast.length + 1;
const slowReturn = birthdayArrival - downSlow.length + 1;
const offscreenSteps = 6, stepsPerBranchStop = 2;
const slowOutbound = slowReturn - offscreenSteps - upSlow.length;
const platformStep = slowOutbound - 1;
const abbeyStart = platformStep - stepsPerBranchStop * branchStops.length;
const arrivalTime = startTime + birthdayArrival * stepMs;
const birthdayService = {operator:'bd', destination:'Hemel Hempstead', arrival:hhmm(arrivalTime), delay:0};
const pickering = {...birthdayService, id:'XM1B25BD25', uid:'X00040', head:'1B25', origin:'Pickering', departure:'0745'};
const stAlbans = {...birthdayService, id:'XM1A25BD25', uid:'X00041', head:'1A25', origin:'St Albans',
  departure:hhmm(startTime + abbeyStart * stepMs)};
for (const service of [pickering,stAlbans])
  hemelCalls[service.id] = {uid:service.uid, booked:clock(arrivalTime), delay:0};

function placeTrain(values, services, berths, index, service) {
  const berth = berths[index];
  if (values[berth.id]) throw Error('Two trains in berth '+berth.id);
  services[berth.id.slice(0,2)+'/'+service.head] = service;
  values[berth.id] = service.head;
  for (const b of [berth,berths[index-1]]) if (b?.bit) values[b.bit] = 'on';
}
for (let step = 0; step < 3 * stepsPerTrip; ++step) {
  const time = startTime + step * stepMs, values = {}, services = {};
  for (const b of allBerths) if (b.bit) values[b.bit] = 'off';
  for (const [i, route] of running.entries()) {
    const phase = step + route.offset, tripNumber = Math.floor(phase / stepsPerTrip);
    if (tripNumber >= route.trips.length) continue;
    const index = Math.floor(phase % stepsPerTrip * route.berths.length / stepsPerTrip);
    const berth = route.berths[index];
    const [head, tune, origin, destination, load] = route.trips[tripNumber];
    const id = 'XM' + head + String(i) + String(tripNumber) + '25';
    const uid = 'X' + String(i*10 + tripNumber).padStart(5,'0');
    const began = startTime + (tripNumber*stepsPerTrip-route.offset)*stepMs;
    const service = {id, uid, head, operator:route.operator, origin, destination,
      departure:hhmm(began-30*60000), arrival:hhmm(began+60*60000), delay:0};
    const stops = route.operator === 'px';
    if (load) Object.assign(service,{load, freightCategory:'Christmas freight'});
    placeTrain(values, services, route.berths, index, service);
    if (route.beforeHemel !== undefined) {
      const booked = hhmm(began+route.hemelStep*stepMs);
      hemelCalls[id] = stops ? {uid,booked:booked.slice(0,2)+':'+booked.slice(2),delay:0} : {uid,passing:true};
      const station = stationFor.get(berth.id);
      if (step && station && lastStation.get(i) !== station) {
        cues.push({ms:time-startTime,station,tune,down:route.down,stops});
      }
      lastStation.set(i,station);
    }
  }
  if (step === platformStep) placeTrain(values, services, platform11, 0, stAlbans);
  if (step >= slowOutbound && step < slowOutbound + upSlow.length)
    placeTrain(values, services, upSlow, step-slowOutbound, stAlbans);
  if (step >= slowReturn)
    placeTrain(values, services, downSlow, Math.min(step-slowReturn, downSlow.length-1), stAlbans);
  if (step >= fastStart)
    placeTrain(values, services, upFast, Math.min(step-fastStart, upFast.length-1), pickering);
  if (step === birthdayArrival)
    cues.push({ms:time-startTime, station:'HML', tune:'birthday', down:false, stops:true});
  for (const key of Object.keys(previousValues)) if (!(key in values)) values[key] = '';
  const firstFrame = frames.length;
  const serviceSnapshot = JSON.stringify(services);
  for (const area of layout.areas) {
    const delta = Object.fromEntries(Object.entries(values).filter(([key,v]) =>
      key.startsWith(area) && (!step || v !== previousValues[key])));
    if (!step || Object.keys(delta).length) {
      const frame = {time, received:time, area, values:delta};
      if (!step) frame.full = true;
      if (serviceSnapshot !== previousServices) {frame.services = services;previousServices = serviceSnapshot;}
      frames.push(frame);
    }
  }
  const branchStep = step - abbeyStart;
  const stop = branchStops[Math.floor(branchStep / stepsPerBranchStop)];
  if (!step || step === platformStep || (stop && branchStep % stepsPerBranchStop === 0)) {
    const reports = stop ? [{...stAlbans, station:stop.code, action:'departed', at:clock(time)}] : [];
    if (frames.length === firstFrame) frames.push({time, received:time});
    frames[firstFrame].abbey = {available:true, checked:time, reports};
  }
  previousValues = values;
}
frames.push({time:startTime+3*stepsPerTrip*stepMs, area:'R1', values:{}});
writeFileSync(new URL('christmas-replay.json',data), JSON.stringify({
  source:'Christmas Day demo', loop:true, startTime, hemelCalls, tunes, cues, frames
})+'\n');
