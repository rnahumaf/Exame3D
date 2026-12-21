// One Catmull–Clark step on a closed, consistently wound quad cage.
// Keep connectivity fixed across poses, including the finger webs and axillae.
export function subdivideCage(count, cage) {
  if (!cage.length || cage.length % 4 || count > 65535) throw Error('Base de controle inválida.');
  const faces = cage.length / 4, offsets = new Map(), edges = [];
  const degree = new Uint16Array(count), half = new Uint32Array(cage.length);
  for (let i = 0; i < cage.length; i++) {
    const a = cage[i], b = cage[(i&~3) + ((i+1)&3)], face = count + (i>>2);
    if (a === b || Math.max(a,b) >= count) throw Error('Aresta inválida na malha.');
    const k = Math.min(a,b)*count + Math.max(a,b);
    let e = offsets.get(k);
    if (e === undefined) {
      e = edges.length / 4;
      offsets.set(k,e);
      edges.push(a,b,face,-1);
    } else {
      if (edges[4*e] !== b || edges[4*e+3] !== -1) throw Error('Faces sobrepostas ou invertidas.');
      edges[4*e+3] = face;
    }
    degree[a]++;
    half[i] = count + faces + e;
  }
  if (edges.includes(-1) || degree.some(d => d < 3)) throw Error('Superfície de controle aberta.');
  const size = count + faces + edges.length/4;
  const Index = size > 65535 ? Uint32Array : Uint16Array;
  const quads = new Index(cage.length*4), indices = new Index(cage.length*6);
  for (let i = 0; i < cage.length; i++) {
    const a = cage[i], b = half[i], c = count + (i>>2), d = half[(i&~3) + ((i+3)&3)];
    quads.set([a,b,c,d],4*i);
    indices.set([a,b,c,a,c,d],6*i);
  }
  function refine(input, stride = 1) {
    if (input.length !== stride*count) throw Error('Atributo fora da malha de controle.');
    const out = new Float32Array(size*stride);
    for (let i = 0; i < cage.length; i++) {
      const point = stride*cage[i], face = stride*(count+(i>>2));
      for (let j = 0; j < stride; j++) out[face+j] += input[point+j]*.25;
    }
    for (let i = 0; i < edges.length; i += 4) {
      const a = stride*edges[i], b = stride*edges[i+1], f = stride*edges[i+2], g = stride*edges[i+3];
      const target = stride*(count + faces + (i>>2));
      for (let j = 0; j < stride; j++) {
        out[target+j] = (input[a+j] + input[b+j] + out[f+j] + out[g+j])*.25;
        out[a+j] += input[b+j] + out[f+j];
        out[b+j] += input[a+j] + out[g+j];
      }
    }
    // Face-point average + twice the edge midpoint average + (n-3)P, divided by n.
    for (let i = 0; i < count; i++) {
      const n = degree[i];
      for (let j = stride*i; j < stride*(i+1); j++) out[j] = out[j]/(n*n) + input[j]*(n-2)/n;
    }
    return out;
  }
  return {quads,indices,size,refine};
}
