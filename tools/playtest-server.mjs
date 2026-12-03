/**
 * Local playtest server for Embermarket.
 *
 * Bundles the REAL server (src/server/index.ts) with esbuild, aliasing
 * '@devvit/web/server' to the in-memory stub, then serves the built client
 * (dist/client) on :8937 and proxies /api/* to the API server on :8938.
 *
 * Usage:
 *   npm run build && node tools/playtest-server.mjs
 *   # then open http://127.0.0.1:8937/ (splash) or /game.html (game)
 * Stop with Ctrl-C.
 */
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const APP_DIR = resolve(HERE, '..');
const OUT_DIR = '/tmp/embermarket-playtest';
const API_PORT = Number(process.env.EMBERMARKET_API_PORT ?? 8938);
const WEB_PORT = Number(process.env.EMBERMARKET_WEB_PORT ?? 8937);
const CLIENT_DIR = join(APP_DIR, 'dist', 'client');

mkdirSync(OUT_DIR, { recursive: true });

const bundlePath = join(OUT_DIR, 'server.cjs');
console.log('Bundling real server with Devvit stub...');
await esbuild.build({
  entryPoints: [join(APP_DIR, 'src', 'server', 'index.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundlePath,
  logLevel: 'warning',
  plugins: [
    {
      name: 'devvit-stub',
      setup(build) {
        build.onResolve({ filter: /^@devvit\/web\/server$/ }, () => ({
          path: join(HERE, 'devvit-stub.mjs'),
        }));
      },
    },
  ],
});

console.log(`Starting API server on :${API_PORT}...`);
// Optional fake clock for representative playtests (e.g. the epoch day):
// EMBERMARKET_FAKE_DATE=2026-12-03 makes the server believe it is that day.
// With EMBERMARKET_FAKE_DATE_FILE=<path>, the server instead reads the date
// from that file on every clock read, so a playtest script can advance the
// date between scenarios (see tools/qa-playtest.mjs) without restarting.
// When both are set, the file wins and is seeded with EMBERMARKET_FAKE_DATE
// if it does not exist yet.
const fakeDate = process.env.EMBERMARKET_FAKE_DATE;
const fakeDateFile = process.env.EMBERMARKET_FAKE_DATE_FILE;
const spawnArgs = ['node'];
if (fakeDateFile !== undefined && fakeDateFile !== '') {
  if (
    fakeDate !== undefined &&
    /^\d{4}-\d{2}-\d{2}$/.test(fakeDate) &&
    !existsSync(fakeDateFile)
  ) {
    writeFileSync(fakeDateFile, `${fakeDate}\n`);
  }
  const preloadPath = join(OUT_DIR, 'fake-date-preload.mjs');
  writeFileSync(
    preloadPath,
    `import { readFileSync } from 'node:fs';
const RealDate = Date;
const file = ${JSON.stringify(fakeDateFile)};
const fakeNow = () => {
  try {
    const text = readFileSync(file, 'utf8').trim();
    if (/^\\d{4}-\\d{2}-\\d{2}$/.test(text)) {
      return new RealDate(\`\${text}T12:00:00.000Z\`).getTime();
    }
  } catch {
    // No fake date file yet — fall through to the real clock.
  }
  return RealDate.now();
};
class FakeDate extends RealDate {
  constructor(...args) {
    super(...(args.length === 0 ? [fakeNow()] : args));
  }
  static now() {
    return fakeNow();
  }
}
globalThis.Date = FakeDate;
`
  );
  spawnArgs.push('--import', preloadPath);
  console.log(`Fake clock: file ${fakeDateFile}`);
} else if (fakeDate !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(fakeDate)) {
  const preloadPath = join(OUT_DIR, 'fake-date-preload.mjs');
  writeFileSync(
    preloadPath,
    `import { readFileSync } from 'node:fs';
const RealDate = Date;
const fakeDate = ${JSON.stringify(fakeDate)};
const fakeNow = () => new RealDate(\`\${fakeDate}T12:00:00.000Z\`).getTime();
class FakeDate extends RealDate {
  constructor(...args) {
    super(...(args.length === 0 ? [fakeNow()] : args));
  }
  static now() {
    return fakeNow();
  }
}
globalThis.Date = FakeDate;
`
  );
  spawnArgs.push('--import', preloadPath);
  console.log(`Fake clock: ${fakeDate}`);
}
spawnArgs.push(bundlePath);
const api = spawn(spawnArgs[0], spawnArgs.slice(1), {
  env: { ...process.env, EMBERMARKET_API_PORT: String(API_PORT) },
  stdio: 'inherit',
});

const waitForApi = async () => {
  const deadline = Date.now() + 15000;
  for (;;) {
    try {
      const res = await fetch(`http://127.0.0.1:${API_PORT}/api/splash`);
      if (res.ok) {
        return true;
      }
    } catch {
      // Not up yet.
    }
    if (Date.now() > deadline) {
      return false;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
  }
};

const ready = await waitForApi();
if (!ready) {
  console.error('API server did not become ready in 15s');
  api.kill();
  process.exit(1);
}

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.map': 'application/json',
};

const web = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/internal/')) {
    try {
      const upstream = await fetch(
        `http://127.0.0.1:${API_PORT}${url.pathname}${url.search}`,
        {
          method: req.method,
          headers: {
            'content-type': req.headers['content-type'] ?? 'application/json',
            ...(req.headers['x-embermarket-anon'] !== undefined
              ? { 'x-embermarket-anon': req.headers['x-embermarket-anon'] }
              : {}),
          },
          body:
            req.method === 'GET' || req.method === 'HEAD'
              ? undefined
              : await new Promise((resolvePromise) => {
                  const chunks = [];
                  req.on('data', (chunk) => chunks.push(chunk));
                  req.on('end', () => resolvePromise(Buffer.concat(chunks)));
                }),
        }
      );
      res.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'application/json',
      });
      res.end(Buffer.from(await upstream.arrayBuffer()));
    } catch (error) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'error', message: String(error) }));
    }
    return;
  }
  const filePath =
    url.pathname === '/'
      ? join(CLIENT_DIR, 'splash.html')
      : join(CLIENT_DIR, decodeURIComponent(url.pathname.slice(1)));
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, {
    'content-type': MIME[extname(filePath)] ?? 'application/octet-stream',
  });
  createReadStream(filePath).pipe(res);
});

web.listen(WEB_PORT, () => {
  console.log(`Playtest ready:
  splash: http://127.0.0.1:${WEB_PORT}/
  game:   http://127.0.0.1:${WEB_PORT}/game.html
  api:    http://127.0.0.1:${API_PORT}/api/today`);
});

const shutdown = () => {
  api.kill();
  web.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
