import { createServer } from 'node:http';
import { watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const types = {'.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8', '.glb':'model/gltf-binary'};
const files = /^(?:studio\/(?:index\.html|studio\.css|(?:app|render|worker|body|poses|scene)\.js)|src\/(?:[\w-]+\/)*[\w-]+\.(?:js|glb))$/;
const revisionPath = /^rev\/[a-f\d-]+\//;

export async function serve(port = 4319, base = root) {
  const clients = new Set(), watchers = [];
  let timer, revision = randomUUID(), origin;
  const event = kind => 'data: ' + JSON.stringify({revision, kind}) + '\n\n';
  const server = createServer(async (req, res) => {
    const end = status => {res.writeHead(status);res.end();};
    if (req.headers.host !== new URL(origin).host ||
        (req.headers.origin && req.headers.origin !== origin)) return end(403);
    if (!['GET','HEAD'].includes(req.method)) return end(405);
    const path = req.url.split('?')[0];
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'");
    if (path === '/events') {
      res.writeHead(200, {'Content-Type':'text/event-stream'});
      clients.add(res);
      res.on('close', () => clients.delete(res));
      return res.write('retry: 800\n' + event('connect'));
    }
    if (path === '/status') {
      res.setHeader('Content-Type','application/json');
      return res.end(JSON.stringify({name:'Exame3D',revision,windows:clients.size}));
    }
    if (path === '/') {
      res.writeHead(302, {Location:'/studio/index.html'});
      return res.end();
    }
    const file = path.slice(1).replace(revisionPath,'');
    if (!files.test(file)) return end(404);
    try {
      const body = await readFile(join(base,file));
      res.writeHead(200, {'Content-Type':types[extname(file)],'Content-Length':body.length});
      res.end(body);
    } catch {end(404);}
  });
  await new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(port,'127.0.0.1',resolve);
  });
  origin = 'http://127.0.0.1:' + server.address().port;
  let layout = false;
  function schedule(path) {
    if (!files.test(path)) return;
    layout ||= /studio\/(?:app\.js|render\.js|index\.html|studio\.css)$/.test(path);
    clearTimeout(timer);
    timer = setTimeout(() => {
      revision = randomUUID();
      for (const client of clients) client.write(event(layout ? 'layout' : 'model'));
      layout = false;
    }, 125);
  }
  for (const dir of ['studio','src','src/exame-fisico','src/manobras-vestibulares']) {
    watchers.push(watch(join(base,dir), (_,file) => {
      if (file) schedule(dir + '/' + file);
    }));
  }
  const keep = setInterval(() => {for (const client of clients) client.write(': alive\n\n');}, 15000);
  return {
    origin,
    close() {
      clearTimeout(timer);
      clearInterval(keep);
      for (const watcher of watchers) watcher.close();
      for (const client of clients) client.end();
      server.close();
      server.closeAllConnections();
    },
  };
}
