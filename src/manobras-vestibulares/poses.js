import { clamp, lerp, smooth } from './math.js';

export const LIMITS = Object.freeze({
  recline:[0,90], bodyRoll:[0,90], headYaw:[-80,80], neckExtension:[-25,40],
  hipFlex:[0,100], kneeFlex:[0,110], rootX:[-.35,.45], rootY:[.84,1.08], rootZ:[.15,.55]
});
export const POSE_KEYS = Object.keys(LIMITS);
export const DEFAULT_PROTOCOL='epleyRight';

const EPLEY_POSES = Object.freeze([
  {recline:0,bodyRoll:0,headYaw:45,neckExtension:0,hipFlex:90,kneeFlex:0,rootX:0,rootY:.865,rootZ:.36},
  {recline:90,bodyRoll:0,headYaw:45,neckExtension:20,hipFlex:0,kneeFlex:0,rootX:0,rootY:.865,rootZ:.36},
  {recline:90,bodyRoll:0,headYaw:-45,neckExtension:20,hipFlex:0,kneeFlex:0,rootX:0,rootY:.865,rootZ:.36},
  {recline:90,bodyRoll:90,headYaw:-45,neckExtension:20,hipFlex:18,kneeFlex:36,rootX:.10,rootY:.96,rootZ:.36},
  {recline:0,bodyRoll:90,headYaw:-45,neckExtension:-10,hipFlex:90,kneeFlex:90,rootX:.29,rootY:.865,rootZ:.36},
  {recline:0,bodyRoll:90,headYaw:0,neckExtension:0,hipFlex:90,kneeFlex:90,rootX:.29,rootY:.865,rootZ:.36}
].map(p=>Object.freeze(p)));

const DIX_POSES = Object.freeze([
  {recline:0,bodyRoll:0,headYaw:0,neckExtension:0,hipFlex:90,kneeFlex:0,rootX:0,rootY:.865,rootZ:.36},
  {recline:0,bodyRoll:0,headYaw:45,neckExtension:0,hipFlex:90,kneeFlex:0,rootX:0,rootY:.865,rootZ:.36},
  {recline:90,bodyRoll:0,headYaw:45,neckExtension:20,hipFlex:0,kneeFlex:0,rootX:0,rootY:.865,rootZ:.36},
  {recline:0,bodyRoll:0,headYaw:0,neckExtension:0,hipFlex:90,kneeFlex:0,rootX:0,rootY:.865,rootZ:.36},
  {recline:0,bodyRoll:0,headYaw:-45,neckExtension:0,hipFlex:90,kneeFlex:0,rootX:0,rootY:.865,rootZ:.36},
  {recline:90,bodyRoll:0,headYaw:-45,neckExtension:20,hipFlex:0,kneeFlex:0,rootX:0,rootY:.865,rootZ:.36},
  {recline:0,bodyRoll:0,headYaw:0,neckExtension:0,hipFlex:90,kneeFlex:0,rootX:0,rootY:.865,rootZ:.36}
].map(p=>Object.freeze(p)));

