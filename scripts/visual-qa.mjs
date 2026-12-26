#!/usr/bin/env node
// Визуальный контроль «Глубинный Курьер» без внешних зависимостей (Node.js 18+).
// Поднимает локальный статический сервер и, если найден Chrome/Chromium, делает скриншоты
// на нескольких ширинах и проверяет отсутствие ошибок загрузки в консоли.
// Если браузер недоступен — пропускает скриншоты и завершается успешно (для CI без GUI).
//
// Использование:
//   node scripts/visual-qa.mjs                  полный прогон, скриншоты в qa/
//   node scripts/visual-qa.mjs --no-shots       без сохранения скриншотов
//   CHROME_BIN=/путь/к/chrome node scripts/visual-qa.mjs

import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const SHOTS = !args.has('--no-shots');
const OUT = path.join(ROOT, 'qa');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8'
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost');
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.join(ROOT, path.normalize(rel));
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Не найдено');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function findChrome() {
  const candidates = [
    process.env.CHROME_BIN,
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/opt/google/chrome/chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
  ].filter(Boolean);
  return candidates.find((c) => fs.existsSync(c));
}

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'narrow', width: 720, height: 900 },
  { name: 'mobile', width: 390, height: 844 }
];

const problems = [];
const notes = [];

async function run() {
  const { server, port } = await startServer();
  const base = `http://127.0.0.1:${port}/index.html`;
  console.log(`Сервер: ${base}`);

  const chrome = findChrome();
  if (!chrome || !SHOTS) {
    notes.push(chrome ? 'скриншоты отключены флагом --no-shots' : 'Chrome/Chromium не найден — скриншоты пропущены (проверьте вручную в браузере)');
  } else {
    if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
    for (const vp of VIEWPORTS) {
      const shot = path.join(OUT, `midaus-${vp.name}.png`);
      const r = spawnSync(chrome, [
        '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
        `--window-size=${vp.width},${vp.height}`, `--default-viewport-size=${vp.width},${vp.height}`,
        '--virtual-time-budget=5000', '--enable-logging=stderr', '--v=1',
        `--screenshot=${shot}`, base
      ], { encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: os.tmpdir() } });
      const log = (r.stdout || '') + (r.stderr || '');
      if (fs.existsSync(shot)) console.log(`  ✓ скриншот ${vp.name} → ${path.relative(ROOT, shot)}`);
      else problems.push(`не удалось сделать скриншот ${vp.name}`);
      // Ищем ошибки в логе браузера
      for (const line of log.split('\n')) {
        if (/ERROR:|Uncaught|Failed to load resource/.test(line) && !/favicon/.test(line)) {
          problems.push(`[${vp.name}] ${line.trim().slice(0, 160)}`);
        }
      }
    }
  }

  // Проверка доступности главной страницы и наличия ключевых узлов
  await new Promise((resolve) => {
    http.get(base, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        if (res.statusCode !== 200) problems.push(`главная страница вернула ${res.statusCode}`);
        for (const id of ['paper', 'panelBody', 'tabs', 'stage']) {
          if (!body.includes(`id="${id}"`)) problems.push(`в разметке нет обязательного узла #${id}`);
        }
        resolve();
      });
    }).on('error', (e) => { problems.push('ошибка запроса: ' + e.message); resolve(); });
  });

  server.close();

  console.log('\nВизуальный контроль «Глубинный Курьер»');
  console.log('─'.repeat(48));
  if (problems.length) { console.log(`ПРОБЛЕМЫ (${problems.length}):`); problems.forEach((p) => console.log('  ✗ ' + p)); }
  notes.forEach((n) => console.log('  • ' + n));
  if (!problems.length) console.log('  ✓ Базовые проверки пройдены.');
  console.log('─'.repeat(48));
  process.exit(problems.length ? 1 : 0);
}

run();
