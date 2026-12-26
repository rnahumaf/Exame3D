import { updateNormals } from './skinning.js';

const accessory=material=>material===0 || material===2;
const centerWords=6;

// Scene buffers are reused. Flatten the parts before solving the next
// frame. The two edges of a hair ribbon have the same centreline.
export function packetParts(scene) {
  const parts=[];
  for(const {material,tag,geometry,center} of scene.meshes) {
    if(material==null)continue;
    const {positions,normals}=geometry;
    const part={material,tag,positions};
    if(accessory(material))part.normals=normals;
    if(material===3) {
      const line=part.positions=new Float32Array(positions.length/2);
      for(let i=0,j=0;i<positions.length;i+=6,j+=3) {
        line[j]=positions[i];line[j+1]=positions[i+1];line[j+2]=positions[i+2];
      }
      part.center=Float64Array.from(center);
    }
    parts.push(part);
  }
  return parts;
}

export function packetLayout(parts) {
  return parts.map(({material,tag,positions,center})=>({
    material,tag,length:positions.length,center:!!center,
  }));
}

// Bind the temporal deltas to one precise topology, including the draw
// order. Matching vector lengths alone cannot identify a triangle mesh.
export function packetOrigin(parts,indices,zero) {
  const header=new TextEncoder().encode(JSON.stringify([packetLayout(parts),
    indices.map(array=>[array.BYTES_PER_ELEMENT,array.length])]));
  const bytes=new Uint8Array(header.length+zero.byteLength+indices.reduce((n,a)=>n+a.byteLength,0));
  bytes.set(header);
  let offset=header.length;
  for(const array of [...indices,zero]){
    bytes.set(new Uint8Array(array.buffer,array.byteOffset,array.byteLength),offset);
    offset+=array.byteLength;
  }
  return bytes;
}

// Lengths and offsets are in 32-bit words. The three doubles are opaque
// bits, even if their halves look like NaNs. They can start at an odd
// word offset, so always view the aligned Float64 buffer as 32-bit words.
const words=center=>new Uint32Array(center.buffer,center.byteOffset,centerWords);

// The initial hair centre enters WebGL through a Float32 uniform. Different
// math libraries may disagree on the last bit of its Float64 computation.
// Use the uniform value ONLY as the codec predictor. The live zero pose and
// every subsequent decoded centre keep their original precision.
export function packetReference(parts){
  return flattenPose(parts.map(part=>part.center?
    {...part,center:Float64Array.from(part.center,Math.fround)}:part));
}

export function flattenPose(parts) {
  let size=0;
  for(const {positions,normals,center} of parts) {
    size+=positions.length+(normals?.length??0)+(center?centerWords:0);
  }
  const data=new Float32Array(size),bits=new Uint32Array(data.buffer);
  let start=0;
  for(const {positions,normals,center} of parts) {
    data.set(positions,start);
    start+=positions.length;
    if(normals) {
      data.set(normals,start);
      start+=normals.length;
    }
    if(center) {
      bits.set(words(center),start);
      start+=centerWords;
    }
  }
  return data;
}

export function unpackPose(layout,data) {
  let start=0;
  const parts=layout.map(({material,length,center})=>{
    if(!Number.isSafeInteger(length) || length<0 || length%3)throw Error('Dimensão de pose inválida.');
    const part={positions:data.subarray(start,start+length)};
    start+=length;
    if(accessory(material)) {
      part.normals=data.subarray(start,start+length);
      start+=length;
    }
    if(center) {
      part.center=new Float64Array(3);
      words(part.center).set(new Uint32Array(data.buffer,data.byteOffset+4*start,centerWords));
      start+=centerWords;
    }
    return part;
  });
  if(start!==data.length)throw Error('Tamanho da pose incompatível com a malha.');
  return parts;
}

export function restoreNormals({positions,normals},material,indices) {
  // Eyes and shoes share a source geometry but draw different subsets
  // of its faces. Their normals cannot be recovered from either subset.
  if(accessory(material))return normals;
  const out=new Float32Array(positions.length);
  if(material===3) {
    // Eight segments per strand, matching hairMesh in exam-surfaces.
    // These are unnormalised tangents, one per node before ribbon expansion.
    for(let i=0;i<positions.length;i+=3) {
      const k=(i/3)%9,prev=k?i-3:i,next=k<8?i+3:i;
      for(let j=0;j<3;j++)out[i+j]=positions[next+j]-positions[prev+j];
    }
  } else updateNormals({positions,indices,normals:out});
  return out;
}
