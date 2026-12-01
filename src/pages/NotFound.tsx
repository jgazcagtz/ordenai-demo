import { ArrowLeft, SearchX, UtensilsCrossed } from 'lucide-react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

export default function NotFound() {
  const { i18n } = useTranslation();
  const isSpanish = i18n.language.startsWith('es');

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="not-found-shell focus:outline-none"
    >
      <Link to="/" className="auth-simple-brand" aria-label="OrdenAI home">
        <span className="auth-simple-logo">
          <UtensilsCrossed aria-hidden="true" />
        </span>
        <span>OrdenAI</span>
      </Link>
      <SearchX size={64} aria-hidden="true" />
      <p className="not-found-code">404</p>
      <h1>{isSpanish ? 'Esta página no existe' : 'This page does not exist'}</h1>
      <p>
        {isSpanish
          ? 'El enlace puede estar incompleto o la página pudo cambiar de dirección.'
          : 'The link may be incomplete or the page may have moved.'}
      </p>
      <Link to="/" className="auth-simple-link auth-simple-link-primary">
        <ArrowLeft size={18} aria-hidden="true" />
        {isSpanish ? 'Volver a OrdenAI' : 'Back to OrdenAI'}
      </Link>
    </main>
  );
}
