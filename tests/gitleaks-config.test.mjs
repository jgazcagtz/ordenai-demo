import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const configUrl = new URL('../.gitleaks.toml', import.meta.url);
const ignoreUrl = new URL('../.gitleaksignore', import.meta.url);
const enterpriseCommit = 'afc7380712dfb3eb48cdc84a75e4df064b8b2b28';

function scalar(block, field) {
    const match = block.match(new RegExp(`^\\s*${field}\\s*=\\s*"([^"]+)"\\s*$`, 'm'));
    assert.ok(match, `Missing ${field}`);
    return match[1];
}

function stringArray(block, field) {
    const lines = block.split(/\r?\n/);
    const start = lines.findIndex(line => new RegExp(`^\\s*${field}\\s*=\\s*\\[`).test(line));
    assert.notEqual(start, -1, `Missing ${field}`);

    const valueLines = [];
    for (let index = start; index < lines.length; index += 1) {
        valueLines.push(lines[index]);
        if (lines[index].trimEnd().endsWith(']')) break;
    }

    const source = valueLines.join('\n');
    const values = [];
    for (const match of source.matchAll(/'''([\s\S]*?)'''|"([^"]+)"/g)) {
        values.push(match[1] ?? match[2]);
    }
    assert.ok(values.length > 0, `Empty ${field}`);
    return values;
}

function parseAllowlists(config) {
    return config
        .split(/^\[\[rules\]\]\s*$/m)
        .slice(1)
        .flatMap(ruleSection => {
            const [ruleHeader, ...allowlistSections] = ruleSection.split(
                /^\s*\[\[rules\.allowlists\]\]\s*$/m
            );
            const rule = scalar(ruleHeader, 'id');
            return allowlistSections.map(block => ({
                rule,
                description: scalar(block, 'description'),
                condition: scalar(block, 'condition'),
                commits: stringArray(block, 'commits'),
                paths: stringArray(block, 'paths'),
                regexTarget: scalar(block, 'regexTarget'),
                regexes: stringArray(block, 'regexes'),
            }));
        });
}

test('Gitleaks exceptions equal the reviewed immutable false-positive tuples', async () => {
    const config = await readFile(configUrl, 'utf8');
    const expected = [
        {
            rule: 'generic-api-key',
            description: 'Reviewed cron authorization documentation example',
            condition: 'AND',
            commits: [enterpriseCommit],
            paths: ['^docs/PRIVACY-OPERATIONS\\.md$'],
            regexTarget: 'match',
            regexes: [
                'API\\s+rate-limit\\s+buckets,\\s*\\n\\s*order/CRM/reservation',
            ],
        },
        {
            rule: 'generic-api-key',
            description: 'Reviewed Twilio signature test fixture',
            condition: 'AND',
            commits: [enterpriseCommit],
            paths: ['^tests/channel-order-flow\\.test\\.mjs$'],
            regexTarget: 'line',
            regexes: ["^\\s*const\\s+TEST_TWILIO_AUTH_TOKEN\\s*="],
        },
        {
            rule: 'generic-api-key',
            description: 'Reviewed AI log-redaction test sentinel',
            condition: 'AND',
            commits: [enterpriseCommit],
            paths: ['^tests/ai-release-security\\.test\\.mjs$'],
            regexTarget: 'line',
            regexes: ['^\\s*const\\s+secret\\s*='],
        },
        {
            rule: 'generic-api-key',
            description: 'Reviewed order and inventory idempotency test identifiers',
            condition: 'AND',
            commits: [enterpriseCommit],
            paths: [
                '^tests/inventory-operations\\.test\\.mjs$',
                '^tests/enterprise-order-core\\.test\\.mjs$',
            ],
            regexTarget: 'line',
            regexes: ['^\\s*idempotencyKey\\s*:'],
        },
        {
            rule: 'generic-api-key',
            description: 'Reviewed release environment validation fixtures',
            condition: 'AND',
            commits: [enterpriseCommit],
            paths: ['^tests/release-operations\\.test\\.mjs$'],
            regexTarget: 'line',
            regexes: ['^\\s*(ORDENAI_CREDENTIALS_KEY|ORDENAI_DEMO_SESSION_SECRET|CRON_SECRET)\\s*:'],
        },
        {
            rule: 'generic-api-key',
            description: 'Firebase browser client configuration detected by the generic rule',
            condition: 'AND',
            commits: [
                'f37ebdfed58a4c68214fb6972395de222ea32d82',
                'bdfe1dcdf480360303a773c8e74416174d53563a',
                '3bb5ece4e85ea77480d6c90f9b976614c3b111d8',
                '1fb9947d883135e80b30400cafa1bf071899e41d',
                '4fc79d5c94948882c47bd148babb8d635879c496',
            ],
            paths: [
                '^src/services/firebase\\.ts$',
                '^src/context/AuthContext\\.tsx$',
            ],
            regexTarget: 'line',
            regexes: ['^\\s*apiKey\\s*:'],
        },
        {
            rule: 'gcp-api-key',
            description: 'Firebase browser client configuration in the legacy service module',
            condition: 'AND',
            commits: [
                'f37ebdfed58a4c68214fb6972395de222ea32d82',
                'bdfe1dcdf480360303a773c8e74416174d53563a',
                '3bb5ece4e85ea77480d6c90f9b976614c3b111d8',
                '4fc79d5c94948882c47bd148babb8d635879c496',
            ],
            paths: ['^src/services/firebase\\.ts$'],
            regexTarget: 'line',
            regexes: ['^\\s*apiKey\\s*:'],
        },
        {
            rule: 'gcp-api-key',
            description: 'Firebase browser client configuration in the legacy auth context',
            condition: 'AND',
            commits: [
                'bdfe1dcdf480360303a773c8e74416174d53563a',
                '1fb9947d883135e80b30400cafa1bf071899e41d',
            ],
            paths: ['^src/context/AuthContext\\.tsx$'],
            regexTarget: 'line',
            regexes: ['^\\s*apiKey\\s*:'],
        },
        {
            rule: 'private-key',
            description: 'Reviewed Firebase Admin private-key validation fixture',
            condition: 'AND',
            commits: [enterpriseCommit],
            paths: ['^tests/release-operations\\.test\\.mjs$'],
            regexTarget: 'line',
            regexes: ['^\\s*[\'"]-----BEGIN PRIVATE KEY-----'],
        },
    ];

    assert.match(config, /\[extend\]\s+useDefault = true/);
    assert.deepEqual(parseAllowlists(config), expected);
    assert.doesNotMatch(config, /disabledRules/);
    assert.doesNotMatch(config, /^\s*\[\[allowlists\]\]/m);
    assert.doesNotMatch(config, /(?:^|[^A-Za-z])\.?env(?:[^A-Za-z]|$)/i);
    assert.doesNotMatch(config, /legacy\/index/i);
});

test('Gitleaks fingerprint ignores contain only reviewed public capabilities', async () => {
    const ignored = (await readFile(ignoreUrl, 'utf8'))
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line && !line.startsWith('#'));

    assert.deepEqual(ignored, [
        '4fc79d5c94948882c47bd148babb8d635879c496:legacy/index.html:generic-api-key:114',
    ]);
});
