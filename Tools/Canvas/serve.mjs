#!/usr/bin/env node
// Opens the player on this computer: node Tools/Canvas/serve.mjs [port]
// It reads the stroke files and artwork straight from the app, and nothing leaves the machine.
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import http from 'node:http';
import { basename, dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), app = join(here, '../../Gallery Glow');
const types = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.css': 'text/css', '.bin': 'application/octet-stream', '.jpg': 'image/jpeg', '.json': 'application/json' };

export async function serve(port = 0, films = join(app, 'Canvases')) {
  const catalog = await readFile(join(app, 'PaintingData.swift'), 'utf8');
  const works = [...catalog.matchAll(/Painting\(title: "([^"]+)", year: (\d+), artistName: "([^"]+)", imageName: "([^"]+)"/g)]
    .map(([, title, year, artist, id]) => ({ id, title, year: +year, artist, file: id.replaceAll('/', '_') }));
  const server = http.createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, 'http://local').pathname), name = basename(path);
    try {
      if (path === '/films.json') {
        const files = new Set(await readdir(films));
        response.writeHead(200, { 'content-type': types['.json'], 'cache-control': 'no-store' });
        return response.end(JSON.stringify(works.filter(w => files.has(`Canvas_${w.file}.bin`))));
      }
      const file = path.startsWith('/films/') ? join(films, name) : path.startsWith('/art/') ? join(app, 'Artworks', name) : join(here, 'player', name || 'index.html');
      const { size } = await stat(file);
      response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'content-length': size, 'cache-control': 'no-store' });
      createReadStream(file).pipe(response);
    } catch { response.writeHead(404).end('Not found'); }
  });
  await new Promise(done => server.listen(port, '127.0.0.1', done));
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const server = await serve(Number(process.argv[2] ?? 4173));
  console.log(`Blank Canvas: http://127.0.0.1:${server.address().port}/`);
}
