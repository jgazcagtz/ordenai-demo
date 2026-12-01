import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import leadHandler, { normalizeLeadInput } from '../api/v1/public/leads.js';
import {
  __clearTestAdmin,
  __setTestAdminDb,
} from '../api/_firebaseAdmin.js';

const read = (file) =>
  readFile(new URL(`../${file}`, import.meta.url), 'utf8');

class MemoryDocument {
  constructor(database, path) {
    this.database = database;
    this.path = path;
  }

  async get() {
    const value = this.database.documents.get(this.path);
    return {
      exists: value !== undefined,
      data: () => value,
    };
  }

  async set(value, options = {}) {
    const current = this.database.documents.get(this.path);
    this.database.documents.set(
      this.path,
      options.merge && current ? { ...current, ...value } : value,
    );
  }
}

class MemoryCollection {
  constructor(database, path) {
    this.database = database;
    this.path = path;
  }

  doc(id) {
    const documentId = id || `auto-${++this.database.autoId}`;
    return new MemoryDocument(this.database, `${this.path}/${documentId}`);
  }
}

class MemoryFirestore {
  documents = new Map();
  autoId = 0;

  collection(path) {
    return new MemoryCollection(this, path);
  }

  async runTransaction(callback) {
    const writes = [];
    const transaction = {
      get: (reference) => reference.get(),
      set: (reference, value, options) => {
        writes.push(() => reference.set(value, options));
      },
    };
    const result = await callback(transaction);
    for (const write of writes) await write();
    return result;
  }
}

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    status(value) {
      this.statusCode = value;
      return this;
    },
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
      return this;
    },
    end(value) {
      this.body = value ? JSON.parse(value) : null;
      return this;
    },
  };
}

test('lead validation accepts bounded global contact data and absorbs honeypots', () => {
  const accepted = normalizeLeadInput({
    name: ' Ada Lovelace ',
    email: ' ADA@EXAMPLE.COM ',
    phone: ' +44 20 7946 0958 ',
    restaurantName: ' Global Kitchen ',
    message: ' Multi-location pilot ',
    locale: 'pt-BR',
    source: 'landing_contact_form',
    website: '',
  });

  assert.equal(accepted.isSpam, false);
  assert.deepEqual(accepted.lead, {
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: '+44 20 7946 0958',
    restaurantName: 'Global Kitchen',
    message: 'Multi-location pilot',
    locale: 'pt-BR',
    source: 'landing_contact_form',
  });
  assert.deepEqual(
    normalizeLeadInput({ website: 'https://bot.example' }),
    { isSpam: true },
  );
  assert.throws(
    () => normalizeLeadInput({
      name: 'Ada',
      email: 'not-an-email',
      website: '',
    }),
    (error) =>
      error?.statusCode === 400 &&
      error?.code === 'invalid_lead' &&
      error?.message === 'Lead submission is invalid',
  );
  assert.throws(
    () => normalizeLeadInput({
      name: 'Ada',
      email: 'ada@example.com',
      provider: 'should-not-be-accepted',
    }),
    (error) => error?.code === 'invalid_lead',
  );
});

test('lead endpoint rate-limits before a server-timestamped write and never echoes PII', async () => {
  const database = new MemoryFirestore();
  __setTestAdminDb(database);

  try {
    const response = makeResponse();
    await leadHandler({
      method: 'POST',
      headers: {
        origin: 'https://ordenai.cloud',
        'x-forwarded-for': '203.0.113.10',
        'user-agent': 'Test Browser',
        referer: 'https://ordenai.cloud/#contact',
      },
      body: {
        name: 'Ada',
        email: 'ada@example.com',
        phone: '+44 20 7946 0958',
        restaurantName: 'Global Kitchen',
        message: 'Pilot request',
        locale: 'en',
        source: 'landing_contact_form',
        website: '',
      },
    }, response);

    assert.equal(response.statusCode, 202);
    assert.deepEqual(response.body.ok, true);
    assert.equal(response.body.accepted, true);
    assert.equal('email' in response.body, false);
    assert.equal('leadId' in response.body, false);

    const leads = [...database.documents.entries()]
      .filter(([path]) => path.startsWith('leads/'))
      .map(([, value]) => value);
    assert.equal(leads.length, 1);
    assert.equal(leads[0].email, 'ada@example.com');
    assert.equal(leads[0].userAgent, 'Test Browser');
    assert.equal(leads[0].referrer, 'https://ordenai.cloud/#contact');
    assert.equal(leads[0].schemaVersion, 1);
    assert.ok(leads[0].createdAt);
    assert.equal('website' in leads[0], false);

    const honeypotResponse = makeResponse();
    await leadHandler({
      method: 'POST',
      headers: {
        origin: 'https://ordenai.cloud',
        'x-forwarded-for': '203.0.113.11',
      },
      body: { website: 'https://bot.example' },
    }, honeypotResponse);
    assert.equal(honeypotResponse.statusCode, 202);
    assert.equal(
      [...database.documents.keys()].filter((path) => path.startsWith('leads/')).length,
      1,
    );
  } finally {
    __clearTestAdmin();
  }
});

