// Compact static glTF 2.0 with world-space coordinates. Ignore guides, furniture
// and unused vertices under clothes. Vertex colours in glTF are linear.
const align = n => (n + 3) & ~3;
const utf8 = new TextEncoder();
const linear = channel => {
  const c = channel / 255;
  return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
};

export function exportGLB(scene) {
  const json = {
    asset: { version: '2.0', generator: 'Exame3D', copyright: 'MakeHuman Community, CC0 1.0' },
    scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [],
    materials: [{ doubleSided: true, pbrMetallicRoughness: {metallicFactor: 0, roughnessFactor: .78} }],
  };
  const blocks = [];
  let size = 0;
  function attribute(data, bounds = {}) {
    const indices = data instanceof Uint16Array;
    const bufferView = json.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: data.byteLength,
      target: indices ? 34963 : 34962 }) - 1;
    blocks.push(new Uint8Array(data.buffer));
    size += align(data.byteLength);
    return json.accessors.push({ bufferView, componentType: indices ? 5123 : 5126,
      type: indices ? 'SCALAR' : 'VEC3', count: data.length / (indices ? 1 : 3), ...bounds }) - 1;
  }
  for (const { tag, geometry: g } of scene.meshes) {
    if (!['body','examiner'].includes(tag) || !g.positions) continue;
    const used = new Set(g.indices), remap = new Uint16Array(g.positions.length / 3);
    const p = new Float32Array(3 * used.size), n = new Float32Array(p.length), c = new Float32Array(p.length);
    const min = Array(3).fill(Infinity), max = Array(3).fill(-Infinity);
    let v = 0;
    for (const index of used) {
      remap[index] = v;
      const a = index * 3, length = Math.hypot(g.normals[a], g.normals[a+1], g.normals[a+2]);
      for (let k = 0; k < 3; k++) {
        const b = 3*v+k;
        p[b] = g.positions[a+k];
        n[b] = length > 1e-8 ? g.normals[a+k]/length : Number(k === 1);
        c[b] = linear(g.colors[a+k]);
        if (!Number.isFinite(p[b]+n[b]+c[b])) throw Error('Vértice inválido');
        min[k] = Math.min(min[k], p[b]);
        max[k] = Math.max(max[k], p[b]);
      }
      v++;
    }
    const attributes = {POSITION: attribute(p,{min,max}), NORMAL: attribute(n), COLOR_0: attribute(c)};
    const indices = attribute(Uint16Array.from(g.indices, i => remap[i]));
    const name = tag === 'body' ? 'patient' : 'examiner';
    const mesh = json.meshes.push({ name, primitives: [{attributes, indices, material: 0}] }) - 1;
    json.scenes[0].nodes.push(json.nodes.push({ name, mesh }) - 1);
  }
  if (!json.nodes.length) throw Error('Nenhuma malha detalhada para exportar');
  json.buffers = [{ byteLength: size }];
  const header = utf8.encode(JSON.stringify(json)), bytes = align(header.length);
  const file = new Uint8Array(28 + bytes + size), view = new DataView(file.buffer);
  [0x46546c67, 2, file.length, bytes, 0x4e4f534a].forEach((x,i) => view.setUint32(4*i,x,true));
  file.fill(32, 20, 20 + bytes);
  file.set(header, 20);
  view.setUint32(20 + bytes, size, true);
  view.setUint32(24 + bytes, 0x004e4942, true);
  let offset = 28 + bytes;
  for (const block of blocks) {
    file.set(block, offset);
    offset += align(block.length);
  }
  return file;
}
