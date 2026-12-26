import { RAD, clamp, smooth, m4, v3, chain, place, segmentMatrix } from '../manobras-vestibulares/math.js';
import { ANATOMY, ANATOMICAL_MODEL, FINGER, LEG_SHAFTS, PATIENT_REST, examTable, fingerChain } from './anatomy.js';
import { applyPose, validateSkeleton, PoseValidationError } from './pose.js';
import { schematicContact } from './grasp.js';
import { CRANIUM, HEAD_BIND, headFrames, headrest } from './head.js';
import { thumbFrames, footRays, handGrip, fingerFrames } from './extremities.js';

export { thumbFrames, footRays, handGrip, fingerFrames };
// Same column-major hierarchy and primitives as the Dix–Hallpike mannequin.
// +X = patient's left, +Y = cranial, +Z = anterior before positioning on the couch.
const C={skin:'#ebb293',light:'#f0c0a1',shirt:'#4d7ca4',pants:'#44576d',joint:'#adbcbb',active:'#ce674a',force:'#b96324',support:'#387ca8',dark:'#36434c'};
export { ANATOMY };
export function torsoShapes({root,pelvisFrame=root,waistFrame=root}){
 const frames={root,pelvisFrame,waistFrame};
 return ANATOMICAL_MODEL.collisionGeometry.torsoEllipsoids.map(({frame,offset,radii})=>place(frames[frame],offset,radii));
}
const isArmProtocol=m=>['Ombro','Cotovelo','Punho'].includes(m.joint)||m.id==='thessaly'||m.id==='agachamento';
const restingArmPose=(posture,s,side)=>posture==='lateral'?(s===side?PATIENT_REST.arm.lateralTop:PATIENT_REST.arm.lateralBottom):(PATIENT_REST.arm[posture]||PATIENT_REST.arm.standing);
const pivotAboutHip=(frame,angleRad)=>chain(frame,m4.translation(0,ANATOMY.hipHeight,0),m4.rx(angleRad),m4.translation(0,-ANATOMY.hipHeight,0));
function tableContactShadows({root,pelvisFrame=root,limbs},table,posture){
 const top=table.center[1]+table.size[1]/2;
 const bounds=[table.center[0]-table.size[0]/2,table.center[2]-table.size[2]/2,table.center[0]+table.size[0]/2,table.center[2]+table.size[2]/2];
 const ramp=(lo,hi,value)=>smooth(clamp((value-lo)/(hi-lo),0,1));
 const shadows=[],lat=posture==='lateral';
 const add=(frame,local,rx,rz,depth,strength)=>{
  const [x,y,z]=m4.point(frame,local),gap=y-top-depth;
  if(gap>=.22)return;
  const alpha=strength*(1-ramp(0,.22,Math.max(0,gap)));
  if(alpha<=.005)return;
  shadows.push({geometry:'shadow',matrix:chain(m4.translation(x,top+.0015,z),m4.scale(rx,1,rz)),color:'#364243',alpha,tag:'room',shadowBounds:bounds});
 };
 add(pelvisFrame,[0,0,0],lat?.22:.28,.30,.14,.30);
 add(root,[0,.35,0],lat?.22:.32,.38,.14,.25);
 for(const limb of Object.values(limbs)){
  add(limb.hip,[0,-.21,0],.16,.28,.08,.22);
  add(limb.knee,[0,-.14,0],.12,.25,.065,.18);
  add(limb.ankle,[0,0,-.02],.09,.13,.035,.28);
  add(limb.elbow,[0,0,0],.11,.14,.055,.20);
  add(limb.wrist,[0,-.08,0],.10,.13,.045,.22);
 }
 return shadows;
}
export function kinematics(p,m,side=-1,oppositePose=null){
 p=applyPose(p,{source:`${m.id}: paciente`});
 const lying=m.posture!=='standing',roll=m.posture==='prone'?180:m.posture==='lateral'?-side*90:0;
 const turn=lying?0:side*p.bodyTurn*RAD;
 const pivot=chain(m4.translation(side*ANATOMY.hipWidth/2,ANATOMY.hipHeight,0),m4.rx(-p.hF*RAD),m4.rz(side*p.hA*RAD),m4.ry(side*p.hR*RAD),m4.translation(...ANATOMICAL_MODEL.segments.thigh.localOffset),m4.rx(p.knee*RAD),m4.translation(...ANATOMICAL_MODEL.segments.shin.localOffset));
 const anchor=m4.point(pivot,[0,0,0]),turned=m4.point(m4.ry(turn),anchor);
 const couchY=PATIENT_REST.couchOriginY[m.posture]??.85;
 const origin=m.grounded?[side*ANATOMY.hipWidth/2-turned[0],.083-turned[1],-turned[2]]:[anchor[0]-turned[0],couchY-p.pelvisDrop,anchor[2]-turned[2]];
 const baseRoot=chain(m4.translation(...origin),m4.ry(turn),m4.rx(lying?-Math.PI/2:0),m4.ry(roll*RAD));
 const trunkLean=m.id==='agachamento'?clamp(p.knee/70,0,1)*PATIENT_REST.squatMaxLean:0;
 let root=baseRoot,pelvisFrame=baseRoot,waistFrame=baseRoot;
 if(trunkLean){
  pelvisFrame=pivotAboutHip(baseRoot,trunkLean*.35*RAD);
  waistFrame=pivotAboutHip(baseRoot,trunkLean*.70*RAD);
  root=pivotAboutHip(baseRoot,trunkLean*RAD);
 }else if(m.posture==='supine'){
  pelvisFrame=pivotAboutHip(baseRoot,-2*RAD);
  waistFrame=pivotAboutHip(baseRoot,-1*RAD);
 }
 const armProtocol=isArmProtocol(m);
 const relaxedStandingLegs=!oppositePose&&m.posture==='standing'&&!m.grounded&&p.hF===0&&p.hA===0&&p.hR===0&&p.knee===0&&p.oHF===0&&p.oKnee===0;
 const limbs={},primary=p,opposite=oppositePose&&applyPose(oppositePose);
 for(const s of [-1,1]){
  const active=s===side,armActive=armProtocol&&(active||m.bilateral||m.bothArms),legActive=active||m.bothLegs||!!opposite;
  const p=active||!opposite?primary:opposite;
  const rest=restingArmPose(m.posture,s,side);
  const a=armActive?p:m.id==='faber'?{...rest,shA:17}:rest;
  const plane=chain(root,m4.translation(s*ANATOMY.shoulderWidth/2,ANATOMY.shoulderHeight,0),m4.ry(-s*a.shP*RAD));
  const shR=a.shR+(armActive?m.shoulderRotationOrigin??0:0);
  const shoulder=chain(plane,m4.rx(-a.shF*RAD),m4.rz(s*a.shA*RAD),m4.ry(s*shR*RAD));
  const elbow=chain(shoulder,m4.translation(0,-ANATOMY.upperArm,0),m4.rx(-a.elbow*RAD),m4.ry(s*a.pron*RAD));
  const wrist=chain(elbow,m4.translation(0,-ANATOMY.forearm,0),m4.rx(-a.wFlex*RAD),m4.rz(-s*a.wDev*RAD));
  const openThumb=m.id==='phalen'||m.id==='phalen-invertido'||m.id==='finkelstein'?0:PATIENT_REST.activeOpenThumb;
  const thumb=thumbFrames(wrist,s,armActive?(p.thumb>0?p.thumb:openThumb):(a.thumb??0),armActive?p.grip:0);
  let hF=legActive?p.hF:p.oHF,hA=legActive?p.hA:0,hR=legActive?p.hR:0,kneeAng=legActive?p.knee:p.oKnee,tibR=legActive?p.tibR:0,aF=legActive?p.aF:0;
  if(relaxedStandingLegs){
   hA=PATIENT_REST.leg.standing.hA;hR=PATIENT_REST.leg.standing.hR;
  }else if(!legActive&&p.oHF===0&&p.oKnee===0){
   if(m.posture==='supine'){
    const rest=m.id==='faber'?PATIENT_REST.leg.supineFaber:PATIENT_REST.leg.supine;
    hF=rest.hF;kneeAng=m.id==='lasegue'?0:rest.knee;hA=rest.hA;hR=rest.hR;aF=rest.aF;
   }else if(m.posture==='prone'){
    const rest=m.id==='thompson'?PATIENT_REST.leg.proneHanging:PATIENT_REST.leg.prone;
    hA=rest.hA;aF=rest.aF;
   }
  }
  const hip=chain(baseRoot,m4.translation(s*ANATOMY.hipWidth/2,ANATOMY.hipHeight,0),m4.rx(-hF*RAD),m4.rz(s*hA*RAD),m4.ry(s*hR*RAD));
  const knee=chain(hip,m4.translation(0,-ANATOMY.thigh,0),m4.rx(kneeAng*RAD),m4.ry(s*tibR*RAD));
  const anklePose=chain(knee,m4.translation(0,-ANATOMY.shin,0),m4.rx(aF*RAD));
  const squatTurnout=m.id==='agachamento'?PATIENT_REST.leg.squatFootTurnout:0;
  const ankle=m.grounded&&legActive?chain(m4.translation(...m4.point(anklePose,[0,0,0])),m4.ry(s*squatTurnout*RAD)):anklePose;
  const angles={shP:a.shP,shF:a.shF,shA:a.shA,shR,elbow:a.elbow,wFlex:a.wFlex,hF,hA,hR,knee:kneeAng};
  const freeArm=(!lying&&(!armActive||m.id==='neer'||m.id==='agachamento'))||(m.posture==='lateral'&&active);
  limbs[s]={plane,shoulder,elbow,wrist,hip,knee,ankle,thumb,angles,freeArm,pron:a.pron,footRays:footRays(ankle,s,legActive?p.squeeze:0,legActive?p.hallux:0)};
 }
 const f=limbs[side],point=(matrix,at=[0,0,0])=>m4.point(matrix,at);
 const points=Object.fromEntries(['shoulder','elbow','wrist','hip','knee','ankle'].map(key=>[key,point(f[key])]));
 points.thigh=point(f.hip,[0,-.2,0]);points.shin=point(f.knee,[0,-.07,.055]);points.pelvis=point(root,[(m.id==='ober'?side:-side)*.13,.015,.06]);points.scapula=point(root,[side*.16,.46,-.14]);
 points.palm=point(f.wrist,[0,-.05,.018]);points.hand=point(f.wrist,[0,-.108,.02]);points.thumb=f.thumb.tip;points.forearm=point(f.elbow,[0,-.16,0]);points.forefoot=point(f.ankle,[0,-.025,.145]);
 points.hands=v3.scale(v3.add(point(limbs[-1].wrist,[0,-.108,.02]),point(limbs[1].wrist,[0,-.108,.02])),.5);
 points.calf=point(f.knee,[0,-.20,0]);points.calcaneus=point(f.ankle,[0,-.044,-.02]);points.hallux=f.footRays[0].toeWorld;
 points.malleolusMedial=point(f.ankle,[-side*.045,0,0]);points.malleolusLateral=point(f.ankle,[side*.045,0,0]);
 points.navicular=point(f.ankle,[-side*.04,-.027,.075]);points.fifthBase=point(f.ankle,[side*.045,-.03,.072]);
 points.interspace=point(f.ankle,[(f.footRays[2].head[0]+f.footRays[3].head[0])/2,-.054,(f.footRays[2].head[2]+f.footRays[3].head[2])/2]);
 points.median=point(f.elbow,[0,-.245,.024]);
 points.distalShin=point(f.knee,[0,-.29,.044]);
 const skeleton={root,pelvisFrame,waistFrame,trunkLean,limbs,points};
 validateSkeleton(skeleton,{role:`${m.id}: paciente`});
 return skeleton;
}
function addSchematicBody(k,p,m,side,add,ball,cranial){
 const {root,limbs}=k;
 const rod=(parent,a,b,r,color,tag='body')=>{add('cylinder',segmentMatrix(parent,a,b,r),color,tag);ball(parent,a,[r,r,r],color,tag);ball(parent,b,[r,r,r],color,tag);};
 torsoShapes(k).forEach((matrix,i)=>add('sphere',matrix,i===0?C.pants:C.shirt));
 rod(root,[-.171,.487,0],[.171,.487,0],.063,C.shirt);
 const head=cranial.head;
 rod(cranial.neck,[0,0,.011],v3.add(v3.sub(HEAD_BIND.head,HEAD_BIND.neck),[0,0,.011]),.047,C.skin);
 ball(head,CRANIUM.center,CRANIUM.radii,C.skin);ball(head,[0,-.008,.035],[.076,.071,.079],C.skin);ball(head,[0,.007,.112],[.02,.029,.028],C.light);
 for(const s of [-1,1]){ball(cranial[s===1?'eye.L':'eye.R'],[0,0,.017],[.008,.008,.007],C.dark);ball(head,[s*.085,.025,.010],[.016,.03,.017],C.light);}
 for(const s of [-1,1]){
  const f=limbs[s],active=s===side,armActive=active||m.bilateral||m.bothArms,legActive=active||m.bothLegs,accent=armActive?C.active:C.joint;
  ball(f.shoulder,[0,0,0],[.071,.078,.068],C.shirt);rod(f.shoulder,[0,-.02,0],[0,-.112,0],.058,C.shirt);rod(f.shoulder,[0,-.117,0],[0,-.268,0],.042,C.skin);
  ball(f.elbow,[0,0,0],[.039,.039,.039],m.joint==='Ombro'?accent:C.joint);rod(f.elbow,[0,-.023,0],[0,-.217,0],.034,C.skin);
  ball(f.wrist,[0,0,0],[.028,.025,.023],m.joint==='Punho'?accent:C.skin);
  ball(f.wrist,[0,-.057,0],[.043,.061,.02],C.light);
  // Four articulated fingers; thumb opposition and fist closure are independent.
  const grip=handGrip(f,p,m,armActive);
  for(let i=0;i<4;i++){
   const {meta,joints}=fingerChain(f,s,grip,i);
   rod(m4.identity(),meta.slice(12,15),joints[0].slice(12,15),.012,C.light);
   FINGER.rays[i].lengths.forEach((length,j)=>{
    rod(joints[j],[0,0,0],[0,-length,0],FINGER.radii[j],j===2?C.light:C.skin);
   });
  }
  const {saddle,base,knuckle,tip}=f.thumb;
  rod(m4.identity(),saddle,base,.013,C.skin);
  rod(m4.identity(),base,knuckle,.012,C.skin);
  rod(m4.identity(),knuckle,tip,.01,C.light);
  // Palm/dorsum distinction remains visible when rotating the camera.
  ball(f.wrist,[0,-.045,-.02],[.025,.021,.0025],'#c3a485');
  ball(f.hip,[0,0,0],[.083,.087,.084],C.pants);
  for(const shaft of LEG_SHAFTS.filter(shape=>shape.joint==='hip'))rod(f.hip,[0,-shaft.startM,0],[0,-shaft.endM,0],shaft.radiusM,C[shaft.material]);
  ball(f.knee,[0,0,0],Array(3).fill(ANATOMICAL_MODEL.collisionGeometry.kneeRadiusM),legActive&&m.joint==='Joelho'?C.active:C.joint);ball(f.knee,[0,-.007,.049],[.026,.034,.014],C.light);
  for(const shaft of LEG_SHAFTS.filter(shape=>shape.joint==='knee'))rod(f.knee,[0,-shaft.startM,0],[0,-shaft.endM,0],shaft.radiusM,C[shaft.material]);
  ball(f.ankle,[0,0,0],[.043,.038,.047],active&&m.joint==='Tornozelo'?C.active:C.skin);
  ball(f.ankle,[0,-.035,.038],[.046,.033,.063],C.skin);ball(f.ankle,[0,-.031,.085],[.037,.028,.043],C.skin);
  ball(f.ankle,[0,-.046,-.008],[.038,.035,.043],C.light);
  for(const [i,ray]of f.footRays.entries()){
   rod(f.ankle,ray.base,ray.head,.013,C.skin);
   rod(f.ankle,ray.head,ray.toe,i===0?.016:.011,C.light);
  }
 }
}

