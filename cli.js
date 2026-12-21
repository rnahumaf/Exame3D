#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { exportGLB, generate, specification } from './src/index.js';

try {
  const [command, file] = process.argv.slice(2);
  if (command === 'describe') {
    console.log(JSON.stringify(specification));
  } else {
    if (!['validate', 'export'].includes(command) || (command === 'export' && !file?.endsWith('.glb'))) {
      throw Error('Use exame3d describe, validate ou export arquivo.glb');
    }
    let input = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) input += chunk;
    const request = JSON.parse(input);
    const bytes = await readFile(new URL('./src/exame-fisico/manequim.glb', import.meta.url));
    const scene = await generate(request, bytes);
    const glb = exportGLB(scene);
    if (command === 'export') await writeFile(file, glb, {flag: 'wx'});
    console.log(JSON.stringify({ok: true, bytes: glb.length, file, landmarks: scene.landmarks ?? scene.points}));
  }
} catch (error) {
  console.error(JSON.stringify({ok: false, error: error.message, details: error.details}));
  process.exitCode = 1;
}
