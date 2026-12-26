import { m4 } from '../manobras-vestibulares/math.js';
import { contactSolver } from './grasp.js';
import { wardrobe } from './appearance.js';
import { loadSkin, bodySurface } from './surface.js';
import { bindBody } from './bind-hm08.js';
import { accessories } from './hm08-accessories.js';
import { sewnClothing } from './sewn-clothing.js';
import { shortHair } from './hair-groom.js';
import { strandHair } from './strand-hair.js';
import { examHands } from './exam-hands.js';

// A web view spans a few dozen pixels across the head. Keep a deterministic
// subset of the studio strands, with their complete chains and scalp shadow.
// Two edges per node must fit into a WebGL 1 unsigned-short index buffer.
function webCut(body) {
  const groom=shortHair(body,8);
  const count=groom.shades.length, step=Math.ceil(count*18/65535);
  const take=(values,width)=>values.filter((_,i)=>Math.floor(i/width)%step===0);
  for(let i=0;i<groom.coverage.length;i++) {
    const shade=groom.coverage[i];
    for(let c=0;c<3;c++) body.tints[4*i+c]=Math.round(255*(1-shade*[.81,.881,.918][c]));
  }
  return {roots:take(groom.roots,3),weights:take(groom.weights,3),
    guide:take(groom.guide,27),shades:take(groom.shades,1)};
}

// Use the complete parent cage during slow playback. This changes only
// the element buffer. Contacts, rigging and material coordinates stay on
// the subdivided surface, which is drawn again in full on pause.
function cageIndices(quads) {
  const indices=new Uint16Array(quads.length/16*6);
  for(let i=0,j=0;i<quads.length;i+=16,j+=6) {
    const a=quads[i],b=quads[i+4],c=quads[i+8],d=quads[i+12];
    indices.set([a,b,c,a,c,d],j);
  }
  return indices;
}

function part(geometry,role,material,shade) {
  const color=shade?'#'+shade.map(c=>c.toString(16).padStart(2,'0')).join(''):'#ffffff';
  return {geometry,material,color,matrix:m4.identity(),alpha:1,tag:role,skin:[1,1,1]};
}

function attributes(geometry,rest,indices,kind) {
  const detail=new Float32Array(geometry.positions.length/3*4);
  for(let i=0;i<detail.length/4;i++) {
    const j=3*(indices?indices[i].skin:i);
    for(let c=0;c<3;c++) detail[i*4+c]=rest[j+c];
    detail[i*4+3]=kind;
  }
  return {...geometry,detail,version:0};
}

function hairMesh(body,groom,role) {
  const sim=strandHair(body,{groom});
  const segments=8,nodes=segments+1,length=groom.shades.length*nodes;
  const positions=new Float32Array(6*length),normals=positions.slice();
  const indices=new Uint16Array(6*segments*groom.shades.length),detail=new Float32Array(8*length);
  for(let i=0;i<groom.shades.length;i++) for(let j=0;j<nodes;j++) {
    const a=i*nodes+j;
    for(let k=0;k<2;k++) detail.set([k?1:-1,j/segments,groom.shades[i],3],8*a+4*k);
    const v=2*a;
    if(j<segments)indices.set([v,v+1,v+2,v+2,v+1,v+3],6*(i*segments+j));
  }
  const motionIndices=[];
  for(let i=0;i<groom.shades.length;i+=3) for(let j=0;j<segments;j+=2) {
    const v=2*(i*nodes+j);
    motionIndices.push(v,v+1,v+4,v+4,v+1,v+5);
  }
  const mesh=part({positions,normals,indices,motionIndices:Uint16Array.from(motionIndices),detail,version:0},role,3,[65,45,32]);
  return (skin,head,dt)=>{
    const {positions:p,center}=sim.pose(skin,head,dt>0,dt);
    mesh.center=center;
    for(let i=0;i<length;i++) {
      const k=i%nodes,prev=3*(k?i-1:i),next=3*(k<segments?i+1:i);
      for(let c=0;c<3;c++) {
        positions[6*i+c]=positions[6*i+c+3]=p[3*i+c];
        normals[6*i+c]=normals[6*i+c+3]=p[next+c]-p[prev+c];
      }
    }
    mesh.geometry.version++;
    return mesh;
  };
}

function outfit(body,role,palette,shorts,emphasis) {
  const suit=sewnClothing(body,{shorts});
  function panel(piece,color) {
    const {samples}=piece.pattern;
    const data=attributes(piece.geometry,body.positions,samples,2);
    const mesh=part(data,role,4,emphasis?null:color);
    if(emphasis) data.colors=new Uint8Array(3*samples.length);
    return version=>{
      if(data.colors && data.colorVersion!==version) {
        const accent=[246,117,68];
        for(let i=0;i<samples.length;i++) {
          const w=emphasis[samples[i].skin];
          for(let c=0;c<3;c++) data.colors[i*3+c]=Math.round(color[c]+w*(accent[c]-color[c]));
        }
        data.colorVersion=version;
      }
      data.version++;
      return mesh;
    };
  }
  const shirt=panel(suit.shirt,palette.shirt),trousers=panel(suit.trousers,palette.shorts);
  return (geometry,skeleton,dt,other,table)=>{
    suit.pose(geometry,dt>0,skeleton,dt,other,table);
    return [shirt(geometry.colorVersion),trousers(geometry.colorVersion)];
  };
}

