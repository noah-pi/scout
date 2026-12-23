// Reads the message in a TrustMark watermark from the decoder network's 100
// raw outputs. Adobe hides one in images it signs, so a picture that lost its
// Content Credentials can still point back to them. Format and codes follow
// Adobe's reference decoder (github.com/adobe/trustmark, MIT). Pure.
//
// 100 bits: message, error-correction (BCH over GF(2^7), polynomial 137),
// then a 4-bit version that says how the first 96 are divided.
const SCHEMAS = {
  0: { data: 40, t: 8, flips: 6 },
  1: { data: 61, t: 5, flips: 4 },
  2: { data: 68, t: 4, flips: 2 },
  3: { data: 75, t: 3, flips: 1 },
};
// flips: how many corrected bits Scout accepts. Fewer than the code can
// repair, because at the limit a picture with no watermark would "decode"
// about one time in fifty.

const N = 127;
const EXP = new Uint8Array(2 * N);
const LOG = new Uint8Array(N + 1);
for (let i = 0, x = 1; i < N; i++) {
  EXP[i] = EXP[i + N] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 128) x ^= 137;
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const inv = (a) => EXP[N - LOG[a]];

// Corrects `bits` (highest power first) in place; returns the number of bits
// flipped, or -1 when there are more errors than the code can repair.
function correct(bits, t) {
  const S = new Uint8Array(2 * t);
  bits.forEach((bit, i) => {
    if (bit) for (let j = 0; j < 2 * t; j++) S[j] ^= EXP[((bits.length - 1 - i) * (j + 1)) % N];
  });
  if (S.every((s) => !s)) return 0;
  // Berlekamp–Massey: the polynomial whose roots mark the wrong bits.
  let C = [1];
  let B = [1];
  let L = 0;
  let m = 1;
  let b = 1;
  for (let n = 0; n < 2 * t; n++) {
    let d = S[n];
    for (let i = 1; i <= L; i++) d ^= mul(C[i] ?? 0, S[n - i]);
    if (!d) {
      m++;
      continue;
    }
    const before = C.slice();
    const k = mul(d, inv(b));
    B.forEach((v, i) => (C[i + m] = (C[i + m] ?? 0) ^ mul(k, v)));
    C = Array.from(C, (v) => v ?? 0);
    if (2 * L <= n) {
      L = n + 1 - L;
      B = before;
      b = d;
      m = 1;
    } else m++;
  }
  if (L > t) return -1;
  const wrong = [];
  for (let p = 0; p < bits.length; p++) {
    let sum = 0;
    C.forEach((c, i) => (sum ^= mul(c, EXP[(i * (N - p)) % N])));
    if (!sum) wrong.push(bits.length - 1 - p);
  }
  if (wrong.length !== L) return -1;
  for (const i of wrong) bits[i] ^= 1;
  return L;
}

// Returns { value, version, flips } or null. `value` is written the way C2PA
// soft-binding assertions hold it: the version, an asterisk, the message bits.
export function decodeTrustMark(outputs) {
  if (outputs?.length !== 100) return null;
  const packet = Array.from(outputs, (v) => (v > 0 ? 1 : 0));
  const version = parseInt(packet.slice(96).join(''), 2);
  const schema = SCHEMAS[version];
  if (!schema) return null;
  // The code covers the message padded to whole bytes.
  const pad = (8 - (schema.data % 8)) % 8;
  const word = [...packet.slice(0, schema.data), ...Array(pad).fill(0), ...packet.slice(schema.data, 96)];
  const flips = correct(word, schema.t);
  if (flips < 0 || flips > schema.flips || word.slice(schema.data, schema.data + pad).some(Boolean)) return null;
  const message = word.slice(0, schema.data);
  if (!message.includes(1)) return null;
  return { value: `${version}*${message.join('')}`, version, flips };
}

// How a variant wants its picture: side length, and whether to take the
// centered square first. Very wide or tall pictures are always squared.
export const TRUSTMARK_MODELS = [
  // P is the variant Adobe's own apps write; Q is the open library's default.
  { variant: 'P', file: 'decoder_P.onnx', bytes: 47_400_467, sha256: 'be6d7c33f8a7b376f179e75f3f7c58ff816a9ac7bb6d37fd0a729a635f624c35', side: 224, square: true },
  { variant: 'Q', file: 'decoder_Q.onnx', bytes: 47_401_222, sha256: 'ee3268f057c9dabef680e169302f5973d0589feea86189ed229a896cc3aa88df', side: 256, square: false },
];
export const TRUSTMARK_HOST = 'https://cai-watermark.adobe.net/watermarking/trustmark-models/';

export function trustMarkCrop(width, height, square) {
  if (!square && Math.max(width / height, height / width) <= 2) return { x: 0, y: 0, w: width, h: height };
  const s = Math.min(width, height);
  return { x: Math.floor((width - s) / 2), y: Math.floor((height - s) / 2), w: s, h: s };
}

// RGBA pixels to the network's input: three planes of -1 to 1.
export function trustMarkInput(rgba) {
  const n = rgba.length / 4;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = rgba[4 * i + c] / 127.5 - 1;
  return out;
}
