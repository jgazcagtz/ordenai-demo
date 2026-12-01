import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const LOCALES = [
    'en',
    'es',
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

function flattenStrings(value, prefix = '') {
    return Object.entries(value || {}).flatMap(([key, entry]) => {
        const path = prefix ? `${prefix}.${key}` : key;
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
            return flattenStrings(entry, path);
        }
        return typeof entry === 'string' ? [[path, entry]] : [];
    });
}

test('public locale copy does not disclose providers or advertise unsupported channels', async () => {
    for (const locale of LOCALES) {
        const catalog = JSON.parse(await readFile(
            new URL(`../src/locales/${locale}.json`, import.meta.url),
            'utf8'
        ));
        for (const [key, value] of flattenStrings(catalog)) {
            assert.doesNotMatch(
                value,
                /\b(?:cerebras|deepseek|openai|facebook)\b/i,
                `${locale}:${key} exposes an internal provider or unsupported channel`
            );
        }
    }
});

test('canonical marketing copy avoids unverified autonomy, volume, and availability claims', async () => {
    const catalog = JSON.parse(await readFile(
        new URL('../src/locales/en.json', import.meta.url),
        'utf8'
    ));
    const publicAuthCopy = [
        catalog.pages.login.testimonial_quote,
        catalog.pages.login.testimonial_body,
        catalog.pages.login.join_cta,
        catalog.pages.login.powered_by,
        catalog.pages.signup.testimonial_quote,
        catalog.pages.signup.testimonial_body,
        catalog.pages.signup.join_cta,
        catalog.pages.signup.powered_by,
    ].join(' ');

    assert.doesNotMatch(
        publicAuthCopy,
        /24\/7|hundreds|unlimited|instantly|autopilot|100%|without missing|autonomous/i
    );
    assert.match(catalog.pages.signup.testimonial_body, /WhatsApp/);
    assert.match(catalog.pages.signup.testimonial_body, /Telegram/);
    assert.match(catalog.pages.signup.testimonial_body, /website/);
});
