// During a drag the pointer drives the display. Once released, use the
// result accepted by the worker, which may have stopped at a contact.
const rounded=n=>Math.round(n*10)/10;
const format=(n,unit)=>String(rounded(n)).replace('.',',')+unit;

// Use the projected circle as it was at pointer-down. Stay on the same
// branch when the ring is nearly edge-on, and unwrap whole revolutions.
export function ringDrag(curve,x,y) {
  let nearest=0,distance=Infinity,offset=0;
  for(const [i,p] of curve.entries()) {
    const d=Math.hypot(x-p[0],y-p[1]);
    if(d<distance){distance=d;nearest=i;}
  }
  return (x,y)=>{
    const n=curve.length;
    let best=Infinity,delta=0;
    for(let k=-n/4;k<=n/4;k++) {
      const p=curve[(nearest+k+n)%n];
      const d=(p[0]-x)**2+(p[1]-y)**2+.002*k*k;
      if(d<best){best=d;delta=k;}
    }
    nearest=(nearest+delta+n)%n;
    offset+=delta*360/n;
    return offset;
  };
}

export function axisInput(field,title,change,activate) {
  const {axis,unit}=field;
  const box=document.createElement('span'),badge=document.createElement('b');
  const input=document.createElement('input');
  box.className='axis-input axis-'+axis;
  badge.textContent=axis;
  badge.setAttribute('aria-hidden','true');
  input.type='text';
  input.inputMode='decimal';
  input.autocomplete='off';
  input.className='angle';
  input.setAttribute('role','spinbutton');
  input.setAttribute('aria-label',title+' · '+axis+' · '+field.label);
  box.title='Arraste para os lados. Shift para ajuste fino. Clique para digitar.';
  box.append(badge,input);

  let value,drag,initial;
  function show(n) {
    input.value=format(n,unit);
    input.setAttribute('aria-valuenow',rounded(n));
    input.setAttribute('aria-valuetext',input.value);
  }
  function sync(n,contact=false) {
    value=n;
    if(drag) {
      drag.answered=true;
      if(contact) {drag.raw=n;show(n);}
      return;
    }
    if(document.activeElement!==input)show(n);
    else if(input.value===initial && initial!==format(n,'')) {
      initial=input.value=format(n,'');
      input.select();
    }
  }
  function send(n) {
    const request=rounded(n);
    if(!Number.isFinite(request))return;
    show(request);
    change(request);
  }
  box.addEventListener('pointerdown',e=>{
    if(!e.isPrimary || e.button!==0 || !Number.isFinite(value))return;
    if(e.target===input && document.activeElement===input)return;
    e.preventDefault();
    document.activeElement?.blur();
    activate?.();
    box.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,start:e.clientX,previous:e.clientX,raw:value};
  });
  function move(e) {
    if(e.pointerId!==drag?.id)return;
    const threshold=e.pointerType==='touch'?3:1;
    if(!drag.moved && Math.abs(e.clientX-drag.start)<threshold)return;
    drag.moved=true;
    box.classList.add('dragging');
    const delta=e.clientX-drag.previous;
    drag.previous=e.clientX;
    if(!delta)return;
    drag.raw+=delta*(e.shiftKey ? .1 : 1);
    drag.answered=false;
    send(drag.raw);
  }
  box.addEventListener('pointermove',move);
  box.addEventListener('pointerup',e=>{
    if(e.pointerId!==drag?.id)return;
    move(e);
    const clicked=!drag.moved;
    if(drag.answered)show(value);
    drag=null;
    box.classList.remove('dragging');
    if(clicked)input.focus({preventScroll:true});
  });
  box.addEventListener('lostpointercapture',e=>{
    if(e.pointerId!==drag?.id)return;
    drag=null;
    box.classList.remove('dragging');
    show(value);
  });
  input.addEventListener('focus',()=>{
    activate?.();
    initial=input.value.replace(unit,'');
    input.value=initial;
    input.select();
  });
  input.addEventListener('blur',()=>{
    const raw=input.value.trim().replace(unit,'').trim();
    const n=Number(raw.replace(',','.'));
    if(raw!==initial && Number.isFinite(n) && /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(raw))send(n);
    else show(value);
  });
  input.addEventListener('keydown',e=>{
    if(e.key==='Escape'){input.value=initial;input.blur();}
    else if(e.key==='Enter')input.blur();
    else if(['ArrowUp','ArrowDown'].includes(e.key)){
      const n=Number(input.value.replace(',','.'));
      const next=(Number.isFinite(n)?n:value)+(e.key==='ArrowUp'?1:-1)*(e.shiftKey ? .1 : 1);
      send(next);
      input.value=initial=input.value.replace(unit,'');
      input.select();
    } else return;
    e.preventDefault();
  });
  return {box,input,sync};
}