export function buildScene(p,m,side=-1,{guides=true,guideSupport=true,room=true,stepIndex,pulse=0,skeleton=null,bodyOnly=false,surface,seatArm}={}){
 p=applyPose(p,{source:`${m.id}: cena`});
 const sceneStepIndex=stepIndex??(bodyOnly&&skeleton?skeleton.stepIndex:0);
 if(skeleton&&(skeleton.kinematicRole!=='examiner'||skeleton.maneuverId!==m.id||skeleton.patientSide!==side))throw new PoseValidationError('Esqueleto externo sem contrato de examinador compatível');
 if(skeleton&&skeleton.stepIndex!==sceneStepIndex)throw new PoseValidationError('Esqueleto externo incompatível com a etapa solicitada');
 const k=skeleton?validateSkeleton(skeleton,{role:`${m.id}: esqueleto` }):kinematics(p,m,side),{root,limbs,points}=k,meshes=[],I=m4.identity();
 const add=(geometry,matrix,color,tag='body',alpha=1)=>meshes.push({geometry,matrix,color,tag,alpha});
 const ball=(parent,at,size,color,tag='body',alpha=1)=>add('sphere',place(parent,at,size),color,tag,alpha);
 const arrow=(contact,dir,{length=.18,clearance=.055,away=false}={})=>{
  const scale=length<.12?.7:1,d=v3.normalize(dir),travel=Math.min(.018,clearance*.3);
  const gap=clearance+travel*(1+(away?pulse:-pulse))/2;
  const tip=away?v3.add(contact,v3.scale(d,gap+length)):v3.sub(contact,v3.scale(d,gap));
  const start=v3.sub(tip,v3.scale(d,length)),base=v3.sub(tip,v3.scale(d,.052*scale));
  add('cylinder',segmentMatrix(I,start,base,.008*scale),C.force,'guide');
  add('cone',segmentMatrix(I,base,tip,.025*scale),C.force,'guide');
  meshes.at(-1).force={contact,direction:d,away};
 };
 const cranial=headFrames(k,m,side);
 if(surface)meshes.push(surface(k,p,m,side,cranial,m.posture==='standing'?null:examTable(m.id)));
 else addSchematicBody(seatArm?schematicContact(k,seatArm):k,p,m,side,add,ball,cranial);
 if(bodyOnly)return{meshes,...k};
 if(room&&m.posture!=='standing'){
  const thompson=m.id==='thompson',table=examTable(m.id),couchZ=table.center[2];
  meshes.push({geometry:'cube',softwareGeometry:'tiledCube',matrix:place(I,table.center,table.size),color:'#c8d8d4',tag:'room',alpha:.45});
  for(const x of [-.29,.29])for(const z of [-.85,.85])add('cube',place(I,[x,.30,thompson?couchZ+z*.82:z],[.045,.60,.05]),'#9baeb0','room',.4);
  const support=headrest(cranial.head,m.posture,table);
  if(support)meshes.push(support);
  meshes.push(...tableContactShadows(k,table,m.posture));
 }
 const stage=m.steps[Math.min(Math.max(0,sceneStepIndex),m.steps.length-1)],f=limbs[side];
 if(guides){
  if(['mulder','compressao-antepe'].includes(m.id))ball(I,points.interspace,[.009,.007,.01],C.active,'guide');
  if(guideSupport&&stage.support==='hands')for(const s of [-1,1])ball(I,m4.point(limbs[s].wrist,[0,-.108,.02]),[.026,.026,.026],C.support,'guide',.68);
  else if(guideSupport&&stage.support&&points[stage.support])ball(I,points[stage.support],stage.support==='thumb'?[.012,.014,.012]:[.054,.035,.045],C.support,'guide',.68);
  const dir=a=>m4.direction(root,a),point=(frame,p)=>m4.point(frame,p);
  const force=stage.force;
  if(force==='up'||force==='down')arrow(m.joint==='Quadril'?points.knee:force==='up'?v3.add(points.wrist,[0,.18,0]):m.id==='jobe'?point(f.elbow,[0,-.205,0]):points.wrist,[0,force==='up'?1:-1,0],{clearance:m.joint==='Quadril'?.085:.05});
  if(force==='in')arrow(point(f.elbow,[0,-.205,0]),m4.direction(f.shoulder,[-side,0,0]),{clearance:.05});
  if(force==='anterior'||force==='posterior'){
   const d=m4.direction(f.knee,[0,0,force==='anterior'?1:-1]);
   // Leave the arrow beside the hands, parallel to the tibial plateau.
   arrow(point(f.knee,[side*.12,-.07,0]),d,{clearance:.02,away:force==='anterior'});
   ball(I,points.shin,[.024,.018,.018],C.force,'guide');
  }
  if(force==='compress'||force==='distract')arrow(points.ankle,v3.scale(v3.sub(points.knee,points.ankle),force==='compress'?1:-1),{clearance:.065,away:force==='distract'});
  if(force==='varo'||force==='valgo'){
   const d=force==='varo'?-side:side;
   arrow(points.ankle,dir([d,0,0]),{clearance:.065});arrow(points.knee,dir([-d,0,0]),{clearance:.085});
  }
  if(force==='ulnar'){
   arrow(m.id==='eichhoff'?points.hand:points.thumb,m4.direction(f.wrist,[-side,0,0]),{length:.09,clearance:m.id==='eichhoff'?.05:.025});
  }
  if(force==='tap')arrow(v3.add(points.median,m4.direction(f.elbow,[0,0,.008])),m4.direction(f.elbow,[0,0,-1]),{length:.075,clearance:.03});
  if(force==='external')arrow(point(f.wrist,[0,.04,0]),m4.direction(f.shoulder,[side,0,0]),{length:.12,clearance:.06});
  if(force==='leg-lift')arrow(points.distalShin,m4.direction(f.hip,[0,0,1]),{length:.16,clearance:.055,away:true});
  if(force==='ankle-anterior')arrow(points.calcaneus,m4.direction(f.knee,[0,0,1]),{length:.13,clearance:.075});
  if(force==='wrist-flexion')arrow(point(f.wrist,[0,-.068,-.023]),m4.direction(f.wrist,[0,0,1]),{length:.12,clearance:.05});
  if(force==='hallux-up')arrow(points.hallux,m4.direction(f.ankle,[0,Math.cos(p.hallux*RAD),-Math.sin(p.hallux*RAD)]),{length:.09,clearance:.04});
  if(force==='calf-squeeze')for(const edge of [-1,1])arrow(point(f.knee,[edge*.06,-.19,0]),m4.direction(f.knee,[-edge,0,0]),{length:.10,clearance:.025});
  if(force==='squeeze'||force==='mulder'){
   for(const edge of [-1,1])arrow(point(f.ankle,[edge*(Math.abs(f.footRays[0].head[0])+.01),-.03,f.footRays[0].head[2]]),m4.direction(f.ankle,[-edge,0,0]),{length:.09,clearance:.02});
   if(force==='mulder')arrow(points.interspace,m4.direction(f.ankle,[0,1,0]),{length:.10,clearance:.045});
  }
  if(guideSupport&&m.id==='ottawa-tornozelo-pe'&&stepIndex>0&&stepIndex<5){const key=['','malleolusLateral','malleolusMedial','navicular','fifthBase'][stepIndex];ball(I,points[key],[.018,.018,.018],C.support,'guide',.85);}
 }
 return{meshes,...k};
}
export function cameraPreset(m,side=-1,view='auto'){
 const k=kinematics(m.steps[Math.min(1,m.steps.length-1)].pose,m,side);
 let target=[0,1.4,.2],radius=2.55,azimuth=['hawkins-kennedy','rotacao-externa'].includes(m.id)?side*70:-side*60,elevation=15;
 if(m.id==='neer'){target=[0,1.5,.2];radius=3.2;}
 if(m.id==='jobe'){target=[side*.24,1.4,.24];radius=2.7;}
 if(m.id==='hawkins-kennedy'){target=[0,1.34,.19];radius=1.55;azimuth=-side*53;elevation=24;}
 if(m.joint==='Punho'){target=m.bilateral?v3.scale(v3.add(m4.point(k.limbs[-1].wrist,[0,-.03,0]),m4.point(k.limbs[1].wrist,[0,-.03,0])),.5):k.points.palm;radius=1.15;azimuth=m.bilateral?side*25:-side*75;elevation=m.bilateral?25:35;}
 else if(m.joint==='Pé'){target=k.points.forefoot;radius=1.2;azimuth=-side*25;elevation=25;}
 else if(m.joint==='Tornozelo'){target=m.id==='thompson'?k.points.calf:k.points.ankle;radius=m.id==='ottawa-tornozelo-pe'?1.35:1.2;azimuth=m.posture==='prone'?side*35:-side*35;elevation=m.posture==='prone'?40:35;}
 else if(m.joint==='Cotovelo'){target=v3.scale(v3.add(k.points.elbow,k.points.hand),.5);radius=1.3;azimuth=-side*45;elevation=35;}
 else if(m.posture!=='standing'){target=[0,1.03,.12];radius=3.1;azimuth=(m.posture==='prone'?side:-side)*55;elevation=45;}
 if(m.joint==='Joelho'&&m.posture!=='standing'){target=[0,1.03,.12];radius=3.1;azimuth=(m.posture==='prone'?side:-side)*55;elevation=42;}
 if(m.id==='apley'){target=[0,1.09,.12];radius=3.4;}
 if(m.id==='estresse-valgo'||m.id==='estresse-varo'){target=[0,1.09,.12];radius=3.3;}
 if(m.id==='gaveta-anterior'||m.id==='gaveta-posterior'){target=[side*.06,1.12,.12];radius=3.25;azimuth=side*105;elevation=28;}
 if(m.id==='thessaly'||m.id==='agachamento'){target=[0,1.02,0];radius=3.2;azimuth=side*35;elevation=12;}
 if(m.id==='lasegue'){target=[0,1.03,.12];radius=3.1;azimuth=-side*55;elevation=45;}
 if(m.id==='thompson'){target=v3.scale(v3.add(k.points.calf,k.points.ankle),.5);target[1]-=.04;radius=1.5;}
 if(m.id==='windlass'){target=k.points.hallux;radius=.98;azimuth=-side*145;elevation=43;}
 if(m.decisionRule&&m.posture==='standing'){target=[0,.95,0];radius=3.5;elevation=15;}
 if(view==='auto'){
  if(m.id==='jobe'){target=[side*.36,1.36,.24];radius=2.14;azimuth=side*19;elevation=49;}
  if(m.id==='apley'){target=[side*.1,1.18,.45];radius=2.16;azimuth=side*55;elevation=44;}
  if(m.id==='compressao-antepe'){radius=1.04;azimuth=side*58;elevation=78;}
  if(m.id==='tinel'){target=v3.add(k.points.median,[-side*.005,.026,.01]);radius=.53;azimuth=side*100;elevation=38;}
 }
 if(view==='front'){azimuth=0;elevation=m.posture==='standing'?10:65;}
 if(view==='side'){azimuth=side*90;elevation=15;}
 if(view==='top'){azimuth=0;elevation=89;}
 if(view==='whole'){target=[0,m.posture==='standing'?.95:.83,0];radius=3.9;azimuth=side*35;elevation=m.posture==='standing'?15:45;}
 // Leave room above the hand for the full glide of the shoulder girdle.
 if(view==='whole'&&m.id==='neer'){target[1]=1.09;radius=4.16;}
 return{target,radius,azimuth:azimuth*RAD,elevation:elevation*RAD};
}
