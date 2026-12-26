import test from 'node:test';
import assert from 'node:assert/strict';
import { poseCache } from '../src/exame-fisico/pose-cache.js';
import { poseStream } from '../src/exame-fisico/pose-stream.js';

function sample(value, time = 0) {
  const positions = Float32Array.of(value);
  return { time, parts: new Map([[0, { id: 0, positions, normals: positions, token: {} }]]) };
}

test('o cache conta cada buffer compartilhado até sair a última referência', () => {
  const cache = poseCache(16);
  const colors = new Uint8Array(8);
  for (const i of [1, 2]) {
    const pose = sample(i);
    pose.parts.get(0).colors = colors.subarray(0, 4);
    pose.parts.set(1, { positions: colors.subarray(4), normals: colors });
    cache.add('a', i, pose);
    assert.equal(cache.bytes, 8 + i * 4);
  }
  assert.ok(cache.reserve(4, 'a'));
  assert.equal(cache.get('a', 1), undefined);
  assert.equal(cache.bytes, 12);
  assert.ok(cache.reserve(16, 'a'));
  assert.equal(cache.bytes, 0);
  cache.add('a', 3, sample(3));
  assert.equal(cache.get('a', 3), undefined);
  assert.ok(cache.reserve(0, 'a'));
  cache.add('a', 3, sample(3));
  assert.equal(cache.bytes, 4);
});

test('a reserva respeita o limite, o uso recente e a prioridade da sequência ativa', () => {
  const cache = poseCache(16);
  for (const bytes of [-1, 1.5, NaN, Infinity, 17]) assert.equal(cache.reserve(bytes, 'a'), false);
  cache.add('outra', 0, sample(0));
  cache.add('a', 0, sample(0));
  cache.add('a', 1, sample(1));
  cache.add('a', 2, sample(2));
  assert.equal(cache.bytes, 16);
  assert.equal(cache.canPrefetch('a', 3), false);
  assert.ok(cache.reserve(4, 'a'));
  assert.equal(cache.get('outra', 0), undefined);
  assert.ok(cache.get('a', 1));
  cache.add('a', 3, sample(3));
  assert.equal(cache.get('a', 2), undefined);
  assert.ok(cache.get('a', 0));
  assert.ok(cache.get('a', 1));
  assert.equal(cache.bytes, 12);
  assert.ok(cache.reserve(0, 'a'));
  assert.equal(cache.canPrefetch('a', 4), true);
  assert.equal(cache.canPrefetch('a', 3), false);
  assert.equal(cache.canPrefetch('outra', 4), false);
});

test('a navegação conserva no máximo dez inícios e atualiza a ordem de uso', () => {
  const cache = poseCache(100);
  const first = sample(0);
  cache.add('m0', 0, first);
  for (let i = 1; i < 10; i++) cache.add('m' + i, 0, sample(i));
  assert.equal(cache.get('m0', 0), first);
  cache.add('m10', 0, sample(10));
  assert.equal(cache.get('m1', 0), undefined);
  assert.equal(cache.get('m0', 0), first);
  assert.ok(cache.get('m10', 0));
  assert.equal(cache.bytes, 40);
});

const initial = { id: 'jobe', side: -1, examiner: true, speed: 1, stepSeconds: 4.8, progress: 0, playing: false };
const valueOf = view => view.patient().geometry.positions[0];

function player(t, seeks) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const jobs = [];
  const worker = { postMessage(job) { jobs.push(job); } };
  const stream = poseStream(() => {}, assert.fail, worker, seeks);
  let answered = 0;
  function reply(value) {
    assert.ok(answered < jobs.length, 'O Worker precisa ter recebido a solicitação');
    const part = sample(value).parts.get(0);
    if (answered++ === 0) part.base = { tag: 'body', material: 1, geometry: {} };
    worker.onmessage({ data: { parts: [part] } });
  }
  const view = (state = initial, reduced = false) => stream.view(state, 2, reduced);
  return { stream, jobs, reply, view };
}

