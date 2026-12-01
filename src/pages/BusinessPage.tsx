import { useEffect, type CSSProperties } from 'react';
import { Link, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, Store } from 'lucide-react';
import { getBusinessPage } from '../../shared/business-pages.js';
import { BUSINESS_ROUTES, businessAlternates } from '../../shared/businessRoutes.js';
import { businessPageSchema } from '../../shared/businessSchema.js';
import { getMarketingContent } from '../../shared/marketing-content.js';
import NotFound from './NotFound';

// This card keeps its light background in both themes. Global heading/icon
// rules must resolve against the card's palette, rather than the dark page.
const heroPalette = {
  '--text-primary': '#0f172a', '--text-secondary': '#475569', '--text-muted': '#9a3412',
  '--accent-color': '#c2410c', '--accent-hover': '#9a3412', color: '#0f172a',
} as CSSProperties;

export default function BusinessPage() {
  const { pathname } = useLocation();
  const page = getBusinessPage(pathname);
  const { i18n } = useTranslation();
  useEffect(() => {
    if (!page) return;
    void i18n.changeLanguage(page.language);
    let script = document.getElementById('ordenai-business-schema');
    if (!script) { script = document.createElement('script'); script.id = 'ordenai-business-schema'; script.setAttribute('type', 'application/ld+json'); document.head.appendChild(script); }
    script.textContent = JSON.stringify(businessPageSchema(page));
    return () => script?.remove();
  }, [page, i18n]);
  if (!page) return <NotFound />;
  const marketing = getMarketingContent(page.language); const spanish = page.language === 'es';
  return <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)]">
    <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-6">
      <Link to={marketing.path} className="text-2xl font-extrabold">Orden<span className="text-orange-600">AI</span></Link>
      <nav className="flex flex-wrap items-center gap-5" aria-label={spanish ? 'Navegación principal' : 'Main navigation'}>
        {businessAlternates(page.key).filter(route => route.language !== page.language).map(route => <Link key={route.path} to={route.path} lang={route.language} hrefLang={route.language} className="underline underline-offset-4">{route.language === 'es' ? 'Español' : 'English'}</Link>)}
        <Link to="/login" className="font-medium">{marketing.secondaryCta}</Link>
        <Link to="/signup" className="rounded-xl bg-orange-700 px-4 py-3 font-semibold text-white">{marketing.primaryCta}</Link>
      </nav>
    </header>
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-5xl px-5 pb-16 outline-none">
      <nav aria-label={spanish ? 'Ruta de navegación' : 'Breadcrumb'} className="py-6 text-sm text-[var(--text-secondary)]"><Link to={marketing.path} className="underline">OrdenAI</Link><span aria-hidden="true"> / </span><span aria-current="page">{page.label}</span></nav>
      <section data-business-hero style={heroPalette} className="rounded-3xl border border-orange-200 bg-gradient-to-br from-orange-50 to-white p-6 sm:p-12">
        <p className="mb-5 inline-flex items-center gap-2 font-semibold text-orange-800"><Store size={20} style={{ color: 'inherit' }} aria-hidden="true" />{page.label}</p>
        <h1 className="max-w-4xl text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">{page.heading}</h1>
        <p className="mt-6 max-w-3xl text-lg leading-relaxed text-[color:var(--text-secondary)]">{page.intro}</p>
        <Link to="/signup" className="mt-7 inline-flex min-h-12 items-center gap-3 rounded-xl bg-orange-700 px-5 py-3 font-semibold text-white">{marketing.primaryCta}<ArrowRight size={18} style={{ color: 'inherit' }} aria-hidden="true" /></Link>
      </section>
      <div className="mt-12 space-y-12">{page.sections.map((section, index) => <section key={section.heading} className="grid gap-5 md:grid-cols-[3rem_1fr]">
        <span aria-hidden="true" className="text-3xl font-bold text-orange-600">0{index + 1}</span><div>
          <h2 className="text-2xl font-bold">{section.heading}</h2><p className="mt-4 max-w-3xl text-lg leading-relaxed text-[var(--text-secondary)]">{section.body}</p>
          <ul className="mt-5 grid gap-3">{section.bullets.map(bullet => <li key={bullet} className="flex gap-3"><Check size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-orange-600" /><span>{bullet}</span></li>)}</ul>
        </div></section>)}</div>
      <section className="mt-14 border-t border-[var(--border-color)] pt-10" id="questions"><h2 className="text-2xl font-bold">{spanish ? 'Preguntas frecuentes' : 'Common questions'}</h2><div className="mt-5 space-y-3">{page.faqs.map(([question, answer]) => <details key={question} className="rounded-xl border border-[var(--border-color)] p-5"><summary className="cursor-pointer font-semibold">{question}</summary><p className="mt-4 leading-relaxed text-[var(--text-secondary)]">{answer}</p></details>)}</div></section>
      <section className="mt-12 rounded-2xl bg-[var(--bg-secondary)] p-6"><h2 className="text-xl font-bold">{spanish ? 'Más formas de usar OrdenAI' : 'More ways to use OrdenAI'}</h2><div className="mt-4 flex flex-wrap gap-5">{BUSINESS_ROUTES.filter(route => route.language === page.language && route.key !== page.key).map(route => <Link key={route.path} className="underline underline-offset-4" to={route.path}>{route.label}</Link>)}</div></section>
    </main>
    <footer className="mx-auto flex max-w-6xl flex-wrap justify-between gap-5 border-t border-[var(--border-color)] px-5 py-7 text-sm"><span>© OrdenAI</span><nav className="flex flex-wrap gap-5"><Link to="/privacy">{spanish ? 'Privacidad' : 'Privacy'}</Link><Link to="/terms">{spanish ? 'Términos' : 'Terms'}</Link><Link to="/security">{spanish ? 'Seguridad' : 'Security'}</Link><a href="mailto:support@ordenai.cloud">support@ordenai.cloud</a></nav></footer>
  </div>;
}
