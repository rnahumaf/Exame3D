import { frameAt } from './runtime.js';
import { loadExamSurfaces } from './exam-surfaces.js';

// The two edges of each hair ribbon share their position and tangent.
// Width is applied by the shader. Transfer each vector exactly once.
function ribbonVectors(source, transfers) {
  const data=new Float32Array(source.length/2);
  for(let i=0,j=0;i<source.length;i+=6,j+=3) {
    data[j]=source[i];data[j+1]=source[i+1];data[j+2]=source[i+2];
  }
  transfers.push(data.buffer);
  return data;
}

// Solve in order. The solver carries cloth and strand velocities forward.
// Only the two moving arrays need to cross threads on every sample.
export function poseSolver(options, prepare, render=frameAt) {
  const known=new Map();
  let surfaces;
  return async ({data:state})=>{
    try {
      surfaces??=await loadExamSurfaces(options);
      const channels=prepare?.(state);
      const scene=render(state,surfaces);
      const parts=[],transfers=[];
      for(const mesh of scene.meshes) {
        if(mesh.material==null) continue;
        const {geometry:g}=mesh;
        const {positions,normals,colors,colorVersion,indices,detail}=g;
        let entry=known.get(g),base;
        if(!entry) {
          entry={id:known.size};
          known.set(g,entry);
          base={...mesh,geometry:{indices,detail,motionIndices:g.motionIndices}};
        }
        const ribbon=mesh.material===3;
        parts.push({id:entry.id,base,ribbon,center:mesh.center,
          positions:ribbon?ribbonVectors(positions,transfers):positions,
          normals:ribbon?ribbonVectors(normals,transfers):normals,
          colors:entry.version!==colorVersion?colors:undefined});
        entry.version=colorVersion;
      }
      self.postMessage({parts,channels},transfers);
    } catch(error) {
      self.postMessage({error:error.message});
    }
  };
}
