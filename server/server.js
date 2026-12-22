#!/usr/bin/env node
// Dust game server: serves the browser client and runs the lobbies.
//
//   node server/server.js [--port 8080] [--localhost | --lan | --host <addr>] [--unlock-all]
//
// By default it listens on every interface (0.0.0.0), so with a port forward
// on your router friends can join over the internet. --lan binds to your LAN
// address only, --localhost to this machine only. If the port is taken it
// tries the next one up. Works on Linux (incl. Raspberry Pi), macOS, Windows.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { LobbyHub } from './lobby.js';
import { GAME_NAME } from '../shared/modes.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const o = { port: Number(process.env.PORT) || 8080, bind: 'internet', host: null, tries: 50 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { const v = argv[++i]; if (v === undefined) { console.error(`${a} needs a value`); process.exit(2); } return v; };
    if (a === '--port' || a === '-p') o.port = Number(val());
    else if (a.startsWith('--port=')) o.port = Number(a.slice(7));
    else if (a === '--localhost' || a === '--local') o.bind = 'localhost';
    else if (a === '--lan') o.bind = 'lan';
    else if (a === '--internet' || a === '--public') o.bind = 'internet';
    else if (a === '--host') { o.bind = 'custom'; o.host = val(); }
    else if (a === '--unlock-all') o.unlockAll = true;
    else if (a === '--port-tries') o.tries = Number(val());
    else if (a === '--help' || a === '-h') {
      console.log(`${GAME_NAME} server\n\n  --port, -p <n>   port to try first (default 8080, or $PORT)\n  --localhost      only this computer can connect\n  --lan            only your local network can connect\n  --internet       every interface, for port-forwarded online play (default)\n  --host <addr>    bind to a specific address\n  --port-tries <n> how many ports to try upward if busy (default 50)\n  --unlock-all     every car, track and paint is free for everyone`);
      process.exit(0);
    } else { console.error(`Unknown option ${a} (try --help)`); process.exit(2); }
  }
  if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) { console.error('Port must be 1-65535'); process.exit(2); }
  return o;
}

function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address });
    }
  }
  // prefer private ranges
  const priv = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  out.sort((a, b) => Number(priv(b.address)) - Number(priv(a.address)));
  return out;
}

function bindAddress(o) {
  if (o.bind === 'localhost') return '127.0.0.1';
  if (o.bind === 'custom') return o.host;
  if (o.bind === 'lan') {
    const lan = lanAddresses()[0];
    if (!lan) { console.warn('No LAN address found; falling back to localhost.'); return '127.0.0.1'; }
    return lan.address;
  }
  return '0.0.0.0';
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };

// URL prefix -> directory on disk
const MOUNTS = [
  ['/shared/', path.join(ROOT, 'shared')],
  ['/vendor/three/', path.join(ROOT, 'node_modules', 'three', 'build')],
  ['/vendor/three-addons/', path.join(ROOT, 'node_modules', 'three', 'examples', 'jsm')],
  ['/', path.join(ROOT, 'client')],
];

function serveStatic(req, res, hub) {
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400).end(); return; }
  let p;
  try { p = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end(); return; }
  if (p === '/api/status') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(hub.status()));
    return;
  }
  if (p === '/api/laps') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(hub.lapBoard));
    return;
  }
  if (p === '/' || p.startsWith('/lobby/')) p = '/index.html';
  for (const [prefix, dir] of MOUNTS) {
    if (!p.startsWith(prefix)) continue;
    const file = path.normalize(path.join(dir, p.slice(prefix.length)));
    if (!file.startsWith(dir)) break; // no escaping the mount
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      fs.createReadStream(file).pipe(res);
    });
    return;
  }
  res.writeHead(404).end();
}

function listen(server, port, host, triesLeft) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      if ((err.code === 'EADDRINUSE' || err.code === 'EACCES') && triesLeft > 0) {
        console.log(`Port ${port} is ${err.code === 'EACCES' ? 'not allowed' : 'busy'}, trying ${port + 1}...`);
        resolve(listen(server, port + 1, host, triesLeft - 1));
      } else reject(err);
    };
    const onListening = () => { server.off('error', onError); resolve(port); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const hub = new LobbyHub({ dataDir: path.join(ROOT, 'data'), unlockAll: !!opts.unlockAll });
  const server = http.createServer((req, res) => serveStatic(req, res, hub));
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
  wss.on('connection', (ws, req) => hub.connect(ws, req));
  wss.on('error', () => {}); // listen errors are handled (and retried) below
  const host = bindAddress(opts);
  const port = await listen(server, opts.port, host, opts.tries);
  console.log(`\n  ${GAME_NAME} is running.\n`);
  if (host === '0.0.0.0' || host === '127.0.0.1') console.log(`  This computer:   http://localhost:${port}/`);
  if (host === '0.0.0.0') {
    for (const a of lanAddresses()) console.log(`  Local network:   http://${a.address}:${port}/   (${a.name})`);
    console.log(`  Internet:        forward TCP port ${port} on your router to this machine, then share http://<your-public-ip>:${port}/`);
  } else if (host !== '127.0.0.1') {
    console.log(`  Local network:   http://${host}:${port}/`);
  }
  console.log(`\n  Mode: ${opts.bind === 'internet' ? 'all interfaces (internet-ready)' : opts.bind}. Ctrl+C to stop.\n`);
  const shutdown = () => { console.log('\nShutting down.'); hub.close(); server.close(); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => { console.error(e); process.exit(1); });
