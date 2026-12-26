import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeDelta, decodeDelta} from '../src/exame-fisico/pose-delta.js';

const floats = words => new Float32Array(Uint32Array.from(words).buffer);
const bits = values => new Uint32Array(values.buffer, values.byteOffset, values.length);

test('os planos guardam os bytes ZigZag do menos ao mais significativo', () => {
  const previous = floats([0xffffffff, 0, 0, 0]);
  const current = floats([0, 0xffffffff, 0x80000000, 0x01020304]);
  const packed = Uint8Array.of(2,1,255,6, 0,0,255,6, 0,0,255,4, 0,0,255,2);
  assert.deepEqual(encodeDelta(previous, current), packed);
  assert.deepEqual(bits(decodeDelta(previous, packed)), bits(current));
});

test('prevê cada delta XYZ pelo mesmo eixo anterior e permite transferir o resultado', () => {
  const base = [0xffffffc0, 0x12345678, 0x3f800000, 0, 64, 0x80000000, 42, 0xbfc00000, 0xffff0000];
  const deltas = [128,-129,65536, 128,-129,65536, 127,-128,65534];
  const previous = floats(base), current = floats(base.map((v,i) => v + deltas[i]));
  const packed = encodeDelta(previous, current);
  assert.deepEqual(packed, Uint8Array.of(
    0,1,0, 0,0,0, 1,2,3,
    1,1,0, 0,0,0, 0,0,0,
    0,0,2, 0,0,0, 0,0,0,
    0,0,0, 0,0,0, 0,0,0,
  ));
  const decoded = decodeDelta(previous, structuredClone(packed, {transfer:[packed.buffer]}));
  const received = structuredClone(decoded, {transfer:[decoded.buffer]});
  assert.deepEqual(bits(received), bits(current));
  assert.deepEqual(bits(previous), Uint32Array.from(base));
});

test('preserva todos os bits em subarrays, inclusive zeros com sinal, infinitos e NaNs', () => {
  const current = floats([42, 0, 0x80000000, 1, 0x7f800000, 0xff800000, 0x7f800001, 0xffc12345, 99]).subarray(1,-1);
  const previous = floats([98, 1, 2, 3, 4, 5, 6, 7, 100]).subarray(1,-1);
  const expected = bits(current).slice(), original = bits(previous).slice();
  for (const base of [null, previous]) {
    const packed = encodeDelta(base, current);
    assert.equal(packed.byteLength, current.byteLength);
    const block = new Uint8Array(packed.length + 5).fill(123);
    block.set(packed, 3);
    const before = block.slice();
    const result = decodeDelta(base, block.subarray(3,-2));
    assert.ok(result instanceof Float32Array);
    assert.deepEqual(bits(result), expected);
    result.fill(0);
    assert.deepEqual(block, before);
    assert.deepEqual(bits(previous), original);
    assert.deepEqual(bits(current), expected);
  }
});

test('aceita uma amostra vazia e rejeita tipos ou comprimentos incompatíveis', () => {
  const empty = new Float32Array(), one = new Float32Array(1);
  assert.deepEqual(decodeDelta(null, encodeDelta(null, empty)), empty);
  assert.throws(() => encodeDelta(null, new Uint32Array(1)), TypeError);
  assert.throws(() => encodeDelta(undefined, one), TypeError);
  assert.throws(() => decodeDelta(null, new Int8Array(4)), TypeError);
  assert.throws(() => decodeDelta([], new Uint8Array(0)), TypeError);
  assert.throws(() => encodeDelta(empty, one), RangeError);
  assert.throws(() => decodeDelta(one, new Uint8Array(8)), RangeError);
  assert.throws(() => decodeDelta(null, new Uint8Array(3)), RangeError);
  const transferred = new Uint8Array(4);
  structuredClone(transferred, { transfer: [transferred.buffer] });
  assert.throws(() => decodeDelta(null, transferred), TypeError);
});
