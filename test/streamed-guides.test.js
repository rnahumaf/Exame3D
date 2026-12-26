import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog, frameAt } from '../src/exame-fisico/runtime.js';
import { TINEL_BEATS, tinelPulse } from '../src/exame-fisico/tinel.js';

// Stream geometry stays on the GPU. Accessing the CPU positions during
// either pass would invalidate this comparison of the two display paths.
function surfaces(time, prepared) {
  const geometry = {
    samples: {},
    get positions() { assert.fail('A exibição leu os vértices da malha'); },
  };
  const patient = { tag: 'body', geometry }, examiner = { tag: 'examiner', geometry };
  return {
    time, advance() {}, dress() {},
    patient: () => patient,
    examiner(skeleton) {
      if (prepared) assert.equal(skeleton, undefined);
      else assert.equal(skeleton.kinematicRole, 'examiner');
      return examiner;
    },
  };
}

function compare(request) {
  const { progress, id, side, examiner } = request;
  const label = [id, progress, side, examiner].join(' ');
  const normal = frameAt(request, surfaces(progress, false));
  const fast = frameAt({ ...request, streamed: true }, surfaces(progress, true));
  // Includes exact guide matrices, arrow origin/direction and room shadows.
  const markers = scene => scene.meshes.filter(m => !m.geometry.samples);
  assert.deepEqual(markers(fast), markers(normal), label);
  assert.deepEqual(fast.meshes.map(m => m.tag), normal.meshes.map(m => m.tag), label);
  assert.deepEqual(fast.root, normal.root, label);
  assert.deepEqual(fast.points ?? fast.landmarks, normal.points ?? normal.landmarks, label);
}

test('a reprodução mantém os guias exatos, inclusive com examinador oculto e nas trocas de apoio', () => {
  for (const { id, steps, sides } of catalog) {
    const positions = new Set(steps.map((_, i) => i));
    for (let i = 1; i < steps.length; i++) positions.add(i - .5);
    if (id === 'ottawa-tornozelo-pe') {
      const cut = steps.length - 2;
      positions.add(cut - .001).add(cut + .001);
    }
    for (const side of sides.length ? [-1, 1] : [-1]) {
      for (const progress of positions) {
        for (const examiner of [true, false]) compare({ id, progress, side, examiner });
      }
    }
  }
});

test('Tinel mantém o marcador de percussão em cada impacto e retorno', () => {
  for (let i = 3; i <= TINEL_BEATS * 2 + 1; i++) {
    const progress = i / (TINEL_BEATS * 2);
    for (const examiner of [true, false]) {
      for (const reduced of [true, false]) {
        compare({ id: 'tinel', progress, side: 1, examiner, pulse: tinelPulse(progress, reduced) });
      }
    }
  }
});

test('sem guias reutiliza a malha pronta e preserva o solver fora da reprodução', () => {
  const request = { id: 'finkelstein', progress: .83, side: -1, examiner: true, guides: false };
  compare(request);
  frameAt({ ...request, streamed: true }, surfaces(.5, false));
  const sync = surfaces(request.progress, false);
  sync.patient = () => ({ tag: 'body', geometry: {} });
  frameAt({ ...request, streamed: true }, sync);
  assert.throws(() => frameAt({ ...request, streamed: 1 }), /Parâmetros/);
});
