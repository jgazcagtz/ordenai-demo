import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('tenant-sensitive product and order workspaces remount when scope changes', async () => {
  const [productsPage, createOrderPage, storefront] = await Promise.all([
    read('src/pages/ProductsPage.tsx'),
    read('src/pages/CreateOrderPage.tsx'),
    read('src/components/commerce/CanonicalStorefront.tsx'),
  ]);

  assert.match(
    productsPage,
    /<ProductsPageWorkspace key=\{`\$\{orgId\}:\$\{locationId\}`\} \/>/,
  );
  assert.match(
    createOrderPage,
    /<CounterWorkspace key=\{user\?\.uid \+ ':' \+ orgId \+ ':' \+ locationId\}\/>/,
  );
  assert.match(storefront, /attempt = useRef/);
  assert.match(storefront, /idempotencyKey: pendingOrigin\?\.id \|\| attempt\.current\.key/);
});

test('public and dashboard order surfaces expose only configured fulfillment methods', async () => {
  const [publicMenu, createOrderPage, storefront] = await Promise.all([
    read('src/pages/PublicMenu.tsx'),
    read('src/pages/CreateOrderPage.tsx'),
    read('src/components/commerce/CanonicalStorefront.tsx'),
  ]);

  assert.match(publicMenu, /new Set\(catalog\.fulfillmentMethods\)/);
  assert.match(publicMenu, /dineIn: fulfillmentMethods\.has\('dine_in'\)/);
  assert.match(publicMenu, /delivery: fulfillmentMethods\.has\('delivery'\)/);
  assert.match(publicMenu, /pickup: fulfillmentMethods\.has\('pickup'\)/);

  assert.match(createOrderPage, /<CanonicalStorefront catalog=\{catalog\} counter/);
  assert.match(storefront, /catalog\.fulfillmentMethods\.map\(value =>/);
  assert.match(storefront, /if \(!cart\.length \|\| !catalog\.fulfillmentMethods\.includes\(fulfillment\)\) return/);
  assert.match(storefront, /disabled=\{busy \|\| !catalog\.fulfillmentMethods\.length\}/);
  assert.doesNotMatch(
    createOrderPage,
    /\(\['dine-in', 'delivery', 'pickup'\] as const\)\.map/,
  );
});

test('catalog locale variants are normalized and Arabic region variants render RTL', async () => {
  const [publicMenu, menuShell, storefront] = await Promise.all([
    read('src/pages/PublicMenu.tsx'),
    read('api/menu/[slug].js'),
    read('src/components/commerce/CanonicalStorefront.tsx'),
  ]);

  assert.match(publicMenu, /normalizeLocaleCode\(catalog\.locale\)/);
  assert.match(publicMenu, /defaultLanguage: catalogLanguage/);
  assert.match(publicMenu, /supportedLanguages: \[catalogLanguage\]/);
  assert.match(publicMenu, /i18n\.changeLanguage\(normalizeLocaleCode\(result\.locale\)\)/);
  assert.match(storefront, /dir=\{i18n\.language\.startsWith\('ar'\) \? 'rtl' : 'ltr'\}/);
  assert.match(
    menuShell,
    /\.toLowerCase\(\)\s*\.split\('-'\)\[0\] === 'ar'/,
  );
});

test('chat and cart controls meet minimum target and dialog accessibility contracts', async () => {
  const [chatInput, cartPanel, mobileDrawer, chatbot] = await Promise.all([
    read('src/components/chatbot-ui/ChatInput.tsx'),
    read('src/components/chatbot-ui/CartPanel.tsx'),
    read('src/components/chatbot-ui/MobileCartDrawer.tsx'),
    read('src/components/Chatbot.tsx'),
  ]);

  assert.match(chatInput, /w-11 h-11 min-w-11/);
  assert.match(chatInput, /aria-label=\{isListening \?/);
  assert.match(chatInput, /aria-label=\{t\('agents\.send'\)\}/);
  assert.doesNotMatch(chatInput, /min-w-\[40px\]/);

  assert.match(cartPanel, /const btnSize = 44/);
  assert.match(cartPanel, /chatbot\.cart_remove_item/);
  assert.match(cartPanel, /chatbot\.cart_decrease_item/);
  assert.match(cartPanel, /chatbot\.cart_increase_item/);

  assert.match(mobileDrawer, /role="dialog"/);
  assert.match(mobileDrawer, /aria-modal="true"/);
  assert.match(mobileDrawer, /event\.key === 'Escape'/);
  assert.match(mobileDrawer, /closeButtonRef\.current\?\.focus\(\)/);
  assert.match(mobileDrawer, /width: '44px'/);

  assert.match(chatbot, /minHeight: '44px'/);
  assert.match(chatbot, /aria-label=\{t\('chatbot\.cart_title'\)\}/);
  assert.match(chatbot, /setInput\(finalTranscript\)/);
  assert.doesNotMatch(chatbot, /handleSendRef\.current\(finalTranscript\)/);
});
