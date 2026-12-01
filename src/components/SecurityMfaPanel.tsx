import { useState } from 'react';
import {
    EmailAuthProvider,
    TotpMultiFactorGenerator,
    multiFactor,
    reauthenticateWithCredential,
    type TotpSecret,
} from 'firebase/auth';
import { Check, Clipboard, KeyRound, Loader2, ShieldCheck, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';

function authMessage(error: unknown, fallback: string) {
    const code = (error as { code?: string })?.code || '';
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        return 'Your password was not accepted.';
    }
    if (code === 'auth/requires-recent-login') {
        return 'Sign in again before changing multi-factor authentication.';
    }
    if (code === 'auth/operation-not-allowed') {
        return 'TOTP MFA must be enabled in Firebase Identity Platform before enrollment.';
    }
    if (code === 'auth/invalid-verification-code') {
        return 'The six-digit code is invalid or expired.';
    }
    return error instanceof Error ? error.message : fallback;
}

export default function SecurityMfaPanel() {
    const { t } = useTranslation();
    const { user } = useAuth();
    const [password, setPassword] = useState('');
    const [verificationCode, setVerificationCode] = useState('');
    const [displayName, setDisplayName] = useState('Primary authenticator');
    const [secret, setSecret] = useState<TotpSecret | null>(null);
    const [working, setWorking] = useState(false);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [copied, setCopied] = useState(false);
    const [, setRevision] = useState(0);
    const factors = user ? multiFactor(user).enrolledFactors : [];
    const totpFactors = factors.filter(
        (factor) => factor.factorId === TotpMultiFactorGenerator.FACTOR_ID
    );
    const totpUri = secret && user?.email
        ? secret.generateQrCodeUrl(user.email, 'OrdenAI')
        : '';

    const reauthenticate = async () => {
        if (!user?.email || !password) {
            throw new Error('Enter your current password first.');
        }
        await reauthenticateWithCredential(
            user,
            EmailAuthProvider.credential(user.email, password)
        );
    };

    const beginEnrollment = async () => {
        if (!user) return;
        setWorking(true);
        setError('');
        setMessage('');
        try {
            await reauthenticate();
            const session = await multiFactor(user).getSession();
            const nextSecret = await TotpMultiFactorGenerator.generateSecret(session);
            setSecret(nextSecret);
            setPassword('');
        } catch (enrollmentError) {
            setError(authMessage(enrollmentError, 'MFA enrollment could not start.'));
        } finally {
            setWorking(false);
        }
    };

    const completeEnrollment = async () => {
        if (!user || !secret) return;
        if (!/^\d{6}$/.test(verificationCode)) {
            setError('Enter the six-digit code from your authenticator app.');
            return;
        }
        setWorking(true);
        setError('');
        try {
            const assertion = TotpMultiFactorGenerator.assertionForEnrollment(
                secret,
                verificationCode
            );
            await multiFactor(user).enroll(
                assertion,
                displayName.trim() || 'OrdenAI authenticator'
            );
            await user.getIdToken(true);
            setSecret(null);
            setVerificationCode('');
            setRevision((current) => current + 1);
            setMessage(
                t(
                    'security.mfa_enabled',
                    'Authenticator MFA is enabled. Sign out and back in to verify the complete sign-in flow.'
                )
            );
        } catch (enrollmentError) {
            setError(authMessage(enrollmentError, 'MFA enrollment failed.'));
        } finally {
            setWorking(false);
        }
    };

    const removeFactor = async (factorUid: string) => {
        if (!user) return;
        setWorking(true);
        setError('');
        setMessage('');
        try {
            await reauthenticate();
            await multiFactor(user).unenroll(factorUid);
            setPassword('');
            setRevision((current) => current + 1);
            setMessage(t('security.mfa_removed', 'Authenticator MFA was removed.'));
        } catch (removeError) {
            setError(authMessage(removeError, 'MFA could not be removed.'));
        } finally {
            setWorking(false);
        }
    };

    const copySecret = async () => {
        if (!secret) return;
        await navigator.clipboard.writeText(secret.secretKey);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
    };

    return (
        <section className="dashboard-card" aria-labelledby="mfa-heading">
            <div className="flex items-start gap-3">
                <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-[color:var(--accent-light)] text-[color:var(--accent-color)]">
                    <ShieldCheck size={22} />
                </div>
                <div>
                    <h2 id="mfa-heading" className="text-xl font-bold text-[color:var(--text-primary)]">
                        {t('security.mfa_title', 'Authenticator multi-factor authentication')}
                    </h2>
                    <p className="mt-1 text-sm leading-6 text-[color:var(--text-secondary)]">
                        {t(
                            'security.mfa_description',
                            'Required for platform administrators, organization owners and organization administrators before privileged production actions.'
                        )}
                    </p>
                </div>
            </div>

            {error && (
                <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                    {error}
                </p>
            )}
            {message && (
                <p role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
                    {message}
                </p>
            )}

            {totpFactors.length > 0 && (
                <div className="mt-5 grid gap-3">
                    {totpFactors.map((factor) => (
                        <div key={factor.uid} className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex items-center gap-3 text-emerald-950">
                                <Check size={18} />
                                <div>
                                    <p className="font-bold">{factor.displayName || 'Authenticator app'}</p>
                                    <p className="text-xs">
                                        {t('security.mfa_enrolled', 'TOTP factor enrolled')}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                disabled={working || !password}
                                onClick={() => void removeFactor(factor.uid)}
                                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-red-300 bg-white px-4 text-sm font-bold text-red-700 disabled:opacity-50"
                            >
                                <Trash2 size={16} />
                                {t('security.mfa_remove', 'Remove factor')}
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {!secret && (
                <div className="mt-5 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                    <label className="grid gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                        {t('security.current_password', 'Current password')}
                        <input
                            type="password"
                            autoComplete="current-password"
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            className="min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-4"
                        />
                    </label>
                    {totpFactors.length === 0 && (
                        <button
                            type="button"
                            disabled={working || !password || !user?.emailVerified}
                            onClick={() => void beginEnrollment()}
                            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[color:var(--accent-color)] px-5 font-bold text-white disabled:opacity-50"
                        >
                            {working ? <Loader2 className="animate-spin" size={18} /> : <KeyRound size={18} />}
                            {t('security.mfa_begin', 'Set up authenticator')}
                        </button>
                    )}
                </div>
            )}

            {secret && (
                <div className="mt-5 grid gap-4 rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4 sm:p-5">
                    <p className="text-sm text-[color:var(--text-secondary)]">
                        {t(
                            'security.mfa_secret_instructions',
                            'Open the setup link in an authenticator app or enter the secret manually. This secret is shown only during enrollment.'
                        )}
                    </p>
                    <div className="flex flex-col gap-3 sm:flex-row">
                        <a
                            href={totpUri}
                            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[color:var(--accent-color)] px-5 text-sm font-bold text-white"
                        >
                            {t('security.mfa_open_app', 'Open authenticator app')}
                        </a>
                        <button
                            type="button"
                            onClick={() => void copySecret()}
                            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[color:var(--border-color)] px-5 text-sm font-bold text-[color:var(--text-primary)]"
                        >
                            {copied ? <Check size={17} /> : <Clipboard size={17} />}
                            {copied ? t('security.copied', 'Copied') : t('security.copy_secret', 'Copy secret')}
                        </button>
                    </div>
                    <code className="break-all rounded-xl bg-[color:var(--bg-primary)] p-3 text-sm text-[color:var(--text-primary)]">
                        {secret.secretKey}
                    </code>
                    <label className="grid gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                        {t('security.factor_name', 'Factor name')}
                        <input
                            maxLength={60}
                            value={displayName}
                            onChange={(event) => setDisplayName(event.target.value)}
                            className="min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-4"
                        />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                        {t('security.verification_code', 'Six-digit code')}
                        <input
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            pattern="[0-9]{6}"
                            maxLength={6}
                            value={verificationCode}
                            onChange={(event) => setVerificationCode(
                                event.target.value.replace(/\D/g, '').slice(0, 6)
                            )}
                            className="min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-4 font-mono text-lg tracking-[0.3em]"
                        />
                    </label>
                    <div className="flex flex-col gap-3 sm:flex-row">
                        <button
                            type="button"
                            disabled={working || verificationCode.length !== 6}
                            onClick={() => void completeEnrollment()}
                            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[color:var(--accent-color)] px-5 font-bold text-white disabled:opacity-50"
                        >
                            {working && <Loader2 className="animate-spin" size={18} />}
                            {t('security.mfa_finish', 'Verify and enable')}
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setSecret(null);
                                setVerificationCode('');
                            }}
                            className="min-h-11 rounded-xl border border-[color:var(--border-color)] px-5 font-bold text-[color:var(--text-primary)]"
                        >
                            {t('common.cancel', 'Cancel')}
                        </button>
                    </div>
                </div>
            )}
        </section>
    );
}
