import { PUBLIC_ORIGIN } from './marketing-content.js';
export function businessPageSchema(page) {
  const url = `${PUBLIC_ORIGIN}${page.path}`;
  return { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', '@id': `${url}#page`, url, name: page.title, description: page.description,
      inLanguage: page.language, isPartOf: { '@id': `${PUBLIC_ORIGIN}/#website` },
      about: { '@id': `${PUBLIC_ORIGIN}/#software` }, breadcrumb: { '@id': `${url}#breadcrumb` } },
    { '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`, itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'OrdenAI', item: `${PUBLIC_ORIGIN}${page.language === 'es' ? '/' : '/en'}` },
      { '@type': 'ListItem', position: 2, name: page.label, item: url },
    ] },
    { '@type': 'FAQPage', '@id': `${url}#questions`, inLanguage: page.language, mainEntity: page.faqs.map(([question, answer]) => ({
      '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer },
    })) },
  ] };
}
