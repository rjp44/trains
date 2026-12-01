#!/usr/bin/env python3
"""Extract auditable station panels from the active Network Rail TPS graph."""
from collections import Counter, defaultdict
from contextlib import contextmanager
from heapq import heappop, heappush
import json
from math import hypot
import re
import sys
import tarfile
import xml.etree.ElementTree as ET
from wcml_track_panels import SEAMS, PORTALS


@contextmanager
def xml_stream(path):
    if path.endswith('.xml'):
        with open(path, 'rb') as src:
            yield src
    else:
        with tarfile.open(path, 'r:bz2') as archive:
            with archive.extractfile('XML_p.xml') as src:
                yield src


def catalogue(src):
    tracks, xy, adj, signals = {}, {}, defaultdict(set), defaultdict(set)
    wanted = {c for c, *_ in SEAMS} | {'PRST'}
    depth = 0
    for event, e in ET.iterparse(src, events=('start', 'end')):
        if event == 'start':
            depth += 1
            if depth == 1:
                root = e
            continue
        if depth == 2:
            a = e.attrib
            if e.tag == 'version':
                date = a['date']
            elif e.tag == 'station' and a['abbrev'] in wanted:
                tracks[a['abbrev']] = {t.get('name'): (t.get('description'), [p.get('nodeid') for p in t.findall('way/point')])
                                       for t in e.findall('track') if t.get('validfrom') <= date <= t.get('validTo') and t.get('description') != 'DELETE'}
            elif e.tag == 'node':
                xy[a['businessnumber']] = [float(a['netx']), float(a['nety'])]
            elif e.tag in ('edge', 'signal') and a['validfrom'] <= date <= a['validTo']:
                for d in e.findall('directed'):
                    v = d.find('end/point').get('nodeid')
                    if e.tag == 'signal':
                        signals[v].add(a['name'])
                    else:
                        u = d.find('start/point').get('nodeid')
                        if u != v:
                            adj[u].add(v)
                            adj[v].add(u)
            root.clear()
        depth -= 1
    return date, tracks, xy, adj, signals


def split_seam(code, axis, at, edges, xy, adj):
    ports = {}
    for field in edges.split():
        road, pair = field.split(':')
        u, v = pair.split('/')
        node = code + '/' + road
        a, b = xy[u][axis], xy[v][axis]
        if v not in adj[u] or not a <= at < b:
            raise ValueError(f'{code} {road}: TPS boundary changed')
        if at == a:
            ports[u] = road
            continue
        f = (at-a)/(b-a)
        xy[node] = [p+f*(q-p) for p, q in zip(xy[u], xy[v])]
        adj[u].remove(v)
        adj[v].remove(u)
        adj[u].add(node)
        adj[v].add(node)
        adj[node] = {u, v}
        ports[node] = road
    return ports


def visit(starts, graph):
    seen, queue = set(starts), list(starts)
    while queue:
        for node in graph[queue.pop()]:
            if node not in seen:
                seen.add(node)
                queue.append(node)
    return seen


def spine(edges, coords, start, end):
    # Prefer a smooth through path. Its transverse position supplies a local
    # datum so that bends in the source chart do not tilt the entire railway.
    graph = defaultdict(list)
    for a, b in edges:
        for u, v in ((a,b),(b,a)):
            if coords[u][0] <= coords[v][0]:
                graph[u].append(v)
    queue, cost, parent = [(0,start)], {start:0}, {}
    while queue:
        value, u = heappop(queue)
        if u == end:
            path = [u]
            while path[-1] != start:
                path.append(parent[path[-1]])
            return path[::-1]
        if value != cost[u]:
            continue
        for v in sorted(graph[u]):
            ds, dt = (b-a for a,b in zip(coords[u],coords[v]))
            step = hypot(ds,dt) + abs(dt) * 0.3 + 0.001
            if value + step < cost.get(v,float('inf')):
                parent[v], cost[v] = u, value + step
                heappush(queue,(cost[v],v))
    raise ValueError(f'No continuous through rail from {start} to {end}')


