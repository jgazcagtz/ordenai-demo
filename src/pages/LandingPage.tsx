import React, { useRef, useState, useEffect } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { getMarketingContent } from '../../shared/marketing-content.js';
import { BUSINESS_ROUTES } from '../../shared/businessRoutes.js';
import { motion, AnimatePresence, useScroll, useSpring, useMotionValue, useMotionTemplate } from 'framer-motion';
import {
  UtensilsCrossed,
  Sparkles,
  Menu,
  X,
  Check,
  Bot,
  Zap,
  Moon,
  Sun,
  Shield,
  Mail,
  Phone,
  User as UserIcon,
  Store,
  Send,
  Loader2,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  Coffee,
  Pizza,
  IceCream,
  Croissant,
  Soup,
  Wine,
  Salad,
  ShoppingBag,
} from 'lucide-react';
import LanguageSwitcher from '../components/LanguageSwitcher';
import { useTheme } from '../hooks/useTheme';
import { Button, ButtonLink } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Input, Textarea } from '../components/ui/Input';
import { submitLead } from '../services/leads';
import { EASE_OUT_EXPO } from '../components/landing/scrollFX';
import { WordReveal, Parallax, MeterFill, WorldBackdrop } from '../components/landing/cinematic';
import { HeroCinematic } from '../components/landing/HeroCinematic';
import { FeaturesRail } from '../components/landing/FeaturesRail';
import { StickyWorkflow } from '../components/landing/StickyWorkflow';
import { ZoomFinale } from '../components/landing/ZoomFinale';
import '../components/landing/landing-cinematic.css';

// ------------------ Scroll progress bar ------------------
const ScrollProgress: React.FC = () => {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 120, damping: 30, restDelta: 0.001 });
  return (
    <motion.div
      style={{ scaleX, transformOrigin: '0% 50%' }}
      className="fixed top-0 left-0 right-0 h-0.5 z-[60] bg-gradient-to-r from-orange-500 via-indigo-500 to-emerald-500"
    />
  );
};

// ------------------ Cursor spotlight (desktop, dark) ------------------
const CursorSpotlight: React.FC<{ enabled: boolean }> = ({ enabled }) => {
  const x = useMotionValue(-500);
  const y = useMotionValue(-500);
  const background = useMotionTemplate`radial-gradient(600px circle at ${x}px ${y}px, rgba(249,115,22,0.10), transparent 40%)`;

  useEffect(() => {
    if (!enabled) return;
    const media = window.matchMedia('(hover: hover) and (pointer: fine)');
    if (!media.matches) return;
    const move = (e: MouseEvent) => {
      x.set(e.clientX);
      y.set(e.clientY);
    };
    window.addEventListener('mousemove', move);
    return () => window.removeEventListener('mousemove', move);
  }, [enabled, x, y]);

  if (!enabled) return null;
  return (
    <motion.div
      aria-hidden
      className="fixed inset-0 pointer-events-none z-[5] opacity-60"
      style={{ background }}
    />
  );
};

// ------------------ Animated counter ------------------
const AnimatedCounter: React.FC<{ target: number; suffix?: string; duration?: number }> = ({
  target,
  suffix = '',
  duration = 1.6,
}) => {
  const ref = useRef<HTMLSpanElement>(null);
  const [inView, setInView] = useState(false);
  const [value, setValue] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '-80px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inView) return;
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const elapsed = (now - start) / 1000;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(Math.round(target * eased));
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [inView, target, duration]);

  return (
    <span ref={ref}>
      {value.toLocaleString()}
      {suffix}
    </span>
  );
};

