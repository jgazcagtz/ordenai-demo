import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate, Link } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import { motion } from 'framer-motion';
import { UtensilsCrossed, Eye, EyeOff, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { hasDemoDataToMigrate, getDemoDataSummary } from '../services/dataMigration';
import { useTheme } from '../hooks/useTheme';
const SignUp = () => {
    const { t } = useTranslation();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [hasDemoData, setHasDemoData] = useState(false);
    const [demoDataSummary, setDemoDataSummary] = useState<ReturnType<typeof getDemoDataSummary> | null>(null);
    const { signUp } = useAuth();
    const navigate = useNavigate();

    // Check for demo data on mount
    useEffect(() => {
        if (hasDemoDataToMigrate()) {
            setHasDemoData(true);
            setDemoDataSummary(getDemoDataSummary());
        }
    }, []);

    // Password strength calculation
    const passwordStrength = useMemo(() => {
        if (!password) return { score: 0, label: '', color: '' };

        let score = 0;
        if (password.length >= 8) score++;
        if (password.length >= 12) score++;
        if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
        if (/\d/.test(password)) score++;
        if (/[^a-zA-Z0-9]/.test(password)) score++;

        if (score <= 2) return { score, label: t('auth.password_weak'), color: 'bg-red-500' };
        if (score <= 3) return { score, label: t('auth.password_fair'), color: 'bg-yellow-500' };
        return { score, label: score >= 5 ? t('auth.password_strong') : t('auth.password_good'), color: score >= 5 ? 'bg-green-500' : 'bg-blue-500' };
    }, [password, t]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (password !== confirmPassword) {
            return setError(t('auth.password_mismatch'));
        }

        if (password.length < 6) {
            return setError(t('auth.password_too_short'));
        }

        try {
            setError('');
            setLoading(true);
            
            // Sign up the user
            await signUp(email, password);

            // Navigate to /owner for the common case (95% of users).
            // ProtectedRoute will redirect superadmin users to /super-admin if needed.
            navigate('/owner');
        } catch (err: unknown) {
            console.error(err);
            const code = (err as { code?: string })?.code || '';
            if (code === 'auth/email-already-in-use') {
                setError(t('auth.signup_email_in_use', 'An account with this email already exists.'));
            } else if (code === 'auth/weak-password') {
                setError(t('auth.signup_weak_password', 'Password is too weak. Use at least 6 characters.'));
            } else if (code === 'auth/network-request-failed') {
                setError(t('auth.signup_network', 'Network error. Check your connection and try again.'));
            } else {
                console.error('SignUp error:', err);
                setError(t('auth.signup_error'));
            }
        } finally {
            setLoading(false);
        }
    };

    const passwordsMatch = password && confirmPassword && password === confirmPassword;

    const { theme } = useTheme();
    const isDark = theme === 'dark';

    return (
        <div className={`min-h-screen flex ${isDark ? 'bg-[#0a0f1e]' : 'bg-slate-50'}`}>
            
            {/* Left Box: Authentication Form */}
            <main
                id="main-content"
                tabIndex={-1}
                className="w-full lg:w-[45%] xl:w-[40%] flex flex-col justify-center px-6 sm:px-12 relative z-10 py-10 lg:py-0 overflow-y-auto focus:outline-none"
            >
                {/* Mobile Background Blob */}
                <div className="absolute inset-0 overflow-hidden lg:hidden pointer-events-none -z-10">
                    <div className="absolute -top-1/2 -left-1/2 w-full h-full bg-orange-500 opacity-10 rounded-full blur-[100px]" />
                </div>

                <div className="w-full max-w-md mx-auto my-auto">
                    {/* Header */}
                    <div className="text-center lg:text-left mb-8">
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
                            {t('auth.signup_title')}
                        </motion.h1>
                        <motion.p
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            transition={{ delay: 0.2 }}
                            className="text-slate-600 dark:text-slate-400 text-sm md:text-base font-medium"
                        >
                            {t('auth.signup_subtitle')}
                        </motion.p>
                    </div>

                    {/* Form Panel */}
                    <motion.div
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.3 }}
                        className={`p-8 rounded-[2rem] shadow-2xl ${isDark ? 'bg-[#131b2e]/80 border border-slate-700/50 backdrop-blur-xl' : 'bg-white border border-slate-200/60 shadow-slate-200/50'}`}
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

                            {/* Demo Data Migration Info */}
                            {hasDemoData && demoDataSummary && (
                                <motion.div
                                    initial={{ opacity: 0, scale: 0.95 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800/30 text-blue-900 dark:text-blue-200 px-4 py-3 rounded-xl text-sm"
                                >
                                    <div className="flex items-start gap-2 mb-2">
                                        <CheckCircle2 className="h-5 w-5 flex-shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
                                        <div>
                                            <strong className="block mb-1">{t('pages.signup.demo_detected')}</strong>
                                            <p className="text-xs mb-2 opacity-80">
                                                {demoDataSummary.hasProducts
                                                    ? t(
                                                        'pages.signup.demo_menu_deferred',
                                                        'Your complete draft stays in this browser until email verification and workspace creation finish. It then imports once through the tenant-scoped server.'
                                                    )
                                                    : t('pages.signup.demo_will_migrate', 'Your saved draft imports after verification and workspace creation.')}
                                            </p>
                                            <ul className="text-xs space-y-1 ml-4 opacity-90">
                                                {demoDataSummary.hasConfig && (
                                                    <li>✓ {t('pages.signup.demo_config')}{demoDataSummary.configPreview?.restaurantName && ` (${demoDataSummary.configPreview.restaurantName})`}</li>
                                                )}
                                                {demoDataSummary.hasProducts && (
                                                    <li>
                                                        ↪ {t(
                                                            'pages.signup.demo_products_deferred',
                                                            '{{count}} menu drafts kept locally for later import',
                                                            { count: demoDataSummary.productCount }
                                                        )}
                                                    </li>
                                                )}
                                                {demoDataSummary.configPreview?.hasTrainingData && (
                                                    <li>✓ {t('pages.signup.demo_training')}</li>
                                                )}
                                            </ul>
                                        </div>
                                    </div>
                                </motion.div>
                            )}

                            <div>
                                <label htmlFor="email" className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">
                                    {t('auth.email_label')}
                                </label>
                                <input
                                    id="email"
                                    name="email"
                                    type="email"
                                    autoComplete="email"
                                    required
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    className="w-full px-4 py-4 bg-slate-50/50 dark:bg-white/5 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all"
                                    placeholder={t('auth.email_placeholder')}
                                />
                            </div>

                            <div>
                                <label htmlFor="password" className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">
                                    {t('auth.password_label')}
                                </label>
                                <div className="relative">
                                    <input
                                        id="password"
                                        name="password"
                                        type={showPassword ? 'text' : 'password'}
                                        autoComplete="new-password"
                                        required
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                        className="w-full px-4 py-4 bg-slate-50/50 dark:bg-white/5 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all pr-12"
                                        placeholder="••••••••"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowPassword(!showPassword)}
                                        className="absolute right-1.5 top-1/2 grid min-h-11 min-w-11 -translate-y-1/2 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/5 dark:hover:text-slate-300"
                                        aria-label={showPassword ? t('auth.hide_password', 'Hide password') : t('auth.show_password', 'Show password')}
                                    >
                                        {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                                    </button>
                                </div>

                                {/* Password Strength Indicator */}
                                {password && (
                                    <motion.div
                                        initial={{ opacity: 0, height: 0 }}
                                        animate={{ opacity: 1, height: 'auto' }}
                                        className="mt-3"
                                    >
                                        <div className="flex items-center gap-2 mb-1">
                                            <div className="flex-1 h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                                                <motion.div
                                                    initial={{ width: 0 }}
                                                    animate={{ width: `${(passwordStrength.score / 5) * 100}%` }}
                                                    className={`h-full ${passwordStrength.color} transition-all duration-300`}
                                                />
                                            </div>
                                            <span className="text-xs font-medium text-slate-600 dark:text-slate-400 min-w-[60px] text-right">
                                                {passwordStrength.label}
                                            </span>
                                        </div>
                                    </motion.div>
                                )}
                            </div>

                            <div>
                                <label htmlFor="confirm-password" className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">
                                    {t('auth.confirm_password_label')}
                                </label>
                                <div className="relative">
                                    <input
                                        id="confirm-password"
                                        name="confirm-password"
                                        type={showConfirmPassword ? 'text' : 'password'}
                                        autoComplete="new-password"
                                        required
                                        value={confirmPassword}
                                        onChange={(e) => setConfirmPassword(e.target.value)}
                                        className="w-full px-4 py-4 bg-slate-50/50 dark:bg-white/5 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all pr-12"
                                        placeholder="••••••••"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                                        className="absolute right-1.5 top-1/2 grid min-h-11 min-w-11 -translate-y-1/2 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/5 dark:hover:text-slate-300"
                                        aria-label={showConfirmPassword ? t('auth.hide_password', 'Hide password') : t('auth.show_password', 'Show password')}
                                    >
                                        {showConfirmPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                                    </button>
                                </div>

                                {/* Password Match Indicator */}
                                {confirmPassword && (
                                    <motion.div
                                        initial={{ opacity: 0 }}
                                        animate={{ opacity: 1 }}
                                        className={`mt-2 text-xs flex items-center gap-1 font-medium ${passwordsMatch ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}
                                    >
                                        {passwordsMatch ? (
                                            <>
                                                <CheckCircle2 className="h-4 w-4" />
                                                <span>{t('auth.passwords_match')}</span>
                                            </>
                                        ) : (
                                            <>
                                                <AlertCircle className="h-4 w-4" />
                                                <span>{t('auth.passwords_no_match')}</span>
                                            </>
                                        )}
                                    </motion.div>
                                )}
                            </div>

                            <motion.button
                                type="submit"
                                disabled={loading || (confirmPassword.length > 0 && !passwordsMatch)}
                                whileHover={{ scale: (loading || !passwordsMatch) ? 1 : 1.02 }}
                                whileTap={{ scale: (loading || !passwordsMatch) ? 1 : 0.98 }}
                                className={`w-full flex justify-center items-center gap-2 py-4 px-4 bg-gradient-to-r from-orange-700 to-orange-800 dark:from-orange-400 dark:to-orange-500 hover:from-orange-800 hover:to-orange-900 dark:hover:from-orange-300 dark:hover:to-orange-400 text-slate-950 dark:text-slate-950 rounded-xl font-bold text-base shadow-lg shadow-orange-700/30 dark:shadow-orange-500/30 disabled:opacity-50 disabled:cursor-not-allowed transition-all mt-2 ${isDark ? 'animate-glow-pulse' : ''}`}
                            >
                                {loading ? (
                                    <>
                                        <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                        <span>{t('auth.creating_account')}</span>
                                    </>
                                ) : (
                                    <span>{t('auth.create_account')}</span>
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
                                        {t('auth.already_have_account')}
                                    </span>
                                </div>
                            </div>

                            <div className="mt-6">
                                <Link
                                    to="/login"
                                    className="w-full flex justify-center py-3.5 px-4 border-2 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-bold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors bg-transparent"
                                >
                                    {t('auth.sign_in_instead')}
                                </Link>
                            </div>
                        </div>
                    </motion.div>
                </div>
            </main>

            {/* Right Box: Dynamic Visuals (Desktop Only) */}
            <div className="hidden lg:flex flex-1 relative overflow-hidden bg-[#0a0f1e] items-center justify-center p-12">
                {/* Dynamic Animated Gradient Background */}
                <div className="absolute inset-0">
                    <div className="absolute inset-0 bg-gradient-to-tl from-[#0a0f1e] via-[#131b2e] to-purple-900/30" />
                    
                    <motion.div
                        animate={{
                            scale: [1, 1.2, 1],
                            rotate: [0, -90, 0],
                            opacity: [0.15, 0.3, 0.15]
                        }}
                        transition={{ duration: 25, repeat: Infinity, ease: "linear" }}
                        className="absolute -top-1/4 -right-1/4 w-[800px] h-[800px] bg-purple-600 rounded-full blur-[120px] mix-blend-screen"
                    />
                    
                    <motion.div
                        animate={{
                            scale: [1.2, 1, 1.2],
                            rotate: [-90, 0, -90],
                            opacity: [0.1, 0.2, 0.1]
                        }}
                        transition={{ duration: 20, repeat: Infinity, ease: "linear" }}
                        className="absolute -bottom-1/4 -left-1/4 w-[600px] h-[600px] bg-orange-600 rounded-full blur-[100px] mix-blend-screen"
                    />
                </div>

                {/* Content Overlay */}
                <div className="relative z-10 w-full max-w-lg">
                    <motion.div
                        initial={{ opacity: 0, y: 30 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.5, duration: 0.8 }}
                        className="glass-dark p-10 rounded-[2.5rem] border border-white/10 backdrop-blur-xl bg-white/5"
                    >
                        <UtensilsCrossed className="w-12 h-12 text-purple-400 mb-6 opacity-80" />
                        <h3 className="text-3xl font-bold text-white mb-4 leading-tight">
                            "{t('pages.signup.testimonial_quote')}"
                        </h3>
                        <p className="text-slate-300 text-lg mb-8">
                            {t('pages.signup.testimonial_body')}
                        </p>
                        <div className="flex items-center gap-4">
                            <div className="w-12 h-12 rounded-full bg-gradient-to-tr from-purple-400 to-orange-500 overflow-hidden border-2 border-slate-800" />
                            <div>
                                <p className="text-white font-bold">{t('pages.signup.join_cta')}</p>
                                <p className="text-purple-400 text-sm font-medium">{t('pages.signup.powered_by')}</p>
                            </div>
                        </div>
                    </motion.div>
                </div>
            </div>

        </div>
    );
};

export default SignUp;