def panel(code, axis, left, right, tracks, xy, adj, signals):
    start, end = PORTALS.get(code, ({}, {}))
    ports = {**left, **right, **start, **end}
    ways = tracks[code]
    station_nodes = {n for _, path in ways.values() for n in path}
    bounds = [xy[n] for n in set(ports) | station_nodes]
    limits = [(min(v)-65,max(v)+65) for v in zip(*bounds)]
    def frame(p):
        x,y = p
        if code in {'TIPTON','WEAVERJ','ACBG','HARTFD','WNSFD','BHAMINT','MADELEY','MRSTNGR','LEAHALL','SNDWDUD','GALTILL'}:
            return [x+y,x-y]
        return [y,x] if axis == 1 else [x,-y]
    coords = {n:frame(p) for n,p in xy.items() if all(a<=v<=b for v,(a,b) in zip(p,limits))}
    buffers = {n for n in coords if len(adj[n]) == 1 and any(hypot(xy[n][0]-xy[s][0], xy[n][1]-xy[s][1])<=5 for s in station_nodes)}
    # Real abutting buffers at the sheep pens / carriage sheds have named
    # signals. Keep their paths to the station even beyond its platform ways.
    if code == 'CREWE':
        buffers.update(n for n in coords if len(adj[n]) == 1 and
                       any(hypot(xy[n][0]-xy[s][0],xy[n][1]-xy[s][1]) <= 8 for s in ['299209','299212']))
    before, after = set(left)|set(start), set(right)|set(end)
    forward, backward = defaultdict(set), defaultdict(set)
    for u in coords:
        for v in adj[u]:
            if v in coords and coords[u][0]<=coords[v][0] and u not in after and v not in before:
                forward[u].add(v)
                backward[v].add(u)
    from_main = visit(before,forward)
    to_main = visit(after,backward)
    visit_buffers = visit(buffers,backward)
    kept = {tuple(sorted((a,b))) for a in from_main | visit(buffers,forward) for b in forward[a]
            if b in to_main or (a in from_main and b in visit_buffers)}
    # Equal-longitude edges can be walked both ways. Peel any out-and-back
    # tails which have no selected road, named continuation or actual buffer.
    graph = defaultdict(set)
    for a,b in kept:
        graph[a].add(b)
        graph[b].add(a)
    leaves = [n for n in graph if len(graph[n]) == 1 and n not in ports and n not in buffers]
    while leaves:
        n = leaves.pop()
        if len(graph[n]) != 1:
            continue
        v = graph[n].pop()
        graph[v].remove(n)
        kept.discard(tuple(sorted((n,v))))
        if len(graph[v]) == 1 and v not in ports and v not in buffers:
            leaves.append(v)
    used = {n for e in kept for n in e}
    # Some branches turn back across the chart (flyovers and chords). Trace
    # each explicitly named continuation to its first physical junction with
    # the selected railway. Never jump between nearby drawing coordinates.
    exits = {}
    for n, title in {**start, **end}.items():
        if n not in used:
            queue, parent, cost = [(0,n)], {}, {n:0}
            while queue:
                distance, u = heappop(queue)
                if distance != cost[u]:
                    continue
                if u in used:
                    while u != n:
                        v = parent[u]
                        kept.add(tuple(sorted((u,v))))
                        used.add(v)
                        u = v
                    break
                for v in sorted(adj[u]):
                    if v not in coords:
                        continue
                    step = distance + hypot(xy[v][0]-xy[u][0], xy[v][1]-xy[u][1]) + 0.001
                    if step < cost.get(v,float('inf')):
                        cost[v],parent[v] = step,u
                        heappush(queue,(step,v))
            if n not in used:
                raise ValueError(f'{code}: branch {title} does not meet the corridor')
        if sum(n in edge for edge in kept) == 1:
            exits[n] = title
    if missing := (set(left)|set(right)) - used:
        raise ValueError(f'{code}: missing boundary {missing}')
    reference = spine(kept,coords,next(n for n in left if left[n]=='DF'),next(n for n in right if right[n]=='DF'))
    for n in list(exits):
        if len(adj[n]) == 1:
            buffers.add(n)
        if len(adj[n]) == 1 or sum(n in edge for edge in kept) != 1:
            del exits[n]
    roads = {name: [desc,[n for n in path if n in used]] for name,(desc,path) in ways.items() if set(path)&used}
    found = defaultdict(set)
    for n in sorted(used):
        for raw in signals[n]:
            match = re.fullmatch(r'SIG\s*:\s*([A-Z]*)\s*(\d+)',raw.strip())
            if match:
                found[match[1]+str(int(match[2]))].add(n)
    return dict(nodes={n:coords[n] for n in sorted(used)}, edges=sorted(kept), spine=reference,
                left=left, right=right, leftOrder=list(left.values()), rightOrder=list(right.values()), exits=exits,
                buffers=sorted(n for n in buffers&used if sum(n in edge for edge in kept)==1), tracks=roads,
                signals={name:ns.pop() for name,ns in sorted(found.items()) if len(ns)==1})