function actor(body,source,groom,role,options,hands) {
  const emphasis=role==='patient'?new Float32Array(body.positions.length/3):null;
  const skin=bodySurface(body,role,{...options,emphasis,handPose:hands?.handPose});
  const palette=wardrobe(role,options.colors?.[role]);
  const items=accessories(source),hair=hairMesh(body,groom,role);
  let eyes,shoes,previous,clothes,shorts;
  let pending;
  function pose(...args) {
    const geo=items.pose(...args.slice(0,5));
    const bare=role==='patient' && (args[2].id==='lasegue' || ['Pé','Tornozelo','Joelho','Quadril'].includes(args[2].joint));
    if(role==='patient' && args[5]) {
      const table=args[5];
      args[5]={...table,padding:.008,heelLift:bare?null:items.support(table)};
    }
    const mesh=skin(...args);
    mesh.material=1;
    mesh.geometry.motionIndices=body.motionIndices;
    pending={mesh,args,geo,bare};
    return mesh;
  }
  function dress(scene,elapsed) {
    if (!pending) return;
    const {mesh,args,geo,bare}=pending;
    pending=null;
    if (!scene.meshes.includes(mesh)) return;
    const [skeleton,,m,side,cranial]=args;
    const key=m.id+':'+side+':'+bare;
    const dt=previous===key?elapsed:0;
    previous=key;
    eyes ??= part(attributes({...geo,indices:items.faces.eyes},items.bind,null,4),role,2,[207,194,185]);
    shoes ??= part({...geo,indices:items.faces.shoes,version:0},role,0,palette.shoe_upper);
    eyes.geometry.version++;shoes.geometry.version++;
    const wear=bare?(shorts??=outfit(body,role,palette,true,emphasis)):(clothes??=outfit(body,role,palette,false,emphasis));
    const other=scene.meshes.find(m=>m!==mesh && m.material===1)?.geometry.positions;
    scene.meshes.push(...wear(mesh.geometry,skeleton,dt,other,role==='patient'?args[5]:null),eyes,hair(mesh.geometry,cranial.head,dt));
    if (!bare) scene.meshes.push(shoes);
    if(hands)return ()=>{scene.meshes[scene.meshes.indexOf(mesh)]=hands.present(mesh,args);};
  }
  // A sweep needs the current skin before clothing. Do not consume pending
  // here: the same actor still has to be dressed after the edit is accepted.
  const inspectSkin=()=>hands?hands.present(pending.mesh,pending.args):pending.mesh;
  return {pose,dress,inspectSkin};
}

async function read(url) {
  const response=await fetch(url);
  if(!response.ok)throw Error('Não foi possível carregar a malha do Exame3D.');
  return response.arrayBuffer();
}

async function loadModel(options) {
  const [base,rig]=await Promise.all([
    options.base??read(new URL('./hm08.glb',import.meta.url)),
    options.rig??read(new URL('./manequim.glb',import.meta.url)),
  ]);
  const {examiner:source}=loadSkin(rig);
  const body=bindBody(base,source),groom=webCut(body);
  body.motionIndices=cageIndices(body.quads);
  return {body,source,groom};
}

// Offline pose inspection uses the same patient skin and hand solver as
// bodySurface. Dressing and compressing the skin do not move any joints.
export async function loadExamContacts(options={}) {
  const {body,source,groom}=await loadModel(options);
  return {patient:actor(body,source,groom,'patient',options).pose,solve:contactSolver(body)};
}

// Use the complete studio bind in the player. Finish contacts on exposed
// skin before the two independently simulated outfits follow the pose.
export async function loadExamSurfaces(options={}) {
  // Legacy offline pose transformers can address the original HM08 vertices.
  // The studio requests the same MHR skin and joint centres as the player.
  const [{body,source,groom},hand]=await Promise.all([
    loadModel(options),
    options.hand??(options.poseTransform && !options.inspectHands?null:read(new URL('./mhr-hand.glb',import.meta.url))),
  ]);
  const hands=hand?examHands(body,hand):null;
  const patient=actor(body,source,groom,'patient',options,hands?.('patient'));
  let examiner,elapsed=0;
  return {
    advance(dt) { elapsed=dt; },
    inspectSkin(role) { return (role==='patient'?patient:examiner).inspectSkin(); },
    patient:patient.pose,
    examiner(...args) {
      examiner??=actor(body,source,groom,'examiner',options,hands?.('examiner'));
      return examiner.pose(...args);
    },
    dress(scene) {
      const showPatient=patient.dress(scene,elapsed);
      const showExaminer=examiner?.dress(scene,elapsed);
      showPatient?.();
      showExaminer?.();
    },
  };
}
