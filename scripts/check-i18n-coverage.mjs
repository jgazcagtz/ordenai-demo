#!/usr/bin/env node
// Validates that every locale file has the same key structure as en.json and
// rejects obvious placeholder catalogs. Key parity alone is not localization:
// a file can contain every key while still exposing the English source copy.
// Fails the process with exit 1 so this can run in CI. Use `npm run check:i18n`.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCALES_DIR = path.resolve(__dirname, '..', 'src', 'locales');
const CANONICAL = 'en.json';

function flattenKeys(obj, prefix = '') {
    const keys = [];
    for (const [k, v] of Object.entries(obj)) {
        const full = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            keys.push(...flattenKeys(v, full));
        } else {
            keys.push(full);
        }
    }
    return keys;
}

function flattenValues(obj, prefix = '') {
    const values = [];
    for (const [k, v] of Object.entries(obj)) {
        const full = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            values.push(...flattenValues(v, full));
        } else {
            values.push([full, v]);
        }
    }
    return values;
}

function interpolationTokens(value) {
    if (typeof value !== 'string') return [];
    return [...value.matchAll(/\{\{\s*[^{}]+\s*\}\}/g)]
        .map(match => match[0].replace(/\s/g, ''))
        .sort();
}

function loadJson(filePath) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

// Core UI locale files only — help-*.json are tutorial content with a
// different shape and are validated separately.
const CORE_LOCALES = new Set([
    'en.json',
    'es.json',
    'fr.json',
    'zh.json',
    'ko.json',
    'pt-BR.json',
    'de.json',
    'it.json',
    'ja.json',
    'ar.json',
    'nl.json',
]);
const files = fs.readdirSync(LOCALES_DIR).filter(f => CORE_LOCALES.has(f));
if (!files.includes(CANONICAL)) {
    console.error(`ERROR: canonical file ${CANONICAL} not found in ${LOCALES_DIR}`);
    process.exit(2);
}

const canonical = loadJson(path.join(LOCALES_DIR, CANONICAL));
const canonicalKeys = new Set(flattenKeys(canonical));
const canonicalValues = new Map(flattenValues(canonical));
const canonicalStrings = [...canonicalValues.entries()].filter(([, value]) => typeof value === 'string');
const MAX_UNCHANGED_RATIO = 0.35;

let hasErrors = false;
const report = [];

for (const file of files) {
    if (file === CANONICAL) continue;
    const lang = file.replace('.json', '');
    const data = loadJson(path.join(LOCALES_DIR, file));
    const keys = new Set(flattenKeys(data));
    const values = new Map(flattenValues(data));

    const missing = [...canonicalKeys].filter(k => !keys.has(k));
    const extra = [...keys].filter(k => !canonicalKeys.has(k));
    const unchanged = canonicalStrings
        .filter(([key, sourceValue]) => values.get(key) === sourceValue)
        .map(([key]) => key);
    const unchangedRatio = unchanged.length / canonicalStrings.length;
    const corrupted = [...values.entries()]
        .filter(([, value]) => typeof value === 'string' && (/\?{3,}/.test(value) || value.includes('\uFFFD')))
        .map(([key]) => key);
    const placeholderMismatch = canonicalStrings
        .filter(([key, sourceValue]) => {
            const translatedValue = values.get(key);
            if (typeof translatedValue !== 'string') return false;
            return interpolationTokens(sourceValue).join('|') !== interpolationTokens(translatedValue).join('|');
        })
        .map(([key]) => key);

    const status = (
        missing.length === 0
        && extra.length === 0
        && unchangedRatio <= MAX_UNCHANGED_RATIO
        && corrupted.length === 0
        && placeholderMismatch.length === 0
    ) ? 'OK' : 'FAIL';
    if (status === 'FAIL') hasErrors = true;

    report.push({
        lang,
        status,
        missing,
        extra,
        total: keys.size,
        unchanged,
        unchangedRatio,
        corrupted,
        placeholderMismatch,
    });
}

console.log(`\ni18n coverage — canonical: ${CANONICAL} (${canonicalKeys.size} keys)`);
console.log(`Editorial guard — unchanged English must be <= ${Math.round(MAX_UNCHANGED_RATIO * 100)}%, with no corrupted text or interpolation drift\n`);
for (const row of report) {
    const mark = row.status === 'OK' ? '[OK]' : '[FAIL]';
    console.log(`${mark} ${row.lang.padEnd(8)} ${row.total} keys · ${(row.unchangedRatio * 100).toFixed(1)}% unchanged`);
    if (row.missing.length) {
        console.log(`     missing (${row.missing.length}):`);
        for (const k of row.missing.slice(0, 10)) console.log(`       - ${k}`);
        if (row.missing.length > 10) console.log(`       ... and ${row.missing.length - 10} more`);
    }
    if (row.extra.length) {
        console.log(`     extra (${row.extra.length}):`);
        for (const k of row.extra.slice(0, 10)) console.log(`       + ${k}`);
        if (row.extra.length > 10) console.log(`       ... and ${row.extra.length - 10} more`);
    }
    if (row.unchangedRatio > MAX_UNCHANGED_RATIO) {
        console.log(`     untranslated source copy (${row.unchanged.length}):`);
        for (const k of row.unchanged.slice(0, 10)) console.log(`       = ${k}`);
        if (row.unchanged.length > 10) console.log(`       ... and ${row.unchanged.length - 10} more`);
    }
    if (row.corrupted.length) {
        console.log(`     corrupted text (${row.corrupted.length}):`);
        for (const k of row.corrupted.slice(0, 10)) console.log(`       ! ${k}`);
        if (row.corrupted.length > 10) console.log(`       ... and ${row.corrupted.length - 10} more`);
    }
    if (row.placeholderMismatch.length) {
        console.log(`     interpolation mismatch (${row.placeholderMismatch.length}):`);
        for (const k of row.placeholderMismatch.slice(0, 10)) console.log(`       ! ${k}`);
        if (row.placeholderMismatch.length > 10) console.log(`       ... and ${row.placeholderMismatch.length - 10} more`);
    }
}
console.log('');

process.exit(hasErrors ? 1 : 0);