// ------------------ Contact form ------------------
const ContactSection: React.FC = () => {
  const { t, i18n } = useTranslation();
  const websiteRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [restaurantName, setRestaurantName] = useState('');
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle');

  const validate = () => {
    const next: { name?: string; email?: string } = {};
    if (!name.trim()) next.name = t('landing.contact_required_field');
    if (!email.trim()) next.email = t('landing.contact_required_field');
    else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()))
      next.email = t('landing.contact_invalid_email');
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setStatus('submitting');
    try {
      await submitLead({
        name,
        email,
        phone,
        restaurantName,
        message,
        locale: i18n.language,
        website: websiteRef.current?.value || '',
      });
      setStatus('success');
      setName('');
      setEmail('');
      setPhone('');
      setRestaurantName('');
      setMessage('');
      if (websiteRef.current) websiteRef.current.value = '';
    } catch {
      console.error('Lead submission failed');
      setStatus('error');
    }
  };

  return (
    <section id="contact" className="max-w-[1400px] mx-auto px-6 md:px-12 py-16">
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '-80px' }}
        transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
        className="max-w-3xl mx-auto"
      >
        <div className="text-center mb-8">
          <Badge variant="accent" size="md" className="mb-4">
            <Mail size={14} /> {t('landing.contact_eyebrow')}
          </Badge>
          <h2 className="text-[clamp(1.75rem,4vw,2.75rem)] font-extrabold text-[color:var(--text-primary)] mb-3">
            {t('landing.contact_title')}
          </h2>
          <p className="text-base md:text-lg text-[color:var(--text-secondary)] max-w-xl mx-auto">
            {t('landing.contact_subtitle')}
          </p>
        </div>

        <div
          className="rounded-3xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] shadow-elevation-2 p-6 md:p-10"
        >
          {status === 'success' ? (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
              className="text-center py-6"
            >
              <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-500/15 mb-4">
                <Check size={28} className="text-emerald-600 dark:text-emerald-400" />
              </div>
              <h3 className="text-xl md:text-2xl font-bold text-[color:var(--text-primary)] mb-2">
                {t('landing.contact_success_title')}
              </h3>
              <p className="text-[color:var(--text-secondary)] max-w-md mx-auto">
                {t('landing.contact_success_desc')}
              </p>
            </motion.div>
          ) : (
            <form
              id="ordenai-contact-form"
              name="ordenai-contact-form"
              onSubmit={handleSubmit}
              className="grid grid-cols-1 md:grid-cols-2 gap-4"
              noValidate
            >
              <input
                ref={websiteRef}
                id="contact-website"
                name="website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                hidden
              />
              <Input
                id="contact-name"
                name="name"
                label={t('landing.contact_name')}
                placeholder={t('landing.contact_name_placeholder')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                leftIcon={<UserIcon size={16} />}
                error={errors.name}
                autoComplete="name"
                required
                disabled={status === 'submitting'}
              />
              <Input
                id="contact-email"
                name="email"
                label={t('landing.contact_email')}
                type="email"
                placeholder={t('landing.contact_email_placeholder')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                leftIcon={<Mail size={16} />}
                error={errors.email}
                autoComplete="email"
                required
                disabled={status === 'submitting'}
              />
              <Input
                id="contact-phone"
                name="phone"
                label={t('landing.contact_phone')}
                type="tel"
                inputMode="tel"
                placeholder={t('landing.contact_phone_placeholder')}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                leftIcon={<Phone size={16} />}
                autoComplete="tel"
                disabled={status === 'submitting'}
              />
              <Input
                id="contact-restaurant"
                name="restaurantName"
                label={t('landing.contact_restaurant')}
                placeholder={t('landing.contact_restaurant_placeholder')}
                value={restaurantName}
                onChange={(e) => setRestaurantName(e.target.value)}
                leftIcon={<Store size={16} />}
                autoComplete="organization"
                disabled={status === 'submitting'}
              />
              <div className="md:col-span-2">
                <Textarea
                  id="contact-message"
                  name="message"
                  label={t('landing.contact_message')}
                  placeholder={t('landing.contact_message_placeholder')}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={4}
                  maxLength={2000}
                  disabled={status === 'submitting'}
                />
              </div>
              <div className="md:col-span-2 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pt-2">
                <p className="text-xs text-[color:var(--text-muted)] max-w-sm">
                  {t('landing.contact_privacy')}
                </p>
                <Button
                  id="contact-submit"
                  type="submit"
                  variant="primary"
                  size="lg"
                  disabled={status === 'submitting'}
                  leftIcon={
                    status === 'submitting' ? (
                      <Loader2 size={18} className="animate-spin" />
                    ) : (
                      <Send size={18} />
                    )
                  }
                >
                  {status === 'submitting' ? t('landing.contact_submitting') : t('landing.contact_submit')}
                </Button>
              </div>
              {status === 'error' && (
                <div className="md:col-span-2 text-sm font-medium text-[color:var(--error-color)]">
                  {t('landing.contact_error')}
                </div>
              )}
            </form>
          )}
        </div>
      </motion.div>
    </section>
  );
};

