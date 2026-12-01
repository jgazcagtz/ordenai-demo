import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';
import { motion } from 'framer-motion';
import { UtensilsCrossed, Eye, EyeOff, AlertCircle, Quote, Bot } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
    TotpMultiFactorGenerator,
    getMultiFactorResolver,
    type MultiFactorError,
    type MultiFactorResolver,
} from 'firebase/auth';
import { auth } from '../services/firebase';

const Login = () => {
    const { t } = useTranslation();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [mfaResolver, setMfaResolver] = useState<MultiFactorResolver | null>(null);
    const [mfaCode, setMfaCode] = useState('');
    const { signIn } = useAuth();
    const navigate = useNavigate();

    const { theme } = useTheme();
    const isDark = theme === 'dark';

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (mfaResolver) {
            if (!/^\d{6}$/.test(mfaCode)) {
                setError(t('auth.mfa_code_invalid', 'Enter the six-digit code from your authenticator app.'));
                return;
            }
            try {
                setError('');
                setLoading(true);
                const hint = mfaResolver.hints.find(
                    (candidate) =>
                        candidate.factorId === TotpMultiFactorGenerator.FACTOR_ID
                );
                if (!hint) {
                    throw new Error('No supported authenticator factor is enrolled.');
                }
                const assertion = TotpMultiFactorGenerator.assertionForSignIn(
                    hint.uid,
                    mfaCode
                );
                await mfaResolver.resolveSignIn(assertion);
                navigate('/owner');
            } catch (mfaError) {
                const code = (mfaError as { code?: string })?.code || '';
                setError(
                    code === 'auth/invalid-verification-code'
                        ? t('auth.mfa_code_expired', 'That code is invalid or expired.')
                        : mfaError instanceof Error
                            ? mfaError.message
                            : t('auth.login_error')
                );
            } finally {
                setLoading(false);
            }
            return;
        }
        const trimmedEmail = email.trim();
        if (!trimmedEmail || !password) {
            setError(t('auth.login_invalid_credentials', 'Invalid email or password.'));
            return;
        }
        try {
            setError('');
            setLoading(true);
            await signIn(trimmedEmail, password);
            navigate('/owner');
        } catch (err: unknown) {
            console.error(err);
            const code = (err as { code?: string })?.code || '';
            if (code === 'auth/multi-factor-auth-required') {
                setMfaResolver(
                    getMultiFactorResolver(auth, err as MultiFactorError)
                );
                setPassword('');
                setError('');
            } else if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
                setError(t('auth.login_invalid_credentials', 'Invalid email or password.'));
            } else if (code === 'auth/too-many-requests') {
                setError(t('auth.login_too_many', 'Too many attempts. Please try again later.'));
            } else if (code === 'auth/network-request-failed') {
                setError(t('auth.login_network', 'Network error. Check your connection and try again.'));
            } else {
                setError(t('auth.login_error'));
            }
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className={`min-h-screen flex ${isDark ? 'bg-[#0a0f1e]' : 'bg-slate-50'}`}>
            
            {/* Left Box: Authentication Form */}
            <main
                id="main-content"
                tabIndex={-1}
                className="w-full lg:w-[45%] xl:w-[40%] flex flex-col justify-center px-6 sm:px-12 relative z-10 focus:outline-none"
            >
                {/* Mobile Background Blob - Hidden on large screens because the right side handles visuals */}
                <div className="absolute inset-0 overflow-hidden lg:hidden pointer-events-none -z-10">
                    <div className="absolute -top-1/2 -left-1/2 w-full h-full bg-orange-500 opacity-10 rounded-full blur-[100px]" />
                </div>

                <div className="w-full max-w-md mx-auto">
                    {/* Header */}
                    <div className="text-center lg:text-left mb-10">
                        <motion.div
                            initial={{ scale: 0, rotate: -180 }}
                            animate={{ scale: 1, rotate: 0 }}
                            transition={{ type: "spring", stiffness: 260, damping: 20 }}
                            className="w-16 h-16 rounded-2xl mx-auto lg:mx-0 flex items-center justify-center bg-gradient-to-br from-orange-400 to-orange-600 shadow-lg shadow-orange-500/30 mb-6"
                        >
                            <UtensilsCrossed className="w-8 h-8 text-white" />
                        </motion.div>
                        <motion.h1
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.1 }}
                            className="text-3xl md:text-4xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-orange-500 to-orange-600 dark:from-slate-100 dark:to-slate-300 mb-3"
                        >
                            {t('auth.login_welcome')}
                        </motion.h1>
                        <motion.p
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            transition={{ delay: 0.2 }}
                            className="text-slate-600 dark:text-slate-400 text-sm md:text-base font-medium"
                        >
                            {t('auth.login_subtitle')}
                        </motion.p>
                    </div>

                    {/* Form Panel */}
                    <motion.div
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.3 }}
                        className={`bento-card p-8 sm:p-10 premium-glass`}
                    >
                        <form className="flex flex-col gap-5" onSubmit={handleSubmit}>
                            {error && (
                                <motion.div
                                    initial={{ opacity: 0, scale: 0.95 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/30 text-red-600 dark:text-red-400 px-4 py-3 rounded-xl text-sm flex items-start gap-2"
                                    role="alert"
                                >
                                    <AlertCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />
                                    <span>{error}</span>
                                </motion.div>
                            )}

                            <div className="relative group">
                                <input
                                    id="email"
                                    name="email"
                                    type="email"
                                    inputMode="email"
                                    autoComplete="email"
                                    required
                                    disabled={Boolean(mfaResolver)}
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    className="peer w-full px-4 py-4 bg-slate-50/50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all"
                                    placeholder={t('auth.email_placeholder')}
                                />
                                <label 
                                    htmlFor="email" 
                                    className="absolute left-4 -top-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-white dark:bg-[#131b2e] px-1 rounded transition-all pointer-events-none"
                                >
                                    {t('auth.email_label')}
                                </label>
                            </div>

                            <div className="relative group">
                                <input
                                    id="password"
                                    name="password"
                                    type={showPassword ? 'text' : 'password'}
                                    autoComplete="current-password"
                                    required
                                    disabled={Boolean(mfaResolver)}
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    className="peer w-full px-4 py-4 pr-12 bg-slate-50/50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all"
                                    placeholder="••••••••"
                                />
                                <label 
                                    htmlFor="password" 
                                    className="absolute left-4 -top-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-white dark:bg-[#131b2e] px-1 rounded transition-all pointer-events-none"
                                >
                                    {t('auth.password_label')}
                                </label>
                                <button
                                    type="button"
                                    onClick={() => setShowPassword(!showPassword)}
                                    className="absolute right-1.5 top-1/2 grid min-h-11 min-w-11 -translate-y-1/2 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/5 dark:hover:text-slate-300 z-10"
                                    aria-label={showPassword ? t('auth.hide_password', 'Hide password') : t('auth.show_password', 'Show password')}
                                >
                                    {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                                </button>
                            </div>

                            {mfaResolver && (
                                <div className="grid gap-3 rounded-xl border border-orange-200 bg-orange-50 p-4 dark:border-orange-800/50 dark:bg-orange-950/20">
                                    <p className="text-sm font-semibold text-orange-950 dark:text-orange-100">
                                        {t(
                                            'auth.mfa_prompt',
                                            'Enter the current code from your authenticator app to finish signing in.'
                                        )}
                                    </p>
                                    <label htmlFor="mfa-code" className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                                        {t('auth.mfa_code', 'Authenticator code')}
                                    </label>
                                    <input
                                        id="mfa-code"
                                        inputMode="numeric"
                                        autoComplete="one-time-code"
                                        pattern="[0-9]{6}"
                                        maxLength={6}
                                        autoFocus
                                        value={mfaCode}
                                        onChange={(event) => setMfaCode(
                                            event.target.value.replace(/\D/g, '').slice(0, 6)
                                        )}
                                        className="min-h-11 rounded-xl border border-orange-300 bg-white px-4 font-mono text-lg tracking-[0.3em] text-slate-950"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setMfaResolver(null);
                                            setMfaCode('');
                                            setError('');
                                        }}
                                        className="min-h-11 text-sm font-semibold text-orange-800 dark:text-orange-200"
                                    >
                                        {t('auth.mfa_use_another_account', 'Use another account')}
                                    </button>
                                </div>
                            )}

                            {!mfaResolver && <div className="flex justify-end -mt-2">
                                <Link
                                    to="/forgot-password"
                                    className="inline-flex min-h-11 items-center text-sm font-medium text-orange-500 hover:text-orange-600 transition-colors"
                                >
                                    {t('auth.forgot_password')}
                                </Link>
                            </div>}

                            <motion.button
                                type="submit"
                                disabled={loading}
                                whileHover={{ scale: loading ? 1 : 1.02 }}
                                whileTap={{ scale: loading ? 1 : 0.98 }}
                                className={`w-full flex justify-center items-center gap-2 py-4 px-4 bg-gradient-to-r from-orange-700 to-orange-800 dark:from-orange-400 dark:to-orange-500 hover:from-orange-800 hover:to-orange-900 dark:hover:from-orange-300 dark:hover:to-orange-400 text-white dark:text-slate-950 rounded-xl font-bold text-base shadow-lg shadow-orange-700/30 dark:shadow-orange-500/30 disabled:opacity-50 disabled:cursor-not-allowed transition-all mt-2 ${isDark ? 'animate-glow-pulse' : ''}`}
                            >
                                {loading ? (
                                    <>
                                        <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                        <span>{t('auth.signing_in')}</span>
                                    </>
                                ) : (
                                    <span>
                                        {mfaResolver
                                            ? t('auth.mfa_verify', 'Verify code')
                                            : t('auth.sign_in')}
                                    </span>
                                )}
                            </motion.button>
                        </form>

                        <div className="mt-8">
                            <div className="relative">
                                <div className="absolute inset-0 flex items-center">
                                    <div className="w-full border-t border-slate-200 dark:border-slate-700" />
                                </div>
                                <div className="relative flex justify-center text-sm">
                                    <span className={`px-4 font-medium ${isDark ? 'bg-[#131b2e] text-slate-400' : 'bg-white text-slate-500'}`}>
                                        {t('auth.new_to_ordenai')}
                                    </span>
                                </div>
                            </div>

                            <div className="mt-6">
                                <Link
                                    to="/signup"
                                    className="w-full flex justify-center py-3.5 px-4 border-2 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-bold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors bg-transparent"
                                >
                                    {t('auth.create_account')}
                                </Link>
                            </div>
                        </div>
                    </motion.div>
                </div>
            </main>

            {/* Right Box: Dynamic Visuals (Desktop Only) */}
            <div className="hidden lg:flex flex-1 relative overflow-hidden items-center justify-center p-12 bg-[#0a0f1e]">
                {/* Dynamic Animated Gradient Background */}
                <div className="absolute inset-0">
                    <div className="absolute inset-0 bg-gradient-to-br from-[#0a0f1e] via-[#131b2e] to-orange-900/30" />
                    
                    <motion.div
                        animate={{
                            scale: [1, 1.2, 1],
                            rotate: [0, 90, 0],
                            opacity: [0.15, 0.3, 0.15]
                        }}
                        transition={{ duration: 25, repeat: Infinity, ease: "linear" }}
                        className="absolute -top-1/4 -right-1/4 w-[800px] h-[800px] bg-orange-600 rounded-full blur-[120px] mix-blend-screen"
                    />
                    
                    <motion.div
                        animate={{
                            scale: [1.2, 1, 1.2],
                            rotate: [90, 0, 90],
                            opacity: [0.1, 0.2, 0.1]
                        }}
                        transition={{ duration: 20, repeat: Infinity, ease: "linear" }}
                        className="absolute -bottom-1/4 -left-1/4 w-[600px] h-[600px] bg-purple-600 rounded-full blur-[100px] mix-blend-screen"
                    />
                </div>

                {/* Content Overlay */}
                <div className="relative z-10 w-full max-w-lg">
                    <motion.div
                        initial={{ opacity: 0, y: 30, rotateX: 10, rotateY: -10 }}
                        animate={{ opacity: 1, y: 0, rotateX: 0, rotateY: 0 }}
                        transition={{ delay: 0.5, type: "spring", stiffness: 100 }}
                        style={{ perspective: 1000 }}
                    >
                        <div className="bento-card premium-glass p-10 relative overflow-hidden bg-white/5 border-white/10">
                            {/* Decorative element */}
                            <div className="absolute top-0 right-0 w-32 h-32 bg-gradient-to-br from-orange-500/20 to-transparent rounded-bl-full pointer-events-none" />
                            
                            <Quote className="w-12 h-12 text-orange-400 mb-6 opacity-80" />
                            <h3 className="text-3xl font-bold text-white mb-4 leading-tight drop-shadow-sm">
                                "{t('pages.login.testimonial_quote')}"
                            </h3>
                            <p className="text-slate-300 text-lg mb-8 leading-relaxed">
                                {t('pages.login.testimonial_body')}
                            </p>
                            <div className="flex items-center gap-4">
                                <div className="w-12 h-12 rounded-full bg-gradient-to-tr from-orange-400 to-purple-500 overflow-hidden border-2 border-slate-800 flex-shrink-0 flex items-center justify-center p-1">
                                    <Bot size={24} className="text-white" />
                                </div>
                                <div>
                                    <p className="text-white font-bold">{t('pages.login.join_cta')}</p>
                                    <p className="text-orange-400 text-sm font-medium">{t('pages.login.powered_by')}</p>
                                </div>
                            </div>
                        </div>
                    </motion.div>
                </div>
            </div>

        </div>
    );
};

export default Login;
