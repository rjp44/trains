import test from 'node:test';
import assert from 'node:assert/strict';
import {BusWatch} from './public/bus-watch.mjs';
import {BusPaths} from './public/bus-layout.mjs';
import {Timetable} from './public/timetable.mjs';
import {busFixes} from './feeds.mjs';
import {readBusArchive} from './bus-archive.mjs';
import {zipSync, strToU8} from 'fflate';

const origin = Date.parse('2026-12-09T12:00:00Z'), day = '2026-12-09';
const tt = new Timetable({
  start:day, end:day, calendars:{a:'1'}, paths:[[[0,0],[20,0]]],
  stops:{A:{group:0,point:[0,0]},B:{group:1,point:[10,0]},C:{group:2,point:[20,0]}},
  groups:['A','B','C'].map(name=>({name,refs:[name]})),
  patterns:[[['A',0,0,1,1,0],['B',300,300,1,1,1],['C',900,900,0,1,1]]],
  trips:[{route:'555',pattern:0,path:0,start:43200,service:'a',destination:'Terminus'}],
});
const project = p=>p;
const watch = ()=>new BusWatch(tt,new BusPaths(tt,project),project,100);
const fix = (distance, seconds, more = {}) => ({id:'bus-1',route:'555',origin:'A',terminus:'C',serviceDate:day,
  departure:new Date(origin).toISOString(),time:origin+1000*seconds,point:[distance,0],...more});
test('the advance alert rings at the configured lead and arrival rings at the stop', () => {
  const model=watch(); let count=0;
  const observe=(v,lead=5,now=v.time)=>model.arrivals([v],2,now,lead,()=>++count)[0];
  assert.equal(observe(fix(9,270)).approach,false);
  assert.equal(count,0);
  const halfway=fix(15,600);
  assert.equal(observe(halfway).eta,origin+900000);
  assert.equal(count,1);
  observe(halfway); assert.equal(count,1);
  assert.equal(observe(fix(17,720)).approach,true);
  observe(fix(18,780)); assert.equal(count,1);
  observe(fix(19.9,880)); observe(fix(20,900)); assert.equal(count,2);
  assert.equal(observe(fix(18,780),5,origin+905000),undefined);
});
test('off disables only advance sound, with no alerts for passed, off-route or replay buses', () => {
  const model=watch(); let count=0;
  const poll=(v,group,ring=()=>++count)=>model.arrivals([v],group,v.time,0,ring);
  assert.equal(poll(fix(15,600),2).length,1);
  assert.equal(poll(fix(17,720),2,null).length,1);
  assert.equal(count,0);
  assert.equal(poll(fix(17,720),1).length,0);
  assert.equal(poll(fix(17,720,{point:[17,8]}),2).length,0);
  poll(fix(17,720),2); assert.equal(count,0);
  poll(fix(20,900),2); poll(fix(20,900),2); assert.equal(count,1);
});
test('two GPS reports straddle the watched call, which disappears from the upcoming list', () => {
  const model=watch(), sounds=[];
  const observe=(v)=>model.arrivals([v],1,v.time,5,arrived=>sounds.push(arrived));
  observe(fix(4,120)); observe(fix(8,240));
  assert.deepEqual(sounds,[false]);
  assert.deepEqual(observe(fix(12,300)),[]);
  observe(fix(12,300)); observe(fix(13,320));
  assert.deepEqual(sounds,[false,true]);
});

test('a monitored call can disappear on passage even without a matched timetable or bearing', () => {
  const eta=origin+300_000;
  const sample=(x,t,more)=>fix(x,t,{terminus:'unmatched',...more});
  const pending={calls:[{ref:'B',next:true,eta}]};
  for (const [name, after, expected] of [
    ['GPS passage',sample(12,310),true],
    ['reported departure',sample(8,310,{lastDeparture:{ref:'B',time:origin+299_000}}),true],
    ['feed gap',sample(12,440),false],
    ['different trip',sample(12,310,{departure:new Date(origin+3600_000).toISOString()}),false],
    ['GPS jump',sample(35,281),false],
    ['still upstream',sample(9,310),false],
  ]) {
    const model=watch(), sounds=[];
    const observe=v=>model.arrivals([v],1,v.time,3,arrived=>sounds.push(arrived));
    observe(sample(8,280,pending)); observe(after); observe(after);
    assert.deepEqual(sounds,expected ? [false,true] : [false],name);
  }
  const model=watch(), sounds=[];
  for (const [x,t,extra] of [[8,280,pending],[9.9,295,pending],[10,300,{calls:[{ref:'B',atStop:true}]}]]) {
    const v=sample(x,t,extra);
    model.arrivals([v],1,v.time,5,arrived=>sounds.push(arrived));
  }
  assert.deepEqual(sounds,[false,true]);
});

