import { frameAt } from './runtime.js';
import { loadExamSurfaces } from './exam-surfaces.js';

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
      const parts=[];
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
        parts.push({id:entry.id,base,positions,normals,center:mesh.center,
          colors:entry.version!==colorVersion?colors:undefined});
        entry.version=colorVersion;
      }
      self.postMessage({parts,channels});
    } catch(error) {
      self.postMessage({error:error.message});
    }
  };
}
