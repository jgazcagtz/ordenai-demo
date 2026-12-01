import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const MAX_MARKETING_JS_GZIP_BYTES = 200 * 1024;
const DIST_DIR = path.resolve(process.cwd(), 'dist');
const MANIFEST_PATH = path.join(DIST_DIR, '.vite', 'manifest.json');
const MARKETING_PAGE_SOURCE = 'src/pages/LandingPage.tsx';
const PUBLIC_MENU_FORBIDDEN_AI_TOKENS = [
  /\/api\/cerebras/i,
  /\/api\/deepseek/i,
  /\bcerebras\b/i,
  /\bdeepseek\b/i,
  /VITE_AI_PROVIDER/,
  /VITE_AI_FALLBACK/,
];
const LOCALES = [
  'es',
  'en',
  'fr',
  'pt-BR',
  'de',
  'it',
  'ja',
  'ar',
  'nl',
  'ko',
  'zh',
];

const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
const manifestEntries = Object.entries(manifest);

function assertNoStaticImportCycles() {
  const states = new Map();
  const stack = [];

  function visit(key) {
    const state = states.get(key);
    if (state === 'complete') return;
    if (state === 'visiting') {
      const cycleStart = stack.indexOf(key);
      const cycleKeys = [...stack.slice(cycleStart), key];
      const cycleFiles = cycleKeys.map(
        (cycleKey) => manifest[cycleKey]?.file || cycleKey,
      );
      throw new Error(
        `Vite manifest contains a static JavaScript import cycle: ` +
        cycleFiles.join(' -> '),
      );
    }

    const entry = manifest[key];
    if (!entry) {
      throw new Error(`Vite manifest import is missing: ${key}`);
    }

    states.set(key, 'visiting');
    stack.push(key);
    for (const importedKey of entry.imports || []) {
      visit(importedKey);
    }
    stack.pop();
    states.set(key, 'complete');
  }

  for (const [key] of manifestEntries) visit(key);
}

assertNoStaticImportCycles();

function sourceKey(source) {
  const exact = manifest[source];
  if (exact) return source;
  const match = manifestEntries.find(
    ([key, entry]) => key.endsWith(source) || entry.src === source,
  );
  if (!match) {
    throw new Error(`Marketing bundle source is missing from the Vite manifest: ${source}`);
  }
  return match[0];
}

const publicMenuEntry = manifest[sourceKey('src/publicMenuEntry.tsx')];
if (publicMenuEntry.file !== 'assets/public-menu.js') {
  throw new Error(
    `Public menu entry must be emitted as assets/public-menu.js, received ${publicMenuEntry.file}`,
  );
}
const publicMenuCss = await readFile(path.join(DIST_DIR, 'assets', 'app.css'), 'utf8');
if (
  !publicMenuCss.includes('.min-h-screen') ||
  !publicMenuCss.includes('--accent-color')
) {
  throw new Error('assets/app.css does not contain the public menu design system');
}

function collectStaticJavaScript(key, files = new Set(), visited = new Set()) {
  if (visited.has(key)) return files;
  visited.add(key);

  const entry = manifest[key];
  if (!entry) {
    throw new Error(`Vite manifest import is missing: ${key}`);
  }
  if (entry.file?.endsWith('.js')) files.add(entry.file);
  for (const importedKey of entry.imports || []) {
    collectStaticJavaScript(importedKey, files, visited);
  }
  return files;
}

const publicMenuFiles = collectStaticJavaScript(
  sourceKey('src/publicMenuEntry.tsx'),
);
for (const file of publicMenuFiles) {
  const source = await readFile(path.join(DIST_DIR, file), 'utf8');
  if (PUBLIC_MENU_FORBIDDEN_AI_TOKENS.some((pattern) => pattern.test(source))) {
    throw new Error(
      `Public menu JavaScript exposes AI provider details: ${file}`,
    );
  }
}

const sharedFiles = collectStaticJavaScript(sourceKey('index.html'));
collectStaticJavaScript(sourceKey(MARKETING_PAGE_SOURCE), sharedFiles);

const compressedSizeCache = new Map();
async function compressedBytes(file) {
  const cached = compressedSizeCache.get(file);
  if (cached !== undefined) return cached;
  const source = await readFile(path.join(DIST_DIR, file));
  const bytes = gzipSync(source, { level: 9, mtime: 0 }).byteLength;
  compressedSizeCache.set(file, bytes);
  return bytes;
}

const results = [];
for (const locale of LOCALES) {
  const files = new Set(sharedFiles);
  collectStaticJavaScript(sourceKey(`src/locales/${locale}.json`), files);
  const sortedFiles = [...files].sort();
  let gzipBytes = 0;
  for (const file of sortedFiles) {
    gzipBytes += await compressedBytes(file);
  }
  results.push({ locale, files: sortedFiles, gzipBytes });
}

const worst = results.reduce((largest, current) =>
  current.gzipBytes > largest.gzipBytes ? current : largest,
);
const kib = (bytes) => (bytes / 1024).toFixed(2);

console.log(
  `Marketing JS gzip: ${worst.gzipBytes.toLocaleString('en-US')} bytes ` +
  `(${kib(worst.gzipBytes)} KiB), worst-case locale ${worst.locale}; ` +
  `limit ${MAX_MARKETING_JS_GZIP_BYTES.toLocaleString('en-US')} bytes ` +
  `(${kib(MAX_MARKETING_JS_GZIP_BYTES)} KiB).`,
);
console.log(`Marketing JS files (${worst.files.length}): ${worst.files.join(', ')}`);

if (worst.gzipBytes > MAX_MARKETING_JS_GZIP_BYTES) {
  throw new Error(
    `Initial marketing JavaScript exceeds the 200 KiB gzip budget by ` +
    `${(worst.gzipBytes - MAX_MARKETING_JS_GZIP_BYTES).toLocaleString('en-US')} bytes.`,
  );
}