test('outbound and return visits to the same pole each get their own pair of alerts', () => {
  const loop = new Timetable({...tt, paths:[[[0,0],[20,0],[0,0]]],
    patterns:[[['A',0,0,1,1,0],['B',300,300,1,1,1],['C',600,600,1,1,1],
               ['B',900,900,1,1,1],['A',1200,1200,0,1,1]]]});
  const model = new BusWatch(loop,new BusPaths(loop,project),project,100);
  const sounds=[];
  for (const [x,t] of [[4,120],[8,260],[12,340],[16,480],[20,600],[15,750],[11,860],[9,940],[9,940]]) {
    const v=fix(x,t,{terminus:'A'});
    model.arrivals([v],1,v.time,3,arrival=>sounds.push([t,arrival]));
  }
  assert.deepEqual(sounds,[[120,false],[340,true],[750,false],[940,true]]);
});

test('last departure and interpolated last-stop passage refine the GPS estimate', () => {
  const model=watch();
  assert.equal(model.predict(fix(15,560,{lastDeparture:{ref:'B',time:origin+360000}}),2,origin+560000).eta,origin+760000);
  const track=watch();
  track.predict(fix(9,280),2,origin+280000);
  track.predict(fix(11,320),2,origin+320000);
  track.predict(fix(13,410),2,origin+410000);
  assert.equal(track.predict(fix(15,500),2,origin+500000).eta,origin+700000);
});
test('a stop-specific source estimate wins, with approach evidence even for an unmatched trip', () => {
  const model=watch(), eta=origin+840000;
  const v=fix(17,720,{calls:[{ref:'C',eta,next:true}],bearing:90});
  assert.equal(model.predict(v,2,v.time).eta,eta);
  const noMatch={...v,terminus:'other'};
  assert.equal(model.predict(noMatch,2,v.time).approach,true);
  assert.equal(model.predict({...noMatch,bearing:270},2,v.time).approach,false);
  assert.equal(model.predict(noMatch,1,v.time),null);
});
test('schedule includes a terminal arrival and excludes the same tracked service', () => {
  assert.equal(tt.nextArrival(2,origin,new Map()).time,'12:15');
  assert.equal(tt.nextArrival(2,origin,new Map([[tt.trips[0],new Set([Date.parse(day)/86400000])]])),null);
});
test('the national archive preserves stop-specific expected times and the last actual departure', () => {
  const xml = '<ServiceDelivery><ResponseTimestamp>2026-12-09T12:00:00Z</ResponseTimestamp><VehicleActivity><RecordedAtTime>2026-12-09T12:00:00Z</RecordedAtTime><MonitoredVehicleJourney><PublishedLineName>555</PublishedLineName><OperatorRef>SCCU</OperatorRef><VehicleRef>1</VehicleRef><VehicleLocation><Longitude>-2.96</Longitude><Latitude>54.43</Latitude></VehicleLocation><PreviousCalls><PreviousCall><StopPointRef>A</StopPointRef><ActualDepartureTime>2026-12-09T11:59:00Z</ActualDepartureTime></PreviousCall></PreviousCalls><MonitoredCall><StopPointRef>B</StopPointRef><ExpectedArrivalTime>2026-12-09T12:02:00Z</ExpectedArrivalTime></MonitoredCall><OnwardCalls><OnwardCall><StopPointRef>C</StopPointRef><ExpectedArrivalTime>2026-12-09T12:09:00Z</ExpectedArrivalTime></OnwardCall></OnwardCalls></MonitoredVehicleJourney></VehicleActivity></ServiceDelivery>';
  const {rows}=readBusArchive(zipSync({'siri.xml':strToU8(xml)}));
  const [bus]=busFixes(rows);
  assert.deepEqual(bus.lastDeparture,{ref:'A',time:origin-60000});
  assert.deepEqual(bus.calls,[{ref:'B',next:true,eta:origin+120000},{ref:'C',eta:origin+540000}]);
});
