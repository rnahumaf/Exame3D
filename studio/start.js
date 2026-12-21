import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from './server.js';

function launch(url) {
  let program, args;
  if (process.platform === 'win32') {
    for (const home of [process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]) {
      if (!home) continue;
      program = [join(home,'Microsoft/Edge/Application/msedge.exe'),join(home,'Google/Chrome/Application/chrome.exe')].find(existsSync);
      if (program) break;
    }
    args = ['--app='+url, '--window-size=1220,860'];
    if (!program) {
      program = 'explorer.exe';
      args = [url];
    }
  } else {
    program = process.platform === 'darwin' ? 'open' : 'xdg-open';
    args = [url];
  }
  const child = spawn(program,args,{detached:true,stdio:'ignore',windowsHide:false});
  child.on('error', () => console.error('Abra a janela em ' + url));
  child.unref();
}

const port = 4319;
const open = !process.argv.includes('--no-open');
try {
  const server = await serve(port);
  console.log('Exame3D · ' + server.origin + ' · Ctrl+C para encerrar');
  process.on('SIGINT',server.close);
  process.on('SIGTERM',server.close);
  if (open) launch(server.origin);
} catch (error) {
  if (error.code !== 'EADDRINUSE') throw error;
  const url = 'http://127.0.0.1:' + port;
  const status = await fetch(url+'/status',{signal:AbortSignal.timeout(1500),redirect:'error'})
    .then(response=>response.json()).catch(()=>null);
  if (status?.name !== 'Exame3D') throw Error('A porta ' + port + ' já está em uso.');
  if (open && !status.windows) launch(url);
  console.log('Exame3D já está ativo em ' + url);
}