export const PROTOCOLS = Object.freeze({
  epleyRight:Object.freeze({
    id:'epleyRight',
    title:'Manobra de Epley',
    heroTitle:'Modelo interativo para a manobra de Epley',
    heroText:'Explore, etapa por etapa, a sequência para o canal posterior direito em um modelo 3D articulado.',
    badgeLetter:'D',
    badgeTitle:'Ouvido direito tratado',
    badgeText:'A sequência animada para o lado esquerdo ainda não está disponível.',
    context:'A sequência de Epley mostrada é para o canal posterior direito.',
    aboutTitle:'Como funciona o modelo',
    aboutText:'O manequim articulado mostra as posições e as transições predefinidas. A geometria é calculada no navegador.',
    defaultCamera:'iso',
    steps:Object.freeze([
      {short:'Preparar',title:'Comece com a cabeça à direita',
       caption:'Com o paciente sentado, gire a cabeça 45° para a direita dele. Mantenha o tronco voltado para a frente.',
       text:'Com o paciente sentado na maca, gire a cabeça 45° para a direita dele. O tronco permanece voltado para a frente.',
       focus:'A letra D marca a orelha direita do paciente.',
       head:'45° à direita',trunk:'Sentado',hold:'Preparação',holdMin:0,holdMax:0,
       timingNote:'Prepare o paciente antes de iniciar o movimento.',
       hint:'Cabeça gira; tronco não acompanha.'},
      {short:'Deitar',title:'Deite mantendo a rotação',
       caption:'Sustente a cabeça a 45° à direita e deite o paciente rapidamente, com controle. Além da borda da maca, mantenha cerca de 20° de extensão cervical.',
       text:'Sustente a cabeça desde o início da descida. Leve o paciente rapidamente ao decúbito dorsal, com controle, mantendo a rotação de 45° à direita. Apoie a cabeça além da borda da maca, com cerca de 20° de extensão cervical.',
       focus:'A posição final corresponde à posição de Dix–Hallpike à direita. Aqui ela integra o tratamento.',
       head:'45° D · extensão 20°',trunk:'Decúbito dorsal',hold:'30–60 s',holdMin:30,holdMax:60,
       timingNote:'Mantenha por 30–60 segundos, idealmente até cessar vertigem e nistagmo.',
       hint:'Não desfaça a rotação ao deitar.'},
      {short:'Girar',title:'Agora, só a cabeça vai à esquerda',
       caption:'Sem erguer a cabeça, gire-a 90° para a esquerda, até ficar a 45° à esquerda. Mantenha a extensão cervical e o tronco de costas.',
       text:'Com a cabeça apoiada e ainda em extensão de 20°, gire-a 90° para a esquerda. Ela sai de 45° à direita e termina a 45° à esquerda. O tronco continua de costas.',
       focus:'90° é o deslocamento entre as posições. A posição final da cabeça é 45° à esquerda, não 90°.',
       head:'45° à esquerda',trunk:'Ainda de costas',hold:'30–60 s',holdMin:30,holdMax:60,
       timingNote:'Permaneça na posição por 30–60 segundos.',
       hint:'O tronco fica imóvel neste giro.'},
      {short:'Rolar',title:'Role à esquerda, com o nariz para baixo',
       caption:'Role o corpo 90° à esquerda. Mantenha a cabeça rodada até o nariz apontar cerca de 45° para o chão.',
       text:'Role o corpo 90° para o lado esquerdo, conservando a cabeça rodada à esquerda em relação ao tronco. O nariz termina apontando cerca de 45° para o chão.',
       focus:'Confira na vista da cabeceira se o rosto aponta para baixo e para o lado.',
       head:'Nariz ≈ 45° para baixo',trunk:'Lado esquerdo para baixo',hold:'30–60 s',holdMin:30,holdMax:60,
       timingNote:'Segure por 30–60 segundos nesta posição final de rolagem.',
       hint:'O ombro esquerdo desce; o direito sobe.'},
      {short:'Sentar',title:'Sente a partir do lado esquerdo',
       caption:'Ajude o paciente a sentar pela esquerda, com a cabeça ainda à esquerda e o queixo levemente recolhido.',
       text:'Ajude o paciente a sentar pela lateral esquerda da maca, sem voltar primeiro ao decúbito dorsal. Mantenha a cabeça à esquerda, com o queixo levemente recolhido.',
       focus:'Na animação, pernas e quadris apenas acompanham a saída pela lateral. O ponto importante é não desfazer o percurso da cabeça.',
       head:'À esquerda · leve flexão',trunk:'Sentado pela lateral',hold:'Estabilizar',holdMin:10,holdMax:20,
       timingNote:'Após sentar, aguarde alguns segundos antes de centralizar a cabeça.',
       hint:'Suba a partir do decúbito lateral.'},
      {short:'Concluir',title:'Retorne a cabeça ao centro',
       caption:'Com o paciente sentado e estável, centralize a cabeça. Aguarde a vertigem cessar antes de ele se levantar.',
       text:'Já sentado e estável, traga a cabeça ao centro. Aguarde a vertigem cessar antes de o paciente se levantar.',
       focus:'Este último quadro separa o retorno à posição neutra da etapa de sentar, para facilitar a leitura do movimento.',
       head:'Posição neutra',trunk:'Sentado',hold:'Estabilizar',holdMin:10,holdMax:20,
       timingNote:'Permaneça sentado por alguns instantes antes de terminar o procedimento.',
       hint:'Sequência concluída. Explore outro ângulo.'}
    ]),
    defaultPoses:EPLEY_POSES
  }),
  dixHallpike:Object.freeze({
    id:'dixHallpike',
    title:'Teste de Dix-Hallpike',
    heroTitle:'Modelo interativo para o teste de Dix-Hallpike',
    heroText:'Compare as posições com a orelha direita e a esquerda para baixo no teste de Dix-Hallpike.',
    badgeLetter:'↔',
    badgeTitle:'Comparação dos dois lados',
    badgeText:'Compare a resposta observada com cada orelha para baixo.',
    context:'A resposta compatível com VPPB do canal posterior inclui vertigem e nistagmo torsional com componente vertical para cima.',
    aboutTitle:'Como ler o teste',
    aboutText:'O modelo mostra a ordem dos movimentos. A resposta dos olhos e os sintomas precisam ser observados no paciente.',
    defaultCamera:'iso',
    steps:Object.freeze([
      {short:'Preparar',title:'Comece sentado, com a cabeça neutra',
       caption:'Sente o paciente com as pernas estendidas e a cabeça neutra. Explique que a vertigem pode reaparecer.',
       text:'Sente o paciente na maca, com as pernas estendidas e a cabeça em posição neutra. Explique que o exame pode reproduzir a vertigem por alguns segundos.',
       focus:'Esta etapa é apenas preparatória. Garanta apoio manual para a cabeça antes do movimento rápido para trás.',
       head:'Neutra',trunk:'Sentado',hold:'Preparação',holdMin:0,holdMax:0,
       timingNote:'Posicione e oriente o paciente.',
       hint:'O teste compara um lado e depois o outro.'},
      {short:'Direita',title:'Gire a cabeça 45° para a direita',
       caption:'Gire a cabeça 45° para a direita do paciente. Mantenha o tronco voltado para a frente.',
       text:'Mantendo o tronco voltado para a frente, gire a cabeça 45° para a direita do paciente. Este é o preparo para testar o lado direito.',
       focus:'O canal posterior direito ficará alinhado para o movimento de deitar.',
       head:'45° à direita',trunk:'Sentado',hold:'Breve',holdMin:0,holdMax:0,
       timingNote:'Movimento de preparação, sem necessidade de espera prolongada.',
       hint:'Cabeça gira; tronco permanece em frente.'},
      {short:'Testar D',title:'Deite rapidamente para testar a direita',
       caption:'Deite o paciente rapidamente. Sustente a cabeça a 45° à direita e em extensão de 20°. Observe os olhos e os sintomas.',
       text:'Leve o paciente rapidamente ao decúbito dorsal, mantendo os 45° à direita e cerca de 20° de extensão cervical. Observe olhos e sintomas.',
       focus:'Observe se há vertigem e nistagmo com componente vertical para cima e torção para a orelha direita.',
       head:'45° D · extensão 20°',trunk:'Decúbito dorsal',hold:'30–60 s',holdMin:30,holdMax:60,
       timingNote:'Observe por 30–60 segundos ou até a resposta cessar.',
       hint:'Esta é a posição clássica de Dix-Hallpike à direita.'},
      {short:'Sentar',title:'Volte a sentar antes de trocar de lado',
       caption:'Sustente a cabeça a 45° à direita durante a subida. Centralize-a com o paciente sentado e aguarde a estabilização.',
       text:'Ajude o paciente a sentar, mantendo a cabeça a 45° à direita durante a subida. Observe os olhos e pergunte se há vertigem. Quando o paciente estiver sentado, centralize a cabeça e aguarde a estabilização.',
       focus:'Esse retorno ajuda a separar a resposta da direita antes de partir para a esquerda.',
       head:'45° à direita até sentar, depois neutra',trunk:'Sentado',hold:'20–30 s',holdMin:20,holdMax:30,
       timingNote:'Aguarde alguns segundos até o paciente estabilizar.',
       hint:'Só então siga para o outro lado.'},
      {short:'Esquerda',title:'Agora gire 45° para a esquerda',
       caption:'Quando o paciente estiver estável, gire a cabeça 45° para a esquerda dele.',
       text:'Com o paciente novamente estável, gire a cabeça 45° para a esquerda. Agora o preparo é para testar o lado esquerdo.',
       focus:'A posição da cabeça espelha a fase usada para a direita.',
       head:'45° à esquerda',trunk:'Sentado',hold:'Breve',holdMin:0,holdMax:0,
       timingNote:'Movimento preparatório, sem espera prolongada.',
       hint:'A partir daqui, repete-se a mesma lógica do lado oposto.'},
      {short:'Testar E',title:'Deite rapidamente para testar a esquerda',
       caption:'Deite o paciente rapidamente. Sustente a cabeça a 45° à esquerda e em extensão de 20°. Compare os olhos e os sintomas com o outro lado.',
       text:'Leve o paciente rapidamente ao decúbito dorsal, sustentando a cabeça a 45° à esquerda e em extensão de cerca de 20°. Observe os olhos e pergunte sobre os sintomas.',
       focus:'Compare com a direita. Observe se há vertigem e nistagmo com componente vertical para cima e torção para a orelha esquerda.',
       head:'45° E · extensão 20°',trunk:'Decúbito dorsal',hold:'30–60 s',holdMin:30,holdMax:60,
       timingNote:'Observe por 30–60 segundos e compare com o lado direito.',
       hint:'Compare o padrão de nistagmo e os sintomas observados em cada lado.'},
      {short:'Concluir',title:'Ajude o paciente a sentar novamente',
       caption:'Sustente a cabeça a 45° à esquerda durante a subida. Centralize-a com o paciente sentado e aguarde a estabilização.',
       text:'Ajude o paciente a sentar, mantendo a cabeça a 45° à esquerda durante a subida. Observe os olhos e pergunte se há vertigem. Quando o paciente estiver sentado, centralize a cabeça e aguarde a estabilização.',
       focus:'Observe se o nistagmo se inverte no retorno à posição sentada.',
       head:'45° à esquerda até sentar, depois neutra',trunk:'Sentado',hold:'Estabilizar',holdMin:0,holdMax:0,
       timingNote:'Aguarde até o paciente ficar estável.',
       hint:'Compare a resposta dos dois lados.'}
    ]),
    defaultPoses:DIX_POSES
  })
});