# Open ends of the Preston panel, identified by station track ways at
# PRSTNFJ (Fylde Junction) and PRSTSKB (Skew Bridge). Bays end at buffers.
PRESTON_NORTH = {"329034": "Down slow", "100260": "Up slow", "100258": "Down fast",
                 "100257": "Up fast", "100255": "Down through", "100254": "Up through"}
PRESTON_SOUTH = {"353403": "DS", "353402": "US", "353401": "DF", "353399": "UF"}
PRESTON_NORTH_BAYS = {"298123": "North bay", "298135": "North bay"}
PRESTON_BUFFERS = {"100277": "3C", "100275": "4C"}


def preston_network(nodes, edges, tracks, signals, date):
    # Draw physical connectivity. Opposite directed TPS edges share one rail.
    # This station runs monotonically north to south in the nety coordinate.
    forward, backward = defaultdict(set), defaultdict(set)
    for a, b in edges:
        for u, v in ((a, b), (b, a)):
            if nodes[u][1] <= nodes[v][1] and v not in PRESTON_NORTH and u not in PRESTON_SOUTH:
                forward[u].add(v)
                backward[v].add(u)
    north = visit(PRESTON_NORTH, forward)
    south = visit(PRESTON_SOUTH, backward)
    starts = north | visit(PRESTON_BUFFERS, forward)
    north_bays = visit(PRESTON_NORTH_BAYS, backward)
    kept = sorted({tuple(sorted((a, b))) for a in starts for b in forward[a]
                   if b in south or (a in north and b in north_bays)})
    degree = Counter(node for edge in kept for node in edge)
    ends = set(PRESTON_NORTH) | set(PRESTON_SOUTH) | set(PRESTON_BUFFERS) | set(PRESTON_NORTH_BAYS)
    if {node for node in degree if degree[node] == 1} != ends:
        raise ValueError("Preston panel ends changed; review the station boundaries")
    for track in tracks:
        if re.fullmatch(r"U-[1-6]", track["name"]):
            if not set(track["points"]) <= north & south:
                raise ValueError("No through path for Preston " + track["name"])
    signal_nodes = {}
    for number, node in signals:
        if node in degree:
            if number in signal_nodes and signal_nodes[number] != node:
                raise ValueError("Ambiguous signal PN" + number)
            signal_nodes[number] = node
    return {"signals": signal_nodes, "date": date, "nodes": {n: nodes[n] for n in sorted(degree)}, "edges": kept,
            "north": PRESTON_NORTH, "south": PRESTON_SOUTH, "buffers": {**PRESTON_BUFFERS, **PRESTON_NORTH_BAYS}}


def build(date,tracks,xy,adj,signals):
    previous = {'353403':'DS','353402':'US','353401':'DF','353399':'UF'}
    local = {n:p for n,p in xy.items() if 105270<=p[0]<=105475 and -4865<=p[1]<=-4612}
    edges = {(u,v) for u in local for v in adj[u] if v in local and u<v}
    ways = [dict(name=k,description=d,points=ns,coordinates=[xy[n] for n in ns]) for k,(d,ns) in tracks['PRST'].items()]
    pn = [(m[1],n) for n in local for name in signals[n] if (m:=re.fullmatch(r'SIG: PN(\d+)',name))]
    result = {'PRST':dict(tracks=ways,network=preston_network(local,edges,ways,pn,date))}
    for code,dim,at,edges in SEAMS:
        axis = 'xy'.index(dim)
        following = split_seam(code,axis,at,edges,xy,adj)
        result[code] = panel(code,axis,previous,following,tracks,xy,adj,signals)
        previous = following
    return result


if __name__ == '__main__':
    with xml_stream(sys.argv[1]) as src:
        date,*data = catalogue(src)
    with open(sys.argv[2],'w') as f:
        json.dump({'date':date,'stations':build(date,*data)},f,separators=(',',':'))
        f.write('\n')
