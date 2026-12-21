// Optional conversion of the CC0 MakeHuman sources. The viewer works offline.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { updateNormals } from '../src/exame-fisico/skinning.js';

const revision = 'a8bc2d54ff0ac92e78ff71431b1023eda42bf482';
const root = 'https://raw.githubusercontent.com/makehumancommunity/makehuman/' + revision + '/makehuman/data/';
async function read(path) {
  const response = await fetch(root + path);
  if (!response.ok) throw Error(path + ' · HTTP ' + response.status);
  return response.text();
}
const [obj, rig, adult, muscle] = await Promise.all([
  '3dobjs/base.obj', 'rigs/default_weights.mhw', 'targets/macrodetails/caucasian-male-young.target',
  'targets/macrodetails/universal-male-young-maxmuscle-averageweight.target',
].map(read));

const points = [], faces = [], landmarks = {};
let group;
for (const line of obj.split('\n')) {
  const [kind, ...values] = line.trim().split(/\s+/);
  if (kind === 'v') points.push(values.map(x => .1 * Number(x)));
  if (kind === 'g') group = values[0];
  if (kind !== 'f') continue;
  const ids = values.map(s => parseInt(s, 10) - 1);
  if (group === 'body') {
    if (ids.length !== 4) throw Error('Face de controle inválida.');
    faces.push(ids);
  } else if (group.startsWith('joint-')) {
    const joint = landmarks[group.slice(6)] ??= new Set();
    for (const i of ids) joint.add(i);
  }
}
for (const [target, strength] of [[adult, 1], [muscle, .55]]) {
  for (const line of target.split('\n')) {
    if (!/^\d/.test(line)) continue;
    const [i,...delta] = line.split(/\s+/).map(Number);
    for (let a = 0; a < 3; a++) points[i][a] += .1 * strength * delta[a];
  }
}
for (const [name, ids] of Object.entries(landmarks)) {
  landmarks[name] = [0,1,2].map(a => [...ids].reduce((s,i) => s + points[i][a], 0) / ids.size);
}

const count = 1 + Math.max(...faces.flat());
if (count !== 13380 || faces.length !== 13378) throw Error('Revisão incompatível da base.');
const groups = {};
for (const [name, weights] of Object.entries(JSON.parse(rig).weights)) {
  const part = name.split('.')[0];
  const key = /^(upperarm|lowerarm|wrist|metacarpal|finger)/.test(part) ? 'arm'
    : /^(upperleg|lowerleg|foot|toe)/.test(part) ? 'leg' : null;
  if (!key) continue;
  for (const [i,w] of weights) {
    if (i >= count) continue;
    const region = groups[key] ??= new Float32Array(count);
    region[i] += w;
    if (/^(finger|toe)/.test(part)) (groups[part] ??= new Float32Array(count))[i] += w;
  }
}

// The standard GLB triangle stream is for interoperability. Keep the ordered
// quads as a separate accessor so no importer needs to guess the diagonals.
const blocks = [], accessors = [], bufferViews = [];
let size = 0;
function add(array, type, components, extra = {}) {
  const block = Buffer.from(array.buffer);
  const bufferView = bufferViews.push({buffer:0, byteOffset:size, byteLength:block.length}) - 1;
  blocks.push(block);
  size += block.length;
  if (size % 4) {
    blocks.push(Buffer.alloc(4 - size%4));
    size += 4 - size%4;
  }
  return accessors.push({bufferView, componentType:array instanceof Uint16Array ? 5123 : 5126,
    type, count:array.length/components, ...extra}) - 1;
}
const positions = Float32Array.from(points.slice(0,count).flat());
const indices = Uint16Array.from(faces.flatMap(([a,b,c,d]) => [a,b,c,a,c,d]));
const normals = new Float32Array(positions.length);
updateNormals({positions, indices, normals});
const bounds = fn => [0,1,2].map(a => fn(...points.slice(0,count).map(p => p[a])));
const attributes = {
  POSITION:add(positions, 'VEC3', 3, {min:bounds(Math.min), max:bounds(Math.max)}),
  NORMAL:add(normals,'VEC3',3),
};
const regions = Object.fromEntries(Object.entries(groups).map(([k,values]) => [k,add(values,'SCALAR',1)]));
const primitive = {attributes, indices:add(indices,'SCALAR',1),
  extras:{quads:add(Uint16Array.from(faces.flat()),'VEC4',4), landmarks, regions}};
const gltf = {
  asset:{version:'2.0', copyright:'MakeHuman Community, CC0 1.0', generator:'Exame3D', extras:{revision}},
  scene:0, scenes:[{nodes:[0]}], nodes:[{mesh:0}], meshes:[{name:'hm08',primitives:[primitive]}],
  accessors, bufferViews, buffers:[{byteLength:size}],
};
const json = Buffer.from(JSON.stringify(gltf));
const header = Buffer.alloc(20), binary = Buffer.alloc(8), padding = Buffer.alloc((-json.length)&3, 32);
const bytes = json.length + padding.length;
[0x46546c67,2,28+bytes+size,bytes,0x4e4f534a].forEach((n,i) => header.writeUInt32LE(n,4*i));
binary.writeUInt32LE(size);
binary.writeUInt32LE(0x004e4942,4);
const file = Buffer.concat([header,json,padding,binary,...blocks]);
const url = new URL('../src/exame-fisico/hm08.glb',import.meta.url);
if (!existsSync(url) || !readFileSync(url).equals(file)) writeFileSync(url,file);
console.log(count + ' vértices, ' + faces.length + ' quadriláteros, ' + file.length + ' bytes');
