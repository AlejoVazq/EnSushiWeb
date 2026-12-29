// Downloads Arrecifes' streets from OpenStreetMap (Overpass) and writes src/data/calles.json, the network the
// router (src/lib/streets.ts) uses. Run it when a street is fixed in OpenStreetMap: npm run calles
import { readFileSync, writeFileSync } from 'node:fs';

/** The delivery area (south, west, north, east): the same box the address search uses */
const BOX = '-34.12,-60.17,-34.01,-60.03';
const OUT = new URL('../src/data/calles.json', import.meta.url);
/** km/h a motorbike really does on each kind of street: they only decide which way is faster */
const SPEEDS = { motorway: 80, trunk: 55, primary: 42, secondary: 38, tertiary: 34, unclassified: 28, residential: 27, living_street: 15, service: 12 };
/** Nobody's door is on these: an address is never placed on them */
const NO_DOORS = new Set(['motorway', 'trunk', 'service']);

const QUERY = `[out:json][timeout:90];
way["highway"](${BOX})->.w;.w out body;.w>;out skel qt;
relation["type"="restriction"](${BOX});out body;`;

const download = async () => {
  if (process.argv[2]) return JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const response = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'User-Agent': 'street-network-builder/1.0' },
    body: new URLSearchParams({ data: QUERY }),
    signal: AbortSignal.timeout(100_000),
  });
  if (!response.ok) throw new Error(`Overpass respondió ${response.status}`);
  return response.json();
};

const data = await download();
if (data.remark) throw new Error(`Overpass: ${data.remark}`);
const position = new Map();
for (const element of data.elements) if (element.type === 'node') position.set(element.id, [element.lat, element.lon]);

const kindOf = (tags) => (tags.highway ?? '').replace(/_link$/, '');
/** The most specific tag wins: motorcycle, motor_vehicle, vehicle, access */
const closed = (tags) => ['no', 'private'].includes(tags.motorcycle ?? tags.motor_vehicle ?? tags.vehicle ?? tags.access ?? 'yes');
const ways = data.elements.filter((e) => e.type === 'way' && SPEEDS[kindOf(e.tags ?? {})] && !closed(e.tags) && e.tags.area !== 'yes');

const uses = new Map();
for (const way of ways) way.nodes.forEach((node, i) => uses.set(node, (uses.get(node) ?? 0) + (i === 0 || i === way.nodes.length - 1 ? 2 : 1)));

// Each way, cut at every junction
let edges = [];
for (const way of ways) {
  const kind = kindOf(way.tags);
  const rough = /^(unpaved|ground|dirt|earth|gravel|sand|mud)$/.test(way.tags.surface ?? '');
  const speed = Math.round(SPEEDS[kind] * (rough ? 0.75 : 1));
  const tag = way.tags['oneway:motorcycle'] ?? way.tags.oneway;
  const reversed = tag === '-1' || tag === 'reverse';
  const oneway = reversed || ['yes', 'true', '1'].includes(tag) || (tag !== 'no' && (['roundabout', 'circular'].includes(way.tags.junction) || kind === 'motorway'));
  const nodes = reversed ? [...way.nodes].reverse() : way.nodes;
  let start = 0;
  for (let i = 1; i < nodes.length; i += 1) {
    if (uses.get(nodes[i]) < 2) continue;
    edges.push({ way: way.id, nodes: nodes.slice(start, i + 1), speed, oneway, noDoors: NO_DOORS.has(kind) || way.tags.highway.endsWith('_link') });
    start = i;
  }
}

// Only the streets you can both get to and come back from (the biggest connected part)
const reach = (from, next) => {
  const seen = new Set([from]);
  const pending = [from];
  while (pending.length > 0) for (const node of next.get(pending.pop()) ?? []) if (!seen.has(node)) { seen.add(node); pending.push(node); }
  return seen;
};
const out = new Map();
const into = new Map();
const link = (map, a, b) => map.set(a, [...(map.get(a) ?? []), b]);
for (const { nodes, oneway } of edges) {
  const [a, b] = [nodes[0], nodes.at(-1)];
  link(out, a, b); link(into, b, a);
  if (!oneway) { link(out, b, a); link(into, a, b); }
}
let main = new Set();
const visited = new Set();
for (const node of out.keys()) {
  if (visited.has(node)) continue;
  const back = reach(node, into);
  const part = new Set([...reach(node, out)].filter((other) => back.has(other)));
  for (const other of part) visited.add(other);
  if (part.size > main.size) main = part;
}
const before = edges.length;
edges = edges.filter(({ nodes }) => main.has(nodes[0]) && main.has(nodes.at(-1)));

// Forbidden turns, as [street and direction you come by, the one you can't take]. Direction: edge * 2, +1 backwards
const arriving = (way, node) => edges.flatMap((e, i) => (e.way !== way ? [] : [...(e.nodes.at(-1) === node ? [i * 2] : []), ...(e.nodes[0] === node && !e.oneway ? [i * 2 + 1] : [])]));
const leaving = (way, node) => edges.flatMap((e, i) => (way !== null && e.way !== way ? [] : [...(e.nodes[0] === node ? [i * 2] : []), ...(e.nodes.at(-1) === node && !e.oneway ? [i * 2 + 1] : [])]));
const bans = new Map();
let used = 0;
const relations = data.elements.filter((e) => e.type === 'relation');
for (const { tags, members } of relations) {
  const rule = tags['restriction:motorcycle'] ?? tags.restriction;
  if (!rule || /motorcycle|motorcar/.test(tags.except ?? '')) continue;
  const one = (role) => members.find((member) => member.role === role);
  const [from, via, to] = [one('from'), one('via'), one('to')];
  if (!from || !to || via?.type !== 'node') continue;
  const targets = leaving(to.ref, via.ref);
  if (targets.length === 0) continue;
  const forbidden = rule.startsWith('only_') ? leaving(null, via.ref).filter((edge) => !targets.includes(edge)) : targets;
  let applied = false;
  for (const a of arriving(from.ref, via.ref)) for (const b of forbidden) {
    // "No U-turn" says it about the street itself; any other rule never means turning back on the way you came
    if (b === (a ^ 1) && rule !== 'no_u_turn' && !rule.startsWith('only_')) continue;
    bans.set(`${a}:${b}`, [a, b]);
    applied = true;
  }
  if (applied) used += 1;
}

// Compact: positions in millionths of a degree from a corner
const origin = [-34.12, -60.17];
const packed = (node) => position.get(node).map((value, axis) => Math.round((value - origin[axis]) * 1e6));
const index = new Map();
const nodes = [];
const idOf = (node) => {
  if (!index.has(node)) { index.set(node, nodes.length / 2); nodes.push(...packed(node)); }
  return index.get(node);
};
const network = {
  source: 'OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)',
  date: (data.osm3s?.timestamp_osm_base ?? new Date().toISOString()).slice(0, 10),
  origin,
  nodes,
  edges: edges.map((e) => [idOf(e.nodes[0]), idOf(e.nodes.at(-1)), e.speed, (e.oneway ? 1 : 0) + (e.noDoors ? 2 : 0), ...e.nodes.slice(1, -1).flatMap(packed)]),
  bans: [...bans.values()],
};
if (network.edges.length < 1000) throw new Error(`Muy pocas calles (${network.edges.length}): no se guardó nada.`);
writeFileSync(OUT, `${JSON.stringify(network)}\n`);
console.log(`${network.edges.length} cuadras (${before - edges.length} sin salida o entrada, afuera), ${nodes.length / 2} esquinas, ${used} de ${relations.length} restricciones de giro. Datos del ${network.date}.`);
