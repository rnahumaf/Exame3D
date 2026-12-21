// Replace the closed palm outline in the overlay only. Each ray starts at
// the actual wrist and ends at the posed distal tip. No extra joint is added.
const ns='http://www.w3.org/2000/svg';
export function drawPalm(layer,project,wrist,rays) {
  const base=project(wrist);
  if(!base)return;
  const line=document.createElementNS(ns,'path');
  let path='';
  const dots=[];
  for(const ray of rays) {
    const chain=[base,...ray.map(project)];
    if(chain.some(p=>!p))continue;
    path+='M'+chain.map(p=>p.join(',')).join('L');
    const [x,y]=chain.at(-1);
    const tip=document.createElementNS(ns,'circle');
    tip.setAttribute('cx',x);tip.setAttribute('cy',y);tip.setAttribute('r',2.6);
    tip.setAttribute('class','tip');
    dots.push(tip);
  }
  line.setAttribute('d',path);
  line.setAttribute('fill','none');
  line.setAttribute('stroke-linejoin','round');
  line.setAttribute('class','palm-edge');
  const front=line.cloneNode();
  front.setAttribute('class','palm-line');
  layer.append(line,front,...dots);
}

export function onHand(joint,side) {
  return (!side || joint.id.startsWith(side+'.')) && (joint.fine || /\.(hand|wrist)$/.test(joint.id));
}
