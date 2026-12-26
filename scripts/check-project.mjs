#!/usr/bin/env node
// Статический аудит проекта «Глубинный Курьер» без внешних зависимостей.
// Проверяет структуру, совместимость с архитектурным ТЗ (offline-first, без зависимостей),
// соответствие дизайн-системе Wolframium (токены, радиусы, тени) и языковому ТЗ (ru, типографика).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const abs = (p) => path.join(ROOT, p);
const exists = (p) => fs.existsSync(abs(p));
const read = (p) => fs.readFileSync(abs(p), 'utf8');

const errors = [];
const notes = [];
const fail = (file, msg) => errors.push(`${file}: ${msg}`);

/* ---------- 1. Обязательные файлы ---------- */
const REQUIRED = [
  'index.html', '404.html', 'manifest.webmanifest', 'service-worker.js', '_headers', 'robots.txt',
  'LICENSE', 'README.md',
  'assets/css/theme.css', 'assets/css/components.css',
  'assets/js/theme.js', 'assets/js/app.js',
  'assets/icons/favicon.svg', 'assets/icons/icon-192.png', 'assets/icons/icon-512.png',
  'scripts/check-project.mjs', 'scripts/visual-qa.mjs'
];
for (const file of REQUIRED) if (!exists(file)) fail(file, 'обязательный файл отсутствует');

for (const file of REQUIRED.filter((f) => /\.(json|webmanifest)$/.test(f) && exists(f))) {
  try { JSON.parse(read(file)); } catch (e) { fail(file, `некорректный JSON: ${e.message}`); }
}

