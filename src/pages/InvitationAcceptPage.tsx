import { useMemo, useState } from 'react';
import { CheckCircle2, Loader2, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { acceptInvitation } from '../services/enterpriseApi';

function invitationParams() {
    const hash = window.location.hash.startsWith('#')
        ? window.location.hash.slice(1)
        : window.location.hash;
    const params = new URLSearchParams(hash);
    return {
        orgId: params.get('orgId') || '',
        invitationId: params.get('invitationId') || '',
        token: params.get('token') || '',
    };
}

export default function InvitationAcceptPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const params = useMemo(invitationParams, []);
    const [submitting, setSubmitting] = useState(false);
    const [accepted, setAccepted] = useState(false);
    const [error, setError] = useState('');
    const valid = Boolean(
        params.orgId &&
        params.invitationId &&
        params.token.length >= 32
    );

    const accept = async () => {
        if (!valid) return;
        setSubmitting(true);
        setError('');
        try {
            await acceptInvitation(params);
            setAccepted(true);
            window.history.replaceState(null, '', '/invite');
        } catch (acceptError) {
            setError(
                acceptError instanceof Error
                    ? acceptError.message
                    : t('invitation.accept_error', 'The invitation could not be accepted.')
            );
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <main id="main-content" className="min-h-screen grid place-items-center bg-[color:var(--bg-primary)] px-4 py-10">
            <section className="w-full max-w-lg rounded-3xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-6 shadow-xl sm:p-10">
                {accepted ? (
                    <>
                        <CheckCircle2 className="mb-5 text-emerald-600" size={44} />
                        <h1 className="text-2xl font-bold text-[color:var(--text-primary)]">
                            {t('invitation.accepted_title', 'You joined the workspace')}
                        </h1>
                        <p className="mt-3 text-[color:var(--text-secondary)]">
                            {t('invitation.accepted_body', 'Your server-managed role is active.')}
                        </p>
                        <button
                            type="button"
                            onClick={() => navigate('/owner', { replace: true })}
                            className="mt-6 min-h-11 rounded-xl bg-[color:var(--accent-color)] px-5 font-bold text-white"
                        >
                            {t('invitation.open_workspace', 'Open workspace')}
                        </button>
                    </>
                ) : (
                    <>
                        {valid
                            ? <ShieldCheck className="mb-5 text-[color:var(--accent-color)]" size={44} />
                            : <TriangleAlert className="mb-5 text-amber-600" size={44} />}
                        <h1 className="text-2xl font-bold text-[color:var(--text-primary)]">
                            {valid
                                ? t('invitation.title', 'Join this OrdenAI workspace')
                                : t('invitation.invalid_title', 'Invalid invitation link')}
                        </h1>
                        <p className="mt-3 text-[color:var(--text-secondary)]">
                            {valid
                                ? t(
                                    'invitation.body',
                                    'Accept only if you recognize the business. The invitation is bound to your verified email and can be used once.'
                                )
                                : t(
                                    'invitation.invalid_body',
                                    'Ask the organization owner for a new invitation link.'
                                )}
                        </p>
                        {error && (
                            <p className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">
                                {error}
                            </p>
                        )}
                        {valid && (
                            <button
                                type="button"
                                onClick={() => void accept()}
                                disabled={submitting}
                                className="mt-6 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[color:var(--accent-color)] px-5 font-bold text-white disabled:opacity-60"
                            >
                                {submitting && <Loader2 className="animate-spin" size={18} />}
                                {t('invitation.accept', 'Accept invitation')}
                            </button>
                        )}
                    </>
                )}
            </section>
        </main>
    );
}
