import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeTrustMark, trustMarkCrop, trustMarkInput } from '../src/shared/trustmark.js';

// Made with Adobe's reference encoder (adobe/trustmark 0.9.2), then damaged
// by as many flipped bits as Scout will repair.
const VECTORS = [
  { version: 0, message: '0000010111000000011000111111100001010101', packet: '0000010111000010011000110111000001010101110000101110110110110001100011000011001001010010111000000000', flips: 6 },
  { version: 1, message: '0011101110110011110010100111111001110011101110001110011000001', packet: '0011101110110011110110100111111001110011101110001110011000000111001101011101000100000010100111110001', flips: 4 },
  { version: 2, message: '01010000000010100110100111001101010001100011010101011010011111011110', packet: '0101000000001010011010011100110101000110001101010101101001111101111000110101011011000111001000100010', flips: 2 },
  { version: 3, message: '010000101000010001001011110011011011000111111101100111010000101010100000011', packet: '0100001010000100010010111100110110110001111111011001110100001010101000000110110110001101110001100011', flips: 1 },
];
const outputs = (packet) => Float32Array.from(packet, (b) => (b === '1' ? 2.2 : -1.7));
const flip = (packet, at) => at.reduce((s, i) => s.slice(0, i) + (s[i] === '1' ? '0' : '1') + s.slice(i + 1), packet);

test('reads messages written by Adobe\'s encoder, repairing flipped bits', () => {
  for (const v of VECTORS) assert.deepEqual(decodeTrustMark(outputs(v.packet)), { value: `${v.version}*${v.message}`, version: v.version, flips: v.flips });
});

test('refuses a message that needs more repair than chance allows', () => {
  for (const v of VECTORS) {
    const more = [3, 17, 40, 58].filter((i) => i < v.message.length);
    const r = decodeTrustMark(outputs(flip(v.packet, more)));
    assert.notEqual(r?.value, `${v.version}*${v.message}`);
  }
});

test('noise, blanks and the wrong shape are not watermarks', () => {
  let seed = 7;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) - 0.5;
  let hits = 0;
  for (let i = 0; i < 20_000; i++) if (decodeTrustMark(Array.from({ length: 100 }, random))) hits++;
  assert.ok(hits <= 2, `${hits} false readings in 20,000`);
  assert.equal(decodeTrustMark(new Float32Array(100).fill(-1)), null);
  assert.equal(decodeTrustMark(new Float32Array(64)), null);
});

test('crops and scales the way the models expect', () => {
  assert.deepEqual(trustMarkCrop(400, 300, true), { x: 50, y: 0, w: 300, h: 300 });
  assert.deepEqual(trustMarkCrop(400, 300, false), { x: 0, y: 0, w: 400, h: 300 });
  assert.deepEqual(trustMarkCrop(900, 300, false), { x: 300, y: 0, w: 300, h: 300 });
  assert.deepEqual([...trustMarkInput(Uint8ClampedArray.from([255, 0, 0, 255, 0, 255, 0, 255]))], [1, -1, -1, 1, -1, -1]);
});