/* ---------- 2. Разметка главной страницы ---------- */
if (exists('index.html')) {
  const html = read('index.html');
  if (!/<html[^>]*\slang="ru"/.test(html)) fail('index.html', 'нет lang="ru" на <html>');
  if (!/<title>[^<]+<\/title>/.test(html)) fail('index.html', 'нет заголовка <title>');
  if (!/<meta name="description" content="[^"]{20,}"/.test(html)) fail('index.html', 'нет meta description (≥20 символов)');
  if (!/<meta name="viewport"/.test(html)) fail('index.html', 'нет meta viewport');
  if (!/<link[^>]+rel="manifest"[^>]+href="manifest\.webmanifest"/.test(html)) fail('index.html', 'нет ссылки на manifest.webmanifest');
  if (!/data-theme-family="wolframium"/.test(html)) fail('index.html', 'на <html> нет data-theme-family="wolframium"');
  if (!/data-theme="(dark|light)"/.test(html)) fail('index.html', 'на <html> нет data-theme');

  // Порядок подключения стилей
  const iTheme = html.indexOf('assets/css/theme.css');
  const iComp = html.indexOf('assets/css/components.css');
  if (iTheme < 0 || iComp < 0 || iTheme > iComp) fail('index.html', 'theme.css должен подключаться раньше components.css');

  // Порядок скриптов: theme.js до app.js
  const iTh = html.indexOf('assets/js/theme.js');
  const iApp = html.indexOf('assets/js/app.js');
  if (iTh < 0 || iApp < 0 || iTh > iApp) fail('index.html', 'theme.js должен подключаться раньше app.js');

  // Политика CSP: без встроенных стилей и скриптов
  if (/\sstyle="/.test(html)) fail('index.html', 'встроенный атрибут style нарушает CSP');
  if (/<style[\s>]/.test(html)) fail('index.html', 'встроенный <style> нарушает CSP');
  if (/<script(?![^>]*\ssrc=)[^>]*>/.test(html)) fail('index.html', 'встроенный <script> нарушает CSP');
  if (/\son[a-z]+="/.test(html)) fail('index.html', 'обработчики событий в атрибутах нарушают CSP');
}

/* ---------- 3. Токены и дизайн-система ---------- */
if (exists('assets/css/theme.css')) {
  const css = read('assets/css/theme.css');
  for (const t of ['--bg', '--panel', '--text', '--line', '--accent', '--radius', '--ease', '--font']) {
    if (!css.includes(t)) fail('assets/css/theme.css', `не найден токен ${t}`);
  }
  if (!/data-theme-family="wolframium"/.test(css)) fail('assets/css/theme.css', 'нет профиля data-theme-family="wolframium"');
}

if (exists('assets/css/components.css')) {
  const css = read('assets/css/components.css');
  if (css.includes('var(--ui-')) fail('assets/css/components.css', 'остались устаревшие токены var(--ui-*)');
  // Никаких мягких теней / glow на статичных блоках (.page, .panel, .card, .topbar и т.п.)
  // Разрешены: жёсткие hairline-тени без размытия (0 0 0 Npx, 0 Npx 0) и тени модалок/оверлеев.
  for (const block of ['.page', '.panel{', '.card{', '.topbar{', '.modal', '.panel-show']) {
    const idx = css.indexOf(block);
    if (idx < 0) continue;
    const seg = css.slice(idx, css.indexOf('}', idx));
    const m = seg.match(/box-shadow:\s*([^;]+)/);
    if (!m) continue;
    const val = m[1];
    const hard = /0 0 0 \d+px/.test(val) || /0 \d+px 0 ?$/.test(val) || /0 \d+px 0 /.test(val);
    if (hard) continue;
    const nums = val.match(/-?\d+(?:\.\d+)?px/g);
    let blur = 0;
    if (nums && nums.length >= 3) blur = parseFloat(nums[2]);
    const isOverlay = /\.modal/.test(block) || /\.panel-show/.test(block);
    if (blur >= 6 && !isOverlay) fail('assets/css/components.css', `${block} содержит мягкую тень (размытие ${blur}px) — запрещено для статичных блоков`);
  }
  // Радиус статичных поверхностей: круги (50%) допустимы, прямоугольные радиусы ≤ 12px
  for (const m of css.matchAll(/border-radius:(\d+)px/g)) {
    const v = Number(m[1]);
    if (v > 12) fail('assets/css/components.css', `border-radius:${v}px превышает допустимые 12px для статичных блоков`);
  }
  // Декоративный uppercase только для структурных подписей таблиц — не для ярлыков интерфейса
  // (проверка нестрогая: предупреждение, если встречается на типичных элементах оболочки)
  for (const sel of ['.tb-title', '.panel-title h2', '.panel h3', '.card-name', '.zone-title', 'label{']) {
    const idx = css.indexOf(sel);
    if (idx >= 0) {
      const seg = css.slice(idx, css.indexOf('}', idx));
      if (/text-transform:\s*uppercase/.test(seg)) notes.push(`assets/css/components.css: возможный декоративный uppercase у ${sel} — проверьте по языковому ТЗ`);
    }
  }
}

/* ---------- 4. Логика приложения ---------- */
if (exists('assets/js/app.js')) {
  const js = read('assets/js/app.js');
  if (js.includes('var(--ui-')) fail('assets/js/app.js', 'остались устаревшие токены var(--ui-*)');
  if (/classList\.(toggle|add|remove)\(["']ui-dark["']/.test(js)) fail('assets/js/app.js', 'используется устаревший класс ui-dark вместо data-theme');
  if (!/WolframiumTheme/.test(js)) notes.push('assets/js/app.js: переключатель темы не ссылается на WolframiumTheme (проверьте)');
  // Генерация разметки документа: запрещены встроенные <script> без src и обработчики в атрибутах.
  // (Строковые упоминания "<script" в санитайзере экспорта не считаются нарушением.)
  if (/document\.(write|innerHTML|insertAdjacentHTML)\(\s*[^)]*<script(?![\s\S]*\bsrc=)/.test(js)) fail('assets/js/app.js', 'в коде внедряется встроенный <script>');
  if (/\son[a-z]+=\s*["'`]/.test(js)) fail('assets/js/app.js', 'в коде генерируются обработчики событий в атрибутах');
}

/* ---------- 5. Service worker и PWA ---------- */
if (exists('service-worker.js')) {
  const sw = read('service-worker.js');
  const cache = sw.match(/CACHE_NAME\s*=\s*'([^']+)'/);
  if (!cache) fail('service-worker.js', 'не задан CACHE_NAME');
  const list = [...sw.matchAll(/'([^']+\.(html|css|js|svg|png|webmanifest))'/g)].map((m) => m[1]);
  for (const a of list) if (!exists(a)) fail('service-worker.js', `в кэше указан отсутствующий ресурс: ${a}`);
}

if (exists('manifest.webmanifest')) {
  try {
    const man = JSON.parse(read('manifest.webmanifest'));
    if (!man.icons) fail('manifest.webmanifest', 'нет icons');
    else for (const ic of man.icons) if (ic.src && !exists(ic.src)) fail('manifest.webmanifest', `иконка отсутствует: ${ic.src}`);
  } catch (_) {}
}

/* ---------- 6. README (русский, по ТЗ) ---------- */
if (exists('README.md')) {
  const md = read('README.md');
  for (const kw of ['Глубинный Курьер', 'ВМФ', 'ASPER', 'Wolframium', 'офлайн', 'PNG', 'PDF']) {
    if (!md.includes(kw)) notes.push(`README.md: не упоминается «${kw}»`);
  }
}

/* ---------- Итог ---------- */
console.log('\nАудит проекта «Глубинный Курьер»');
console.log('─'.repeat(48));
if (errors.length) {
  console.log(`ОШИБКИ (${errors.length}):`);
  for (const e of errors) console.log('  ✗ ' + e);
}
if (notes.length) {
  console.log(`ЗАМЕЧАНИЯ (${notes.length}):`);
  for (const n of notes) console.log('  • ' + n);
}
if (!errors.length && !notes.length) console.log('  ✓ Всё в порядке.');
console.log('─'.repeat(48));
process.exit(errors.length ? 1 : 0);