test('public lead submission has one hardened server boundary and no client Firestore writer', async () => {
  const [client, endpoint, landing, rules] = await Promise.all([
    read('src/services/leads.ts'),
    read('api/v1/public/leads.js'),
    read('src/pages/LandingPage.tsx'),
    read('firestore.rules'),
  ]);

  assert.match(client, /fetch\(LEAD_ENDPOINT/);
  assert.match(client, /\/api\/v1\/public\/leads/);
  assert.match(client, /credentials: 'same-origin'/);
  assert.doesNotMatch(client, /firebase|firestore|addDoc|serverTimestamp/);
  assert.doesNotMatch(client, /navigator\.userAgent|document\.referrer/);

  assert.match(endpoint, /prepareEnterpriseRequest\(req, res, \{ methods: \['POST'\] \}\)/);
  assert.match(endpoint, /enforceRateLimit\(\{/);
  assert.match(endpoint, /readJsonBody\(req, \{ maxBytes: MAX_BODY_BYTES \}\)/);
  assert.match(endpoint, /FieldValue\.serverTimestamp\(\)/);
  assert.match(endpoint, /readHeader\(req, 'user-agent', 500\)/);
  assert.match(endpoint, /readHeader\(req, 'referer', 500\)/);
  assert.match(endpoint, /if \(normalized\.isSpam\)/);
  assert.doesNotMatch(endpoint, /apiKey|serviceAccount|provider/);

  assert.match(landing, /name="website"/);
  assert.match(landing, /website: websiteRef\.current\?\.value \|\| ''/);
  assert.match(
    rules,
    /match \/leads\/\{leadId\} \{\s*allow read, write: if false;\s*\}/,
  );
  assert.doesNotMatch(
    rules,
    /match \/leads\/\{leadId\} \{[\s\S]*?allow create: if/,
  );
});

test('i18n bootstraps exactly one active locale before React renders', async () => {
  const [i18n, main] = await Promise.all([
    read('src/i18n.ts'),
    read('src/main.tsx'),
  ]);

  const dynamicLocaleImports = [
    ...i18n.matchAll(/:\s*\(\)\s*=>\s*import\('\.\/locales\/([^']+)\.json'\)/g),
  ];
  const baseLocales = dynamicLocaleImports.map(match => match[1]).filter(path => !path.includes('/')).sort();
  const retailLocales = dynamicLocaleImports.map(match => match[1]).filter(path => path.startsWith('retail/')).map(path => path.slice('retail/'.length)).sort();
  assert.equal(baseLocales.length, 11);
  assert.deepEqual(retailLocales, baseLocales);
  assert.match(i18n, /Promise\.all\(\[localeLoaders\[language\]\(\), retailLocaleLoaders\[language\]\(\)\]\)/);
  assert.doesNotMatch(i18n, /import \w+JSON from '\.\/locales\//);
  assert.match(i18n, /getMarketingLocaleFromPath\(window\.location\.pathname\)/);
  assert.match(i18n, /await loadLocale\(initialLanguage\)/);
  assert.match(i18n, /partialBundledLanguages: true/);
  assert.match(i18n, /supportedLngs: DEFAULT_AGENT_LANGUAGES/);
  assert.match(main, /getMarketingLocaleFromPath\(window\.location\.pathname\)/);
  assert.match(main, /void import\('\.\/pages\/LandingPage'\)/);
  assert.match(main, /initializeI18n\(\)\.then\(renderApplication\)/);
});

test('marketing bundle budget is manifest-based and charts remain route-local', async () => {
  const [vite, packageJson, gate, ownerDashboard, publicMenuEntry] = await Promise.all([
    read('vite.config.ts'),
    read('package.json'),
    read('scripts/check-marketing-bundle.mjs'),
    read('src/pages/OwnerDashboard.tsx'),
    read('src/publicMenuEntry.tsx'),
  ]);

  const pkg = JSON.parse(packageJson);
  assert.match(vite, /manifest: true/);
  assert.doesNotMatch(vite, /id\.includes\('recharts'\)/);
  assert.match(vite, /'public-menu': fileURLToPath/);
  assert.match(vite, /'assets\/public-menu\.js'/);
  assert.match(vite, /name: 'stable-public-menu-styles'/);
  assert.match(vite, /fileName: 'assets\/app\.css'/);
  assert.match(
    ownerDashboard,
    /const DashboardHome = lazy\(\(\) => import\('\.\/DashboardHome'\)\)/,
  );
  assert.match(gate, /MAX_MARKETING_JS_GZIP_BYTES = 200 \* 1024/);
  assert.match(gate, /gzipSync\(source, \{ level: 9, mtime: 0 \}\)/);
  assert.match(gate, /assertNoStaticImportCycles\(\)/);
  assert.match(gate, /static JavaScript import cycle/);
  assert.match(gate, /collectStaticJavaScript\(sourceKey\('index\.html'\)\)/);
  assert.match(gate, /src\/pages\/LandingPage\.tsx/);
  assert.doesNotMatch(vite, /return 'vendor-i18n'/);
  assert.doesNotMatch(vite, /\bid\.includes\('react'\)/);
  assert.match(
    vite,
    /normalizedId\.includes\('\/node_modules\/i18next\/'\)[\s\S]*?return 'vendor-react'/,
  );
  assert.match(
    vite,
    /normalizedId\.includes\('\/node_modules\/react\/'\)/,
  );
  assert.doesNotMatch(
    vite,
    /normalizedId\.includes\('\/node_modules\/@sentry\/react\/'\)/,
  );
  assert.match(publicMenuEntry, /initializeI18n\(\)\.then\(mountPublicMenu\)/);
  assert.match(publicMenuEntry, /<Route path="\/menu\/:id" element=\{<PublicMenu \/>/);
  assert.match(publicMenuEntry, /container\.replaceChildren\(\)/);
  assert.equal(
    pkg.scripts.build.includes('node scripts/check-marketing-bundle.mjs'),
    true,
  );
  assert.equal(
    pkg.scripts['check:marketing-bundle'],
    'node scripts/check-marketing-bundle.mjs',
  );
});