// ------------------ Page ------------------
const LandingPage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';
  const isSpanishLanding = i18n.language.startsWith('es');
  const rtl = i18n.dir() === 'rtl';
  const navigationLabel = isSpanishLanding ? 'Navegación principal' : 'Primary navigation';
  const openMenuLabel = isSpanishLanding ? 'Abrir menú' : 'Open menu';
  const closeMenuLabel = isSpanishLanding ? 'Cerrar menú' : 'Close menu';
  const themeLabel = isDark
    ? (isSpanishLanding ? 'Usar tema claro' : 'Use light theme')
    : (isSpanishLanding ? 'Usar tema oscuro' : 'Use dark theme');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
  const numbersRef = useRef<HTMLElement | null>(null);

  const faqItems = [
    { q: 'landing.faq_1_q', a: 'landing.faq_1_a' },
    { q: 'landing.faq_2_q', a: 'landing.faq_2_a' },
    { q: 'landing.faq_3_q', a: 'landing.faq_3_a' },
    { q: 'landing.faq_4_q', a: 'landing.faq_4_a' },
  ];

  const marketingContent = getMarketingContent(i18n.language);

  // Numbers strip: each figure earns its underline as the strip scrolls past.
  const { scrollYProgress: numbersProgress } = useScroll({
    target: numbersRef,
    offset: ['start 0.85', 'start 0.35'],
  });

  useEffect(() => {
    if (!mobileMenuOpen) return;

    const previousOverflow = document.body.style.overflow;
    const trigger = mobileMenuButtonRef.current;
    const menu = mobileMenuRef.current;
    const focusable = menu?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    const first = focusable?.[0];
    const last = focusable?.[focusable.length - 1];

    document.body.style.overflow = 'hidden';
    first?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileMenuOpen(false);
        return;
      }
      if (event.key !== 'Tab' || !first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      trigger?.focus();
    };
  }, [mobileMenuOpen]);

  // Social-proof marquee icons (repeated twice for seamless loop)
  const audienceIcons = [
    { icon: UtensilsCrossed, label: t('landing.industries.restaurants') },
    { icon: Coffee, label: t('landing.industries.cafes') },
    { icon: Pizza, label: t('landing.industries.pizzerias') },
    { icon: IceCream, label: t('landing.industries.ice_cream') },
    { icon: Croissant, label: t('landing.industries.bakeries') },
    { icon: Soup, label: t('landing.industries.ramen') },
    { icon: Wine, label: t('landing.industries.wine_bars') },
    { icon: Salad, label: t('landing.industries.healthy') },
    { icon: ShoppingBag, label: t('landing.industries.food_trucks') },
  ];

  return (
    <div className="landing-page relative overflow-x-clip" style={{ minHeight: '100vh' }}>
      <ScrollProgress />
      <CursorSpotlight enabled={isDark} />
      <WorldBackdrop />

      {/* Mesh gradient background */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10 opacity-[0.55] dark:opacity-70"
        style={{ backgroundImage: 'var(--mesh-gradient)' }}
      />
      {/* Floating orbs */}
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div
          className="absolute -top-24 -left-16 w-[280px] h-[280px] sm:w-[420px] sm:h-[420px] lg:w-[520px] lg:h-[520px] rounded-full blur-[90px] lg:blur-[120px]"
          style={{ background: 'radial-gradient(circle, rgba(249,115,22,0.28), transparent 65%)' }}
        />
        <div
          className="absolute top-1/3 -right-16 w-[260px] h-[260px] sm:w-[400px] sm:h-[400px] lg:w-[480px] lg:h-[480px] rounded-full blur-[90px] lg:blur-[120px]"
          style={{ background: 'radial-gradient(circle, rgba(99,102,241,0.24), transparent 65%)' }}
        />
        <div
          className="absolute bottom-0 left-1/3 hidden sm:block w-[360px] h-[360px] lg:w-[420px] lg:h-[420px] rounded-full blur-[100px] lg:blur-[120px]"
          style={{ background: 'radial-gradient(circle, rgba(16,185,129,0.20), transparent 65%)' }}
        />
      </div>

      {/* Navigation */}
      <nav
        aria-label={navigationLabel}
        className={`fixed w-full top-0 left-0 z-50 transition-all duration-300 border-b ${
          isDark ? 'bg-black/40 border-white/10' : 'bg-white/60 border-black/5'
        } backdrop-blur-xl`}
      >
        <div className="max-w-[1400px] mx-auto flex justify-between items-center px-6 md:px-12 py-4">
          <Link to="/" className="flex min-h-11 items-center gap-3 group">
            <div>
              <UtensilsCrossed className="w-7 h-7 text-orange-500 drop-shadow-[0_0_12px_rgba(249,115,22,0.4)]" />
            </div>
            <span className="text-xl md:text-2xl font-extrabold tracking-tight bg-gradient-to-r from-orange-500 to-orange-400 bg-clip-text text-transparent">
              OrdenAI
            </span>
          </Link>

          {/* Desktop Menu */}
          <div className="hidden xl:flex gap-2 items-center desktop-menu">
            <a
              href="#features"
              className="inline-flex min-h-11 items-center px-3 py-2 text-sm font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] transition-colors"
            >
              {t('landing.nav_features', 'Features')}
            </a>
            <a
              href="#how-it-works"
              className="inline-flex min-h-11 items-center px-3 py-2 text-sm font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] transition-colors"
            >
              {t('landing.nav_how', 'How it works')}
            </a>
            <a
              href="#faq"
              className="inline-flex min-h-11 items-center px-3 py-2 text-sm font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] transition-colors"
            >
              {t('landing.nav_faq', 'FAQ')}
            </a>
            <a
              href="#contact"
              className="inline-flex min-h-11 items-center px-3 py-2 text-sm font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] transition-colors"
            >
              {t('landing.nav_contact', 'Contact')}
            </a>
            <div className="w-px h-6 bg-[color:var(--border-color)]" />
            <LanguageSwitcher />
            <button
              onClick={toggleTheme}
              className={`inline-flex h-11 w-11 items-center justify-center rounded-xl border text-[color:var(--text-primary)] transition-all duration-300 hover:scale-105 ${
                isDark ? 'bg-white/5 border-white/10 hover:bg-white/10' : 'bg-black/5 border-black/10 hover:bg-black/10'
              }`}
              aria-label={themeLabel}
            >
              {isDark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <ButtonLink to="/login" variant="ghost" size="sm" className="min-h-11">
              {t('auth.login_title')}
            </ButtonLink>
            <ButtonLink to="/signup" variant="primary" size="sm" className="min-h-11">
              {t('auth.signup_title')}
            </ButtonLink>
          </div>

          {/* Mobile Menu Button */}
          <button
            ref={mobileMenuButtonRef}
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition-all text-[color:var(--text-primary)] border-none bg-transparent xl:hidden"
            aria-label={mobileMenuOpen ? closeMenuLabel : openMenuLabel}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-navigation"
          >
            {mobileMenuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </nav>

      {/* Mobile Menu */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <>
          <motion.button
            type="button"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-30 bg-slate-950/45 xl:hidden"
            aria-label={closeMenuLabel}
            onClick={() => setMobileMenuOpen(false)}
          />
          <motion.div
            ref={mobileMenuRef}
            id="mobile-navigation"
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ type: 'spring', damping: 25, stiffness: 220 }}
            className={`fixed top-[68px] left-0 right-0 border-b p-6 z-40 flex flex-col gap-3 shadow-2xl backdrop-blur-xl ${
              isDark ? 'bg-black/90 border-white/10' : 'bg-white/95 border-black/5'
            }`}
          >
            <h2 className="sr-only" id="mobile-navigation-title">
              {navigationLabel}
            </h2>
            <div className="flex items-center gap-3 flex-wrap">
              <LanguageSwitcher />
              <button
                onClick={toggleTheme}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] text-primary"
                aria-label={themeLabel}
              >
                {isDark ? <Sun size={18} /> : <Moon size={18} />}
              </button>
            </div>
            <a
              href="#features"
              onClick={() => setMobileMenuOpen(false)}
              className="flex min-h-11 items-center py-2 text-[color:var(--text-primary)] font-semibold"
            >
              {t('landing.nav_features', 'Features')}
            </a>
            <a
              href="#how-it-works"
              onClick={() => setMobileMenuOpen(false)}
              className="flex min-h-11 items-center py-2 text-[color:var(--text-primary)] font-semibold"
            >
              {t('landing.nav_how', 'How it works')}
            </a>
            <a
              href="#faq"
              onClick={() => setMobileMenuOpen(false)}
              className="flex min-h-11 items-center py-2 text-[color:var(--text-primary)] font-semibold"
            >
              {t('landing.nav_faq', 'FAQ')}
            </a>
            <a
              href="#contact"
              onClick={() => setMobileMenuOpen(false)}
              className="flex min-h-11 items-center py-2 text-[color:var(--text-primary)] font-semibold"
            >
              {t('landing.nav_contact', 'Contact')}
            </a>
            <ButtonLink to="/login" onClick={() => setMobileMenuOpen(false)} variant="secondary" fullWidth>
              {t('auth.login_title')}
            </ButtonLink>
            <ButtonLink to="/signup" onClick={() => setMobileMenuOpen(false)} variant="primary" fullWidth>
              {t('auth.signup_title')}
            </ButtonLink>
          </motion.div>
          </>
        )}
      </AnimatePresence>

      <main id="main-content" tabIndex={-1} className="focus:outline-none">
        {/* =================== HERO =================== */}
        <HeroCinematic
          eyebrow={marketingContent.eyebrow}
          title={marketingContent.heading}
          intro={marketingContent.intro}
        />

        {/* =================== LOCAL BUSINESS =================== */}
        <section aria-labelledby="local-business-title" className="mx-auto max-w-6xl px-6 py-12">
          <WordReveal
            as="h2"
            id="local-business-title"
            text={marketingContent.featureHeading}
            className="text-3xl font-bold"
          />
          <ul className="mt-6 grid gap-5 md:grid-cols-3">
            {marketingContent.features.map((feature: string, i: number) => (
              <motion.li
                key={i}
                initial={{ opacity: 0, y: 28 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-40px' }}
                transition={{ duration: 0.55, ease: EASE_OUT_EXPO, delay: i * 0.1 }}
                className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-6 leading-relaxed"
              >
                {feature}
              </motion.li>
            ))}
          </ul>
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5, ease: EASE_OUT_EXPO, delay: 0.25 }}
            className="mt-6 flex flex-wrap gap-4"
          >
            {BUSINESS_ROUTES.filter(route => route.language === (isSpanishLanding ? 'es' : 'en')).map(route => (
              <Link
                key={route.path}
                to={route.path}
                lang={route.language}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-orange-300 px-4 py-3 font-semibold text-orange-700 dark:text-orange-300 hover:border-orange-500 hover:-translate-y-0.5 transition-all"
              >
                {route.label}
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            ))}
          </motion.div>
        </section>

        {/* =================== RESTAURANT EXPERIENCE =================== */}
        <section
          aria-labelledby="restaurant-experience-title"
          className="mx-auto grid max-w-[1400px] gap-8 px-6 py-16 md:grid-cols-2 md:items-center md:gap-14 md:px-12 md:py-24"
        >
          <Parallax distance={22} className="order-2 md:order-1">
            <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-orange-500">{marketingContent.eyebrow}</p>
            <h2 id="restaurant-experience-title" className="max-w-xl text-3xl font-extrabold tracking-tight text-[color:var(--text-primary)] sm:text-4xl">
              {marketingContent.featureHeading}
            </h2>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-[color:var(--text-secondary)]">
              {marketingContent.features[1]}
            </p>
          </Parallax>
          <Parallax distance={48} className="order-1 md:order-2">
            <div className="overflow-hidden rounded-[2rem] border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-2 shadow-elevation-2 md:p-3">
              <motion.img
                src="/landing/restaurant-experience.png"
                alt={t('landing.visual_customer_alt', { defaultValue: marketingContent.featureHeading })}
                width={1024}
                height={1536}
                loading="lazy"
                decoding="async"
                className="block aspect-[4/5] w-full rounded-[1.5rem] object-cover object-center sm:aspect-[5/6] md:aspect-[4/5]"
                initial={{ scale: 1.08 }}
                whileInView={{ scale: 1 }}
                viewport={{ once: true }}
                transition={{ duration: 1.4, ease: EASE_OUT_EXPO }}
              />
            </div>
          </Parallax>
        </section>

        {/* =================== RESTAURANT OPERATIONS =================== */}
        <section aria-labelledby="restaurant-operations-title" className="mx-auto max-w-[1400px] px-6 pb-16 md:px-12 md:pb-24">
          <Parallax distance={34}>
            <div className="relative overflow-hidden rounded-[2rem] border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-2 shadow-elevation-2 sm:p-3">
              <img
                src="/landing/restaurant-operations.png"
                alt={t('landing.visual_operations_alt', { defaultValue: marketingContent.features[2] })}
                width={1792}
                height={1024}
                loading="lazy"
                decoding="async"
                className="block aspect-[16/10] w-full rounded-[1.5rem] object-cover object-[62%] sm:aspect-[16/8] md:object-center"
              />
              <div className="absolute inset-y-2 left-2 flex max-w-[48%] items-end rounded-l-[1.5rem] bg-gradient-to-r from-black/45 via-black/15 to-transparent p-5 sm:inset-y-3 sm:left-3 sm:p-8 md:max-w-[42%] md:p-12">
                <div>
                  <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-orange-200">OrdenAI</p>
                  <h2 id="restaurant-operations-title" className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl md:text-4xl">{marketingContent.featureHeading}</h2>
                </div>
              </div>
            </div>
          </Parallax>
        </section>

        {/* =================== SOCIAL PROOF MARQUEE =================== */}
        <section
          aria-label={t('landing.target_audience')}
          className="relative py-12 md:py-16 border-y border-[color:var(--border-color)] bg-[color:var(--bg-secondary)]/50 backdrop-blur-sm overflow-hidden"
        >
          <p className="text-center text-xs font-semibold uppercase tracking-[0.2em] text-[color:var(--text-muted)] mb-6">
            {t('landing.target_audience')}
          </p>
          <div className="relative">
            <div className="absolute left-0 top-0 bottom-0 w-20 bg-gradient-to-r from-[color:var(--bg-primary)] to-transparent z-10 pointer-events-none" />
            <div className="absolute right-0 top-0 bottom-0 w-20 bg-gradient-to-l from-[color:var(--bg-primary)] to-transparent z-10 pointer-events-none" />
            <motion.div
              className="flex gap-12 whitespace-nowrap"
              animate={{ x: rtl ? ['-50%', '0%'] : ['0%', '-50%'] }}
              transition={{ duration: 30, repeat: Infinity, ease: 'linear' }}
            >
              {[...audienceIcons, ...audienceIcons].map((a, i) => {
                const Icon = a.icon;
                return (
                  <div
                    key={i}
                    className="flex items-center gap-4 text-[color:var(--text-secondary)] shrink-0"
                  >
                    <Icon size={22} className="text-orange-500" />
                    <span className="text-base font-semibold">{a.label}</span>
                  </div>
                );
              })}
            </motion.div>
          </div>
        </section>

        {/* =================== FEATURES (HORIZONTAL RAIL) =================== */}
        <FeaturesRail />

        {/* =================== NUMBERS STRIP =================== */}
        <section ref={numbersRef} className="max-w-[1400px] mx-auto px-6 md:px-12 py-16">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-80px' }}
            transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
            className="grid grid-cols-2 md:grid-cols-4 gap-6 md:gap-8 rounded-3xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-6 sm:p-8 md:p-12 shadow-elevation-2"
          >
            {[
              { target: 4, suffix: '', label: t('landing.stat_setup', 'Order sources') },
              { target: 7, suffix: '', label: t('landing.stat_always', 'Operational roles') },
              { target: 11, suffix: '', label: t('landing.stat_langs', 'Supported locales') },
              { target: 1, suffix: '', label: t('landing.stat_free', 'Unified order core') },
            ].map((s, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 10 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.08, duration: 0.4 }}
                className="text-center"
              >
                <div className="text-3xl md:text-5xl font-extrabold bg-gradient-to-br from-orange-500 to-orange-600 bg-clip-text text-transparent">
                  <AnimatedCounter target={s.target} suffix={s.suffix} />
                </div>
                <p className="mt-2 text-xs md:text-sm text-[color:var(--text-secondary)] font-medium uppercase tracking-wider">
                  {s.label}
                </p>
                <MeterFill
                  progress={numbersProgress}
                  start={0.05 + i * 0.12}
                  end={0.6 + i * 0.12}
                  className="h-1 mt-4 mx-auto w-12 bg-[color:var(--border-color)]"
                  fillClassName="bg-[image:var(--accent-gradient)]"
                  originX={rtl ? 1 : 0}
                />
              </motion.div>
            ))}
          </motion.div>
        </section>

        {/* =================== HOW IT WORKS (STICKY SCENE SWITCHER) =================== */}
        <StickyWorkflow />

        {/* =================== WHY CHOOSE =================== */}
        <section
          className="max-w-[1400px] mx-auto px-6 md:px-12 py-20"
          style={{
            background:
              'radial-gradient(circle at 50% 50%, rgba(249,115,22,0.04) 0%, transparent 70%)',
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
            className="text-center mb-12"
          >
            <h2 className="text-[clamp(2rem,5vw,3rem)] font-extrabold tracking-tight mb-3">
              {t('landing.why_title')}
            </h2>
            <p className="text-[color:var(--text-secondary)] text-base md:text-lg max-w-2xl mx-auto">
              {t('landing.why_subtitle')}
            </p>
          </motion.div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[
              { title: t('landing.benefit_1_title'), desc: t('landing.benefit_1_desc'), icon: Zap, tint: 'orange' },
              { title: t('landing.benefit_2_title'), desc: t('landing.benefit_2_desc'), icon: Sparkles, tint: 'indigo' },
              { title: t('landing.benefit_3_title'), desc: t('landing.benefit_3_desc'), icon: Bot, tint: 'emerald' },
              { title: t('landing.benefit_4_title'), desc: t('landing.benefit_4_desc'), icon: Shield, tint: 'orange' },
            ].map((b, i) => {
              const Icon = b.icon;
              const tintBg =
                b.tint === 'orange'
                  ? 'bg-orange-500/10 text-orange-500'
                  : b.tint === 'indigo'
                  ? 'bg-indigo-500/10 text-indigo-500'
                  : 'bg-emerald-500/10 text-emerald-500';
              return (
                <Parallax key={i} distance={i % 2 === 0 ? 18 : 34}>
                  <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true }}
                    transition={{ delay: i * 0.08, duration: 0.45, ease: EASE_OUT_EXPO }}
                    whileHover={{ y: -4 }}
                    className="bg-[color:var(--card-bg)] border border-[color:var(--border-color)] rounded-2xl p-6 text-center hover:border-[color:var(--accent-color)] transition-colors shadow-elevation-1 hover:shadow-elevation-3"
                  >
                    <div
                      className={`w-14 h-14 mx-auto mb-4 rounded-2xl ${tintBg} flex items-center justify-center`}
                    >
                      <Icon size={26} />
                    </div>
                    <h3 className="font-bold text-base md:text-lg mb-2 text-[color:var(--text-primary)]">
                      {b.title}
                    </h3>
                    <p className="text-sm text-[color:var(--text-secondary)] leading-relaxed">{b.desc}</p>
                  </motion.div>
                </Parallax>
              );
            })}
          </div>
        </section>

        {/* =================== FAQ =================== */}
        <section id="faq" aria-labelledby="faq-title" className="max-w-3xl mx-auto px-6 md:px-12 py-20">
          <WordReveal
            as="h2"
            id="faq-title"
            text={t('landing.faq_title')}
            className="text-center text-[clamp(2rem,5vw,3rem)] font-extrabold tracking-tight mb-10"
          />
          <div className="flex flex-col gap-4">
            {faqItems.map((item, i) => {
              const open = openFaq === i;
              return (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, y: 10 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={{ delay: i * 0.06, duration: 0.4 }}
                  className="rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] overflow-hidden"
                >
                  <button
                    onClick={() => setOpenFaq(open ? null : i)}
                    className="w-full px-6 py-5 md:px-7 md:py-6 flex items-center justify-between gap-4 text-left hover:bg-[color:var(--bg-hover)]/50 transition-colors"
                    aria-expanded={open}
                    aria-controls={`faq-answer-${i}`}
                    id={`faq-question-${i}`}
                  >
                    <span className="font-semibold text-[color:var(--text-primary)] text-base md:text-lg">
                      {t(item.q)}
                    </span>
                    <motion.span
                      animate={{ rotate: open ? 180 : 0 }}
                      transition={{ duration: 0.25, ease: EASE_OUT_EXPO }}
                      className="shrink-0 text-[color:var(--text-muted)]"
                    >
                      <ChevronDown size={20} />
                    </motion.span>
                  </button>
                  <AnimatePresence initial={false}>
                    {open && (
                      <motion.div
                        id={`faq-answer-${i}`}
                        role="region"
                        aria-labelledby={`faq-question-${i}`}
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
                        className="overflow-hidden"
                      >
                        <p className="px-6 md:px-7 pb-6 md:pb-7 pt-1 text-[color:var(--text-secondary)] leading-relaxed text-sm md:text-base">
                          {t(item.a)}
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              );
            })}
          </div>
        </section>

        {/* =================== FINALE: INFINITE ZOOM → CTA =================== */}
        <ZoomFinale />

        {/* =================== FREE SECTION =================== */}
        <section
          className="max-w-[1400px] mx-auto px-6 md:px-12 pb-20"
          style={{
            background: isDark
              ? 'linear-gradient(180deg, transparent 0%, rgba(249, 115, 22, 0.06) 50%, transparent 100%)'
              : 'linear-gradient(180deg, transparent 0%, rgba(249, 115, 22, 0.03) 50%, transparent 100%)',
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-100px' }}
            transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
            className="relative rounded-3xl p-10 md:p-14 text-center text-white max-w-4xl mx-auto overflow-hidden"
            style={{
              background: 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)',
              boxShadow: '0 25px 60px -15px rgba(249,115,22,0.45)',
            }}
          >
            <div className="absolute inset-0 opacity-20 bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.4),transparent_60%)] pointer-events-none" />
            <div className="relative z-10">
              <Badge variant="default" size="md" className="bg-white/20 text-white border-white/30 mb-5">
                <Zap size={14} /> {t('landing.free_badge')}
              </Badge>
              <h2 className="text-[clamp(1.75rem,4vw,2.75rem)] font-extrabold mb-3">
                {t('landing.free_title')}
              </h2>
              <p className="text-base md:text-lg text-white/95 mb-8 max-w-2xl mx-auto leading-relaxed">
                {t('landing.free_description')}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-8 max-w-2xl mx-auto">
                {[t('landing.free_feature_1'), t('landing.free_feature_2'), t('landing.free_feature_3'), t('landing.free_feature_4')].map(
                  (f, i) => (
                    <motion.div
                      key={i}
                      initial={{ opacity: 0, x: -10 }}
                      whileInView={{ opacity: 1, x: 0 }}
                      viewport={{ once: true }}
                      transition={{ delay: i * 0.08 }}
                      className="flex items-center gap-3 px-4 py-3 rounded-xl bg-white/15 border border-white/25 backdrop-blur-sm text-left"
                    >
                      <Check size={18} strokeWidth={3} className="shrink-0" />
                      <span className="text-sm md:text-base font-medium">{f}</span>
                    </motion.div>
                  )
                )}
              </div>
              <ButtonLink
                to="/build-agent"
                size="xl"
                variant="secondary"
                leftIcon={<Bot size={20} />}
                rightIcon={<ArrowRight size={18} />}
                className="!bg-white !text-slate-900 !border-transparent shadow-elevation-4 hover:!bg-white hover:shadow-[0_20px_40px_-10px_rgba(0,0,0,0.3)] w-full max-w-full sm:w-auto whitespace-normal text-center"
                style={{
                  backgroundImage: 'none',
                  backgroundColor: '#ffffff',
                  color: '#0f172a',
                  WebkitTextFillColor: '#0f172a',
                }}
              >
                {t('landing.cta_chatbot_builder')}
              </ButtonLink>
            </div>
          </motion.div>
        </section>

        {/* =================== CONTACT =================== */}
        <ContactSection />
      </main>

      {/* Footer */}
      <footer className="border-t border-[color:var(--border-color)] mt-10">
        <div className="max-w-[1400px] mx-auto px-6 md:px-12 py-12">
          <div className="flex flex-col md:flex-row items-center justify-between gap-6 text-sm">
            <div className="flex items-center gap-3">
              <UtensilsCrossed className="w-5 h-5 text-orange-500" />
              <span className="font-bold text-[color:var(--text-primary)]">OrdenAI</span>
              <span className="text-[color:var(--text-muted)]">· {t('landing.tagline', 'AI-powered restaurant OS')}</span>
            </div>
            <div className="flex items-center gap-5 flex-wrap justify-center">
              <a
                href="#features"
                className="text-[color:var(--text-secondary)] hover:text-[color:var(--accent-color)] transition-colors"
              >
                {t('landing.nav_features', 'Features')}
              </a>
              <a
                href="#how-it-works"
                className="text-[color:var(--text-secondary)] hover:text-[color:var(--accent-color)] transition-colors"
              >
                {t('landing.nav_how', 'How it works')}
              </a>
              <a
                href="#faq"
                className="text-[color:var(--text-secondary)] hover:text-[color:var(--accent-color)] transition-colors"
              >
                {t('landing.nav_faq', 'FAQ')}
              </a>
              <a
                href="#contact"
                className="text-[color:var(--text-secondary)] hover:text-[color:var(--accent-color)] transition-colors"
              >
                {t('landing.nav_contact', 'Contact')}
              </a>
              <Link
                to="/build-agent"
                className="inline-flex min-h-11 items-center text-[color:var(--accent-color)] font-semibold hover:underline underline-offset-4"
              >
                {t('landing.cta_start')}
              </Link>
              <Link
                to="/privacy"
                className="inline-flex min-h-11 items-center text-[color:var(--text-secondary)] hover:text-[color:var(--accent-color)]"
              >
                {isSpanishLanding ? 'Privacidad' : 'Privacy'}
              </Link>
              <Link
                to="/terms"
                className="inline-flex min-h-11 items-center text-[color:var(--text-secondary)] hover:text-[color:var(--accent-color)]"
              >
                {isSpanishLanding ? 'Términos' : 'Terms'}
              </Link>
              <Link
                to="/accessibility"
                className="inline-flex min-h-11 items-center text-[color:var(--text-secondary)] hover:text-[color:var(--accent-color)]"
              >
                {isSpanishLanding ? 'Accesibilidad' : 'Accessibility'}
              </Link>
              <Link
                to="/security"
                className="inline-flex min-h-11 items-center text-[color:var(--text-secondary)] hover:text-[color:var(--accent-color)]"
              >
                {isSpanishLanding ? 'Seguridad' : 'Security'}
              </Link>
              <Link
                to="/status"
                className="inline-flex min-h-11 items-center text-[color:var(--text-secondary)] hover:text-[color:var(--accent-color)]"
              >
                {isSpanishLanding ? 'Estado' : 'Status'}
              </Link>
            </div>
            <button
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:border-[color:var(--accent-color)] transition-colors text-xs font-semibold"
            >
              <ArrowUp size={14} /> {t('landing.back_to_top', 'Back to top')}
            </button>
          </div>
          <p className="text-center text-xs text-[color:var(--text-muted)] mt-6">
            © 2026 OrdenAI. {t('landing.rights', 'All rights reserved.')}
          </p>
        </div>
      </footer>
    </div>
  );
};

export default LandingPage;
