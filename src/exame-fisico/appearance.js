import { clamp, smooth } from '../manobras-vestibulares/math.js';

export const ADULT = Object.freeze({
  id: 'adult-male-light', body: 'hm08-adult', hair: 'short', eyes: 'base', nose: 'base',
  clothes: Object.freeze(['shirt', 'trousers', 'sneakers']),
});
const uniforms = {
  patient: { shirt: '#4d7ca4', trousers: '#354861', sneakers: '#788b98' },
  examiner: { shirt: '#208984', trousers: '#236665', sneakers: '#486465' },
};

export function wardrobe(role, colors = {}) {
  if (!Object.hasOwn(uniforms, role)) throw Error('Papel desconhecido');
  if (!colors || typeof colors !== 'object' || Array.isArray(colors)) throw Error('Cores inválidas');
  const rgb = {};
  for (const [piece, color] of Object.entries({ ...uniforms[role], ...colors })) {
    if (!ADULT.clothes.includes(piece) || typeof color !== 'string' || !/^#[a-f\d]{6}$/i.test(color)) {
      throw Error('Peça ou cor inválida em ' + piece);
    }
    rgb[piece] = color.slice(1).match(/../g).map(x => parseInt(x, 16));
  }
  return { shirt: rgb.shirt, scrub_top: rgb.shirt, shorts: rgb.trousers,
    scrub_pants: rgb.trousers, shoe_upper: rgb.sneakers };
}

// Apply one continuous change of proportions to scalp, face and hair. The
// shader still samples the original bind coordinates in model.detail.
export function eyeOffset(bind) {
  return [-.036 * bind[0], -.008, .013 - .05 * (bind[2] + .01)];
}

export function shapeHead({ positions, materials, tints }, names) {
  const ramp = (a, b, t) => smooth(clamp((t - a) / (b - a), 0, 1));
  for (let i = 0, v = 0; i < materials.length; i++, v += 3) {
    const x = positions[v], y = positions[v + 1], z = positions[v + 2], kind = names[materials[i]];
    if (y < .535 || Math.abs(x) > .14 || !['hair', 'skin', 'eyes'].includes(kind)) continue;
    const high = ramp(.555, .672, y), crown = ramp(.741, .857, y);
    positions[v] *= 1 - .036 * high - .028 * crown;
    positions[v + 1] -= .008 * high + .020 * crown;
    positions[v + 2] += high * (.013 - .05 * (z + .01)) - .004 * crown;
    if (kind === 'hair' && y > .744) {
      positions[v + 1] += crown * .0025 * Math.sin(41 * x + 9 * z);
      const fade = ramp(.787, .736, y) * ramp(.03, .081, Math.abs(x));
      for (let k = 0; k < 3; k++) tints[i * 4 + k] = Math.min(255, tints[i * 4 + k] * (1 + .65 * fade));
    }
  }
}