export const getProtocol=id=>PROTOCOLS[id]||PROTOCOLS[DEFAULT_PROTOCOL];
export const DEFAULT_POSES = PROTOCOLS[DEFAULT_PROTOCOL].defaultPoses;
export const protocolStepCount=id=>getProtocol(id).steps.length;
export const protocolMaxProgress=id=>protocolStepCount(id)-1;

export function validatePose(p) {
  if(!p || typeof p!=='object' || Array.isArray(p)) throw new Error('A pose deve ser um objeto.');
  if(POSE_KEYS.some(k=>!Object.hasOwn(p,k))) throw new Error('Pose incompleta.');
  const result={};
  for(const [k,v] of Object.entries(p)) {
    if(!Object.hasOwn(LIMITS,k)) throw new Error(`Parâmetro desconhecido: ${k}`);
    if(typeof v!=='number' || !Number.isFinite(v)) throw new Error(`${k}: informe um número finito.`);
    const [lo,hi]=LIMITS[k];
    if(v<lo || v>hi) throw new Error(`${k}: use um valor entre ${lo} e ${hi}.`);
    result[k]=v;
  }
  return result;
}
export function poseAt(progress, poses) {
  if(typeof progress!=='number' || !Number.isFinite(progress)) throw new Error('Progresso inválido.');
  const max=Math.max(0,poses.length-1),p=clamp(progress,0,max),i=Math.min(max-1,Math.floor(p)),t=max===0?0:smooth(p-i);
  if(i<0)return {...poses[0]};
  if(p>=max)return {...poses[max]};
  // Each Dix-Hallpike return contains two motions. Keep the tested yaw
  // throughout the rise and recenter only when upright. Fractions are
  // animation progress, independent of clinical observation times.
  if(poses===DIX_POSES && (i===2 || i===5)) {
    const riseEnd=.7, fraction=p-i;
    const rise=smooth(Math.min(1,fraction/riseEnd));
    const center=smooth(Math.max(0,(fraction-riseEnd)/(1-riseEnd)));
    return Object.fromEntries(POSE_KEYS.map(k=>[k,lerp(poses[i][k],poses[i+1][k],k==='headYaw'?center:rise)]));
  }
  return Object.fromEntries(POSE_KEYS.map(k=>[k,lerp(poses[i][k],poses[i+1][k],t)]));
}
