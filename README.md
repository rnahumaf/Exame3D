# Exame3D

Motor local para montar posições de exame físico e gerar malhas para a web. O pacote roda com Node.js 20 ou mais recente, sem dependências de execução. Inclui 32 avaliações musculoesqueléticas, a manobra de Epley para o canal posterior direito e o teste de Dix–Hallpike nos dois lados.

A [matriz de revisão das 34 avaliações](REVISAO-CLINICA.md) reúne fontes, apoios, movimentos, testes e limites de cada demonstração. A reprodução abrevia os tempos de observação. Nas manobras de resistência ou estresse, acompanhe a direção da força pelas guias. A animação não mede força nem prevê a resposta de um paciente.

## Inspecionar o manequim

No checkout local, execute `npm start` ou `npm run dev`. O estúdio abre uma janela em [127.0.0.1:4319](http://127.0.0.1:4319/) e reutiliza a sessão ativa. Para iniciar só o servidor, use `npm start -- --no-open`. Ctrl+C encerra o servidor.

A primeira pose é **Kung fu · Garça**, sem roupa ou cabelo e com os quadriláteros visíveis. As três vistas mostram o mesmo corpo. Arraste para girar, use a roda para aproximar e Shift com arraste para mover. Com o foco em uma vista, as setas giram, Shift e as setas movem, + e − ajustam o zoom e Home restaura a câmera. **Recentrar** enquadra a pose nas três vistas.

1. Ative **Esqueleto**. Clique em um ponto em qualquer vista ou escolha a articulação pelo nome. Ao girar a vista, a câmera mantém o ponto selecionado no mesmo lugar da tela. Isso vale também depois de aproximar ou deslocar a vista. Com o esqueleto oculto, a câmera gira em torno do enquadramento geral.
2. Cada ponto tem três eixos locais. Arraste um anel para girar a articulação ou arraste a letra do eixo ou o valor para os lados. Com Shift, cada pixel ajusta um décimo de grau. Para digitar, clique no valor e confirme com Enter. As setas para cima e para baixo também ajustam o valor. Fechamento da mão e oposição do polegar usam porcentagens do controle. No antebraço, zero indica a posição intermediária entre pronação e supinação.
3. Os campos aceitam valores sem limites angulares predefinidos. Quando a pele toca outra parte do corpo ou o chão, o movimento para sem aviso. Arraste no sentido inverso para recuar.
4. Use **Copiar pose** para copiar o JSON com o lado, a articulação, o eixo, os valores e as câmeras. **Restaurar** recupera a pose de partida. Trocar de pose também limpa os ajustes.

Para inspecionar a mão, selecione **Mão esquerda** ou **Mão direita** e ajuste **Fechamento**. Em **Repouso**, observe a palma de perfil a 50% e a 100%. A borda do mínimo se curva mais que a do indicador. O polegar acompanha o fechamento e os ajustes individuais dos dedos são preservados. Volte a 0% para recuperar a posição inicial. Desative **Malha** e **Esqueleto** para ver a pele.

Para ajustar um único dedo, aproxime a mão e selecione a base do metacarpo (CMC), a junção com a primeira falange (MCF) ou uma articulação interfalângica. Nos dedos, **X** controla a flexão, **Y** gira em torno do próprio osso e **Z** permite o desvio lateral. O polegar tem apenas uma interfalângica (IF). Os eixos acompanham os segmentos vizinhos ao mover o braço ou o punho.

Salve os módulos do motor, as poses ou os arquivos GLB do projeto para atualizar a janela. O estúdio preserva as câmeras e as edições da sessão. Uma falha ao carregar a malha mantém o último quadro válido até a próxima gravação. Salvar apenas uma cena externa do Blender não altera os arquivos usados pelo estúdio.

### Inspecionar uma manobra

Escolha **Manobras** ou abra a [gaveta anterior no estúdio local](http://127.0.0.1:4319/studio/index.html?manobra=gaveta-anterior). Selecione a avaliação e o lado do paciente. Use a barra para buscar um instante e as setas para avançar ou voltar um quadro. Arraste com o botão do meio ou com Shift para deslocar a vista. **Recentrar** desfaz o deslocamento.

Escolha **Examinador** ou **Paciente** na barra superior e ative **Esqueleto**. Clique em qualquer articulação do personagem, inclusive nos dedos de ambas as mãos. Para alcançar pontos próximos, use a roda para ampliar ou pressione Tab até chegar ao esqueleto, percorra os pontos com as setas e pressione Enter para ajustar. **Roupa** e **Malha** guardam a preferência de cada personagem.

Ao selecionar um punho, uma mão ou um dedo, use **Focar mão** para ampliar a mão e ver apenas as articulações dela. **Voltar à vista** recupera a câmera anterior.

Arraste um anel na cena ou ajuste os campos **X**, **Y** e **Z** no topo como em **Pose livre**. A câmera gira ao redor da articulação selecionada, inclusive ao usar **Focar mão**. Os novos eixos começam em zero na pose do quadro. O movimento manual para ao encontrar o próprio corpo, o outro personagem, o chão, a maca ou o apoio da cabeça. Um apoio que já existe no quadro pode impedir o giro. Para soltar a região, afaste primeiro o personagem que a segura. **Restaurar pose** descarta os ajustes do personagem selecionado. Reproduzir ou mudar de quadro descarta os ajustes temporários dos dois personagens.

### Superfície e contatos do estúdio

A base [hm08.glb](src/exame-fisico/hm08.glb) conserva os 13.378 quadriláteros da superfície corporal do MakeHuman. [bind-hm08.js](src/exame-fisico/bind-hm08.js) ajusta a malha ao esqueleto depois de uma subdivisão Catmull–Clark. Em **Pose livre**, **Manobras** e no visualizador web, [hand-surface.js](src/exame-fisico/hand-surface.js) une as mãos aos antebraços. A superfície final tem 58.936 vértices e 58.934 quadriláteros. As edições de pose no estúdio são locais.

As mãos usam o [Momentum Human Rig v1.2.2](https://github.com/facebookresearch/MHR/releases/tag/v1.2.2), a base pública usada pelo [Humanoit](https://github.com/azakhary/humanoit/blob/main/public/body/NOTICE.txt). [mhr-hand.glb](src/exame-fisico/mhr-hand.glb) contém a mão esquerda em alta resolução, com esqueleto, pesos e correções de forma. O estúdio espelha essa mão para a direita. [mhr-hand.js](src/exame-fisico/mhr-hand.js) adapta as [curvas de movimento do Humanoit](https://github.com/azakhary/humanoit/blob/main/src/extremities/angles.js) e acrescenta pivôs para controlar separadamente os metacarpos do indicador, do médio e do anular.

**Roupa** veste a superfície inteira. A camiseta e a calça têm malhas próprias. **Cabelo** ativa fios de comprimentos diferentes com raízes presas aos triângulos da cabeça. Mova o ombro ou incline o pescoço e solte o controle para observar como o tecido e os fios se acomodam. **Pele** aplica textura e luz direcional e permite voltar à superfície cinza. Cada opção funciona de forma independente.

A gravidade acompanha o eixo vertical do mundo. Girar a câmera só muda a vista. Para inspecionar uma pose deitada, defina `posture` na pose em [studio/poses.js](studio/poses.js). Os valores são `standing` (padrão), `supine` (barriga para cima), `lateral` (de lado) e `prone` (barriga para baixo). O contato dos fios com a cabeça é aproximado. O estúdio não simula a pressão de um travesseiro ou de uma maca.

A base já acompanha o projeto. Para reconstruí-la a partir da revisão indicada em [NOTICE](NOTICE), execute `node studio/import-base.js` com acesso à rede. A conversão substitui `hm08.glb`. Incorpore mudanças de forma ao gerador ou ao ajuste da malha para preservá-las em futuras reconstruções.

As faixas de [articulation.js](src/exame-fisico/articulation.js) continuam na validação das poses de partida. Os ajustes manuais do estúdio podem ultrapassá-las. Foram escolhidas com apoio das [tabelas de goniometria de Norkin e White](https://fadavispt.mhmedical.com/content.aspx?bookid=1964&sectionid=147190212), dos [dados de mobilidade do CDC](https://archive.cdc.gov/www_cdc_gov/ncbddd/jointrom/index.html) e da [revisão sobre movimentos da coluna](https://pmc.ncbi.nlm.nih.gov/articles/PMC4528505/). A geometria, o esqueleto e os controles disponíveis também restringem as faixas. Esses valores não estabelecem limites clínicos individuais.

O estúdio testa o trajeto em etapas e refina a posição onde detectou o primeiro contato. Em **Manobras**, o motor calcula os apoios sobre a superfície HM08 e ajusta os dedos MHR à pele visível. A inspeção manual testa o movimento sobre a pele com as mãos integradas. A roupa, os tênis e os fios de cabelo ficam fora desse cálculo. Contatos breves ou dobras pequenas podem passar entre as amostras. O estúdio não calcula equilíbrio.

## Gerar uma pose

Execute os comandos na raiz do projeto. A entrada e a resposta da linha de comando usam JSON. Em caso de erro, o processo escreve o motivo em `stderr` e devolve código 1.

```powershell
node cli.js describe
'{"pose":{"elbow":90,"pron":-90},"side":"D"}' | node cli.js validate
'{"id":"hawkins-kennedy","progress":1,"side":"E","colors":{"patient":{"shirt":"#486e92"}}}' | node cli.js export exame.glb
'{"id":"dix-hallpike","progress":2}' | node cli.js export direita.glb
```

`describe` lista identificadores, etapas, lados disponíveis, perfil, unidades e limites dos controles. Use uma destas entradas por vez.

- Para uma demonstração, informe `id` e `progress`. A primeira etapa é 0. Valores fracionários interpolam a pose. Em Dix–Hallpike, 2 e 5 correspondem às posições de teste à direita e à esquerda. Para omitir o examinador, use `"examiner":false`.
- Para uma pose livre, informe `pose` com os canais desejados. A postura `posture` aceita `standing`, `supine`, `lateral` ou `prone`. Ângulos em graus, distâncias em metros. Em um braço estendido, `pron:0` deixa a palma para a frente. O polegar aponta para cima em `elbow:90` e `pron:-90`.
- `side` aceita `D` ou `E` do paciente em poses livres e exames unilaterais. Omita o campo quando o protocolo definir os lados.
- `colors` aceita `patient` e `examiner`. Cada um pode definir `shirt`, `trousers` e `sneakers` em `#RRGGBB`. O parâmetro `fit` usa `regular` ou `tight`.

`validate` calcula a superfície e confere a exportação em memória. `export` cria um arquivo GLB estático, com uma malha por pessoa e cores por vértice. Escolha um caminho novo. O arquivo inclui as superfícies visíveis da pose. Maca, guias, iluminação e animação pertencem ao visualizador.

## Animar na web

Sirva o diretório `src` por HTTP ou use um empacotador compatível com módulos ES e arquivos GLB. No exemplo, a página contém um elemento `canvas`. Reaproveite as superfícies durante a sequência. O motor atualiza seus buffers a cada chamada.

`loadExamSurfaces()` carrega o corpo, as mãos MHR do paciente e do examinador, as roupas e uma amostra dos fios de cabelo. Para uso sem rede, forneça os arquivos como `ArrayBuffer` em `{base, rig, hand}`, respectivamente `hm08.glb`, `manequim.glb` e `mhr-hand.glb`. O site pode calcular as poses em segundo plano com `poseStream()` e interpolar as posições entre amostras. `loadBodySurfaces()` continua disponível para a malha compacta usada na exportação pela linha de comando.

```js
import { frameAt, loadExamSurfaces } from './src/index.js';
import { OrbitCamera, SceneRenderer } from './src/manobras-vestibulares/engine.js';

const canvas = document.querySelector('canvas');
const renderer = new SceneRenderer(canvas);
const camera = new OrbitCamera(canvas);
camera.set('iso');
const bodies = await loadExamSurfaces();
let start, previous;
function draw(time) {
  start ??= time;
  const progress = Math.min(5, (time - start) / 2400);
  const elapsed = previous === undefined ? 0 : (time - previous) / 1000;
  const scene = frameAt({ id: 'dix-hallpike', progress, elapsed }, bodies);
  renderer.draw(scene.meshes, camera);
  previous = time;
  if (progress < 5) requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
```

Na API de baixo nível `frameAt`, o eixo X positivo aponta para a esquerda anatômica. Use `side: -1` para a direita ou `side: 1` para a esquerda. Fora do navegador, passe os bytes do ativo como segundo argumento de `generate(request, bytes)` ou em `loadBodySurfaces({bytes})`. Use `elapsed: 0` para obter uma posição reproduzível depois de um salto na sequência.

## Modelo e limites

O perfil inicial `adult-male-light` usa a mesma anatomia nos dois papéis. O esqueleto, os contatos e a inércia da roupa são independentes por pessoa. O ativo inclui a variação com pernas expostas para as avaliações de quadril, joelho, tornozelo e pé. A identidade do perfil e as peças ficam em `src/exame-fisico/appearance.js`. Um novo perfil precisa de malha, pesos, limites, apoios e correções de pose compatíveis. Só o perfil inicial está disponível.

O motor valida os controles, as relações articulares e os contatos previstos nos protocolos. O tecido usa gravidade, amortecimento e restrições de comprimento sobre a superfície ajustada à pose. Os contatos e as dobras são aproximações. A cobertura de colisões é parcial, especialmente em poses livres. As amplitudes descrevem o manequim e não determinam limites clínicos individuais. Confira visualmente os movimentos antes de publicar.

Execute `npm test` para verificar poses intermediárias, os dois lados, o tecido, as cores e a exportação. O código próprio usa [Apache 2.0](LICENSE). A base MakeHuman usa CC0 1.0 conforme [NOTICE](NOTICE).
