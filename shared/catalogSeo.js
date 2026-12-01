const COPY = {
  es: ['Catálogo', 'Menú', 'Servicios', 'Consulta el catálogo publicado de', 'Activa JavaScript para enviar una solicitud. El catálogo publicado está disponible aquí.', 'Anterior', 'Siguiente', 'Precio antes de impuestos'],
  en: ['Catalog', 'Menu', 'Services', 'View the published catalog for', 'Enable JavaScript to submit a request. The published catalog is available here.', 'Previous', 'Next', 'Price before tax'],
  fr: ['Catalogue', 'Menu', 'Services', 'Consultez le catalogue publié de', 'Activez JavaScript pour envoyer une demande. Le catalogue publié reste disponible ici.', 'Précédent', 'Suivant', 'Prix hors taxes'],
  'pt-BR': ['Catálogo', 'Cardápio', 'Serviços', 'Veja o catálogo publicado de', 'Ative o JavaScript para enviar uma solicitação. O catálogo publicado está disponível aqui.', 'Anterior', 'Próxima', 'Preço antes dos impostos'],
  de: ['Katalog', 'Speisekarte', 'Dienstleistungen', 'Veröffentlichter Katalog von', 'Aktivieren Sie JavaScript, um eine Anfrage zu senden. Der veröffentlichte Katalog bleibt hier verfügbar.', 'Zurück', 'Weiter', 'Preis vor Steuern'],
  it: ['Catalogo', 'Menu', 'Servizi', 'Consulta il catalogo pubblicato di', 'Attiva JavaScript per inviare una richiesta. Il catalogo pubblicato è disponibile qui.', 'Precedente', 'Successivo', 'Prezzo al netto delle imposte'],
  ja: ['商品カタログ', 'メニュー', 'サービス', '公開カタログ：', 'リクエストを送信するにはJavaScriptを有効にしてください。公開カタログはこちらで確認できます。', '前へ', '次へ', '税抜価格'],
  ar: ['الكتالوج', 'القائمة', 'الخدمات', 'تصفح الكتالوج المنشور لدى', 'فعّل JavaScript لإرسال طلب. الكتالوج المنشور متاح هنا.', 'السابق', 'التالي', 'السعر قبل الضريبة'],
  nl: ['Catalogus', 'Menu', 'Diensten', 'Bekijk de gepubliceerde catalogus van', 'Schakel JavaScript in om een aanvraag te versturen. De gepubliceerde catalogus is hier beschikbaar.', 'Vorige', 'Volgende', 'Prijs vóór belasting'],
  ko: ['상품 목록', '메뉴', '서비스', '공개된 상품 목록:', '요청을 보내려면 JavaScript를 켜 주세요. 공개된 상품 목록은 여기에서 볼 수 있습니다.', '이전', '다음', '세금 별도 가격'],
  zh: ['商品目录', '菜单', '服务', '查看已发布的商品目录：', '启用JavaScript即可提交请求。已发布的商品目录可在此查看。', '上一页', '下一页', '税前价格'],
};
export function buildCatalogMetadata(catalog, canonical) {
  const copy = COPY[catalog.locale] || COPY.es;
  const label = copy[catalog.businessType === 'services' ? 2 : !catalog.businessType || catalog.businessType === 'restaurant' ? 1 : 0];
  const page = /[?&]page=([1-9][0-9]*)/.exec(canonical)?.[1];
  return { title: `${catalog.location.name} | ${label}${page && Number(page) > 1 ? ` · ${page}` : ''}`, description: (catalog.location.description || `${copy[3]} ${catalog.location.name}.`).slice(0, 180),
    canonical, language: catalog.locale || 'es', direction: catalog.locale === 'ar' ? 'rtl' : 'ltr',
    label, jsRequired: copy[4], previous: copy[5], next: copy[6], priceBeforeTax: copy[7],
    image: catalog.location.logoUrl || 'https://ordenai.cloud/og-ordenai-1200x630.png' };
}
function decimalMoney(value, currency) {
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  const scale = 10 ** digits;
  return `${Math.floor(value / scale)}${digits ? `.${String(value % scale).padStart(digits, '0')}` : ''}`;
}
function gtin(barcode) {
  if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(barcode || '')) return {};
  const reversed = barcode.split('').reverse().map(Number);
  const sum = reversed.slice(1).reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - sum % 10) % 10 === reversed[0] ? { [`gtin${barcode.length}`]: barcode } : {};
}
export function catalogOpeningHours(catalog) {
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  return days.flatMap((day, index) => (Array.isArray(catalog.businessHours?.[day]) ? catalog.businessHours[day] : [])
    .filter(window => /^([01]\d|2[0-3]):[0-5]\d$/.test(window.start || '') && /^([01]\d|2[0-3]):[0-5]\d$/.test(window.end || ''))
    .map(window => ({ day: day[0].toUpperCase() + day.slice(1), label: new Intl.DateTimeFormat(catalog.locale || 'es', { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + index))), opens: window.start, closes: window.end })));
}
export function buildCatalogStructuredData(catalog, canonical) {
  const base = canonical.split('?')[0];
  const metadata = buildCatalogMetadata(catalog, canonical);
  const restaurant = !catalog.businessType || catalog.businessType === 'restaurant';
  const type = restaurant ? 'Restaurant' : catalog.businessType === 'florist' ? 'Florist' : 'Store';
  const hours = catalogOpeningHours(catalog);
  const business = { '@type': catalog.businessType === 'services' ? 'LocalBusiness' : type,
    '@id': `${base}#business`, name: catalog.location.name, url: base,
    ...(catalog.location.description ? { description: catalog.location.description } : {}),
    ...(catalog.location.phone ? { telephone: catalog.location.phone } : {}),
    ...(catalog.location.address ? { address: { '@type': 'PostalAddress', streetAddress: catalog.location.address } } : {}),
    ...(catalog.location.logoUrl ? { image: catalog.location.logoUrl } : {}),
    ...(hours.length ? { openingHoursSpecification: hours.map(window => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: `https://schema.org/${window.day}`, opens: window.opens, closes: window.closes })) } : {}),
    ...(restaurant ? { hasMenu: { '@id': `${base}#menu` } } : {}),
  };
  const offer = item => ({ '@type': 'Offer', price: decimalMoney(item.priceMinor, catalog.currency), priceCurrency: catalog.currency,
    url: `${canonical}#product-${encodeURIComponent(item.id)}`, seller: { '@id': `${base}#business` },
    priceSpecification: { '@type': 'UnitPriceSpecification', price: decimalMoney(item.priceMinor, catalog.currency),
      priceCurrency: catalog.currency, valueAddedTaxIncluded: catalog.taxMode !== 'exclusive',
      ...(item.saleUnit && item.saleUnit !== 'each' ? { referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitText: item.saleUnit } } : {}) },
    // Publication means listed, not necessarily current physical stock. Do not invent InStock.
    ...(item.stockAvailability === 'out_of_stock' || item.available === false ? { availability: 'https://schema.org/OutOfStock' } : {}),
  });
  const itemList = restaurant ? {
    '@type': 'Menu', '@id': `${base}#menu`, name: `${catalog.location.name} · ${metadata.label}`, inLanguage: catalog.locale,
    hasMenuSection: [{ '@type': 'MenuSection', name: metadata.label, hasMenuItem: catalog.items.map(item => ({
      '@type': 'MenuItem', name: item.name, ...(item.description ? { description: item.description } : {}),
      ...(item.imageUrl ? { image: item.imageUrl } : {}), offers: offer(item),
    })) }],
  } : {
    '@type': 'ItemList', '@id': `${canonical}#catalog`, name: `${catalog.location.name} · ${metadata.label}`,
    itemListElement: catalog.items.map((item, index) => ({ '@type': 'ListItem', position: index + 1,
      item: { '@type': 'Product', '@id': `${base}#product-${encodeURIComponent(item.id)}`, name: item.name,
        ...(item.description ? { description: item.description } : {}), ...(item.imageUrl ? { image: item.imageUrl } : {}),
        ...(item.sku ? { sku: item.sku } : {}), ...gtin(item.barcode),
        ...(item.brand ? { brand: { '@type': 'Brand', name: item.brand } } : {}),
        ...(item.packLabel ? { size: item.packLabel } : {}), offers: offer(item),
      },
    })),
  };
  return { '@context': 'https://schema.org', '@graph': [business,
    { '@type': 'WebPage', '@id': `${canonical}#page`, name: metadata.title, description: metadata.description, url: canonical,
      inLanguage: catalog.locale, about: { '@id': `${base}#business` } },
    ...(catalog.businessType === 'services' ? [] : [itemList]),
  ] };
}
