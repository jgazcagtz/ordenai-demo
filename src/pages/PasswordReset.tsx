import { useState, type FormEvent } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { ArrowLeft, CheckCircle2, Mail, UtensilsCrossed } from 'lucide-react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { auth, firebaseReady } from '../services/firebase';
import { Button } from '../components/ui/Button';

export default function PasswordReset() {
  const { i18n } = useTranslation();
  const isSpanish = i18n.language.startsWith('es');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;

    setLoading(true);
    setError('');
    try {
      if (!firebaseReady || !auth) {
        throw new Error('auth/unavailable');
      }
      await sendPasswordResetEmail(auth, normalizedEmail);
      setSubmitted(true);
    } catch (requestError) {
      const code = (requestError as { code?: string })?.code ?? '';
      if (code === 'auth/too-many-requests') {
        setError(
          isSpanish
            ? 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.'
            : 'Too many attempts. Wait a few minutes and try again.'
        );
      } else if (
        code === 'auth/network-request-failed' ||
        (requestError as Error)?.message === 'auth/unavailable'
      ) {
        setError(
          isSpanish
            ? 'No pudimos conectar con el servicio. Revisa tu conexión e inténtalo de nuevo.'
            : 'We could not connect to the service. Check your connection and try again.'
        );
      } else {
        // Keep the response account-enumeration safe.
        setSubmitted(true);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="auth-simple-shell focus:outline-none"
    >
      <section className="auth-simple-card" aria-labelledby="reset-title">
        <Link to="/" className="auth-simple-brand" aria-label="OrdenAI home">
          <span className="auth-simple-logo">
            <UtensilsCrossed aria-hidden="true" />
          </span>
          <span>OrdenAI</span>
        </Link>

        {submitted ? (
          <div role="status" className="auth-simple-success">
            <CheckCircle2 size={42} aria-hidden="true" />
            <h1 id="reset-title">
              {isSpanish ? 'Revisa tu correo' : 'Check your email'}
            </h1>
            <p>
              {isSpanish
                ? 'Si existe una cuenta para ese correo, recibirás un enlace seguro para restablecer tu contraseña.'
                : 'If an account exists for that email, you will receive a secure password reset link.'}
            </p>
            <Link to="/login" className="auth-simple-link">
              <ArrowLeft size={18} aria-hidden="true" />
              {isSpanish ? 'Volver a iniciar sesión' : 'Back to sign in'}
            </Link>
          </div>
        ) : (
          <>
            <div className="auth-simple-heading">
              <span className="auth-simple-icon">
                <Mail aria-hidden="true" />
              </span>
              <h1 id="reset-title">
                {isSpanish ? 'Restablece tu contraseña' : 'Reset your password'}
              </h1>
              <p>
                {isSpanish
                  ? 'Escribe el correo de tu cuenta y te enviaremos un enlace seguro.'
                  : 'Enter your account email and we will send you a secure reset link.'}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="auth-simple-form">
              {error && (
                <p role="alert" className="auth-simple-error">
                  {error}
                </p>
              )}
              <label htmlFor="reset-email">
                {isSpanish ? 'Correo electrónico' : 'Email address'}
              </label>
              <input
                id="reset-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
              <Button type="submit" fullWidth loading={loading} size="lg">
                {isSpanish ? 'Enviar enlace seguro' : 'Send secure link'}
              </Button>
            </form>

            <Link to="/login" className="auth-simple-link">
              <ArrowLeft size={18} aria-hidden="true" />
              {isSpanish ? 'Volver a iniciar sesión' : 'Back to sign in'}
            </Link>
          </>
        )}
      </section>
    </main>
  );
}