test('antecipar não troca a malha visível e selecionar reutiliza os dois inícios', t => {
  const { stream, jobs, reply, view } = player(t);
  const other = { ...initial, id: 'finkelstein' };
  stream.prime({ ...initial, playing: true }, 2, false);
  stream.prime({ ...initial, progress: .25 }, 2, false);
  assert.equal(jobs.length, 0);
  stream.prime(initial, 2, false);
  assert.equal(jobs[0].id, initial.id);
  reply(1);
  const current = view();
  stream.anticipate({ ...other, variant: '{"patient":{"finger":1}}' }, false);
  stream.anticipate(other, false);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[1].id, other.id);
  assert.equal(jobs[1].elapsed, 0);
  reply(2);
  assert.equal(valueOf(current), 1);
  assert.equal(valueOf(view()), 1);
  stream.anticipate(other, false);
  stream.prime(other, 2, false);
  assert.equal(valueOf(view(other)), 2);
  assert.equal(valueOf(view()), 1);
  assert.equal(jobs.length, 2);
});

test('uma resposta atrasada só serve para revisitar a seleção original', t => {
  const { stream, jobs, reply, view } = player(t);
  const other = { ...initial, side: 1 };
  stream.prime(initial, 2, false);
  stream.prime(other, 2, false);
  reply(7);
  assert.equal(view(other), null);
  assert.equal(jobs[1].side, 1);
  assert.equal(jobs[1].elapsed, 0);
  reply(9);
  assert.equal(valueOf(view(other)), 9);
  assert.equal(valueOf(view()), 7);
  assert.equal(jobs.length, 2);
});

test('variantes de reprodução ficam isoladas e uma edição manual nunca entra no cache', t => {
  const { jobs, reply, view } = player(t);
  assert.equal(view(), null);
  reply(1);
  const manual = { variant: '{"patient":{"left.f01":3}}' };
  for (const [change, reduced = false] of [
    [{ examiner: false }], [{ speed: 2 }], [{ stepSeconds: 2.4 }], [{}, true], [manual], [manual],
  ]) {
    const state = { ...initial, ...change };
    const count = jobs.length;
    assert.equal(view(state, reduced), null);
    assert.equal(jobs.length, count + 1);
    reply(count + 1);
    assert.equal(valueOf(view(state, reduced)), count + 1);
    assert.equal(valueOf(view()), 1);
    assert.equal(jobs.length, count + 1);
  }
});

for (const pending of [false, true]) {
  test('soltar a prévia fracionária exige a pose exata ' + (pending ? 'com' : 'sem') + ' resposta pendente', t => {
    const target = 1 / 32;
    const events = [];
    const seeks = {
      reset() { events.push('reset'); },
      finish() { events.push('finish'); },
      read(request, time, index, zero, assets, reserve) {
        events.push('read');
        assert.equal(time, target);
        assert.equal(index, 0);
        assert.equal(assets.get(0).tag, 'body');
        assert.ok(reserve(4));
        return [zero, sample(10, 1 / request.n)];
      },
    };
    const { jobs, reply, view } = player(t, seeks);
    assert.equal(view(), null);
    reply(2);
    assert.equal(valueOf(view({ ...initial, playing: pending })), 2);
    if (pending) assert.equal(jobs[1].progress, 1 / 16);
    const released = { ...initial, progress: target };
    const preview = view({ ...released, scrubbing: true });
    assert.equal(preview.time, target);
    assert.equal(valueOf(preview), 6);
    assert.equal(view(released), null);
    if (pending) {
      // This completes the cached pair around the requested time. Its
      // interpolation must not replace the exact pose after release.
      assert.equal(jobs.length, 2);
      reply(14);
      assert.equal(view(released), null);
    }
    assert.equal(jobs.at(-1).progress, target);
    assert.equal(jobs.at(-1).elapsed, 0);
    reply(23);
    const exact = view(released);
    assert.equal(exact.time, target);
    assert.equal(valueOf(exact), 23);
    assert.equal(exact.patient().geometry.samples.fraction, 0);
    assert.deepEqual(events, ['reset', 'read', 'finish']);
    assert.equal(jobs.length, pending ? 3 : 2);
  });
}
