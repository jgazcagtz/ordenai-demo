import React, { useCallback, useEffect, useState } from 'react';
import {
    AlertCircle,
    CheckCircle,
    Copy,
    ExternalLink,
    Globe2,
    KeyRound,
    Loader2,
    MessageCircle,
    PlugZap,
    Power,
    RefreshCw,
    Send,
} from 'lucide-react';
import {
    connectManualTwilioWhatsAppIntegration,
    connectTelegramOrderingBot,
    disableTelegramOrderingBot,
    disableTwilioIntegration,
    getTelegramOrderingIntegration,
    getTwilioIntegration,
    rotateTwilioWebhookSecret,
    verifyTelegramOrderingBot,
    type TelegramBotInfo,
} from '../services/channelIntegrations';
import type { ChannelIntegration } from '../types';

interface ChannelSetupWizardProps {
    restaurantId: string;
    webAgentUrl?: string;
}

type Notice = { type: 'success' | 'error' | 'info'; text: string } | null;

const inputClassName = 'w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-neutral-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500';

const statusTone: Record<string, string> = {
    active: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
    disabled: 'bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-300',
    sender_inactive: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-200',
    webhook_failed: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300',
    webhook_manual_required: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-200',
    setup_error: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300',
};

function StatusBadge({ integration }: { integration: ChannelIntegration | null }) {
    const label = integration?.status || 'not connected';
    const tone = integration ? statusTone[integration.status] || statusTone.disabled : statusTone.disabled;
    return (
        <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold uppercase ${tone}`}>
            {integration?.status === 'active' ? <CheckCircle size={14} /> : <AlertCircle size={14} />}
            {label.replace(/_/g, ' ')}
        </span>
    );
}

function NoticeBox({ notice }: { notice: Notice }) {
    if (!notice) return null;
    const tone = notice.type === 'success'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-200'
        : notice.type === 'error'
            ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-200'
            : 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/40 dark:bg-blue-950/30 dark:text-blue-200';
    return (
        <div className={`flex items-start gap-2 rounded-xl border p-3 text-sm ${tone}`}>
            {notice.type === 'success' ? <CheckCircle size={18} /> : <AlertCircle size={18} />}
            <p className="m-0 leading-relaxed">{notice.text}</p>
        </div>
    );
}

const ChannelSetupWizard: React.FC<ChannelSetupWizardProps> = ({ restaurantId, webAgentUrl }) => {
    const [twilioIntegration, setTwilioIntegration] = useState<ChannelIntegration | null>(null);
    const [telegramIntegration, setTelegramIntegration] = useState<ChannelIntegration | null>(null);
    const [twilioSenderId, setTwilioSenderId] = useState('');
    const [twilioAuthToken, setTwilioAuthToken] = useState('');
    const [telegramToken, setTelegramToken] = useState('');
    const [verifiedTelegramBot, setVerifiedTelegramBot] = useState<TelegramBotInfo | null>(null);
    const [loadingKey, setLoadingKey] = useState<string | null>(null);
    const [twilioNotice, setTwilioNotice] = useState<Notice>(null);
    const [telegramNotice, setTelegramNotice] = useState<Notice>(null);
    const [revealedTwilioWebhookUrl, setRevealedTwilioWebhookUrl] = useState('');
    const [revealedTelegramWebhookUrl, setRevealedTelegramWebhookUrl] = useState('');

    const loadIntegrations = useCallback(async () => {
        try {
            const [twilio, telegram] = await Promise.all([
                getTwilioIntegration(restaurantId),
                getTelegramOrderingIntegration(restaurantId),
            ]);
            setTwilioIntegration(twilio);
            setTelegramIntegration(telegram);
            if (twilio) {
                setTwilioSenderId(twilio.senderId || '');
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Could not load channel integrations.';
            setTwilioNotice({ type: 'error', text: message });
        }
    }, [restaurantId]);

    useEffect(() => {
        void loadIntegrations();
    }, [loadIntegrations, restaurantId]);

    const copyToClipboard = async (value: string) => {
        await navigator.clipboard.writeText(value);
    };

    const handleTwilioManualConnect = async () => {
        if (!twilioSenderId.trim()) {
            setTwilioNotice({ type: 'error', text: 'Enter the WhatsApp Sender number created in Twilio.' });
            return;
        }
        if (!twilioAuthToken.trim()) {
            setTwilioNotice({ type: 'error', text: 'Enter the Twilio Account Auth Token used to verify signed webhooks.' });
            return;
        }
        setLoadingKey('twilio_connect');
        setTwilioNotice(null);
        try {
            const result = await connectManualTwilioWhatsAppIntegration(
                restaurantId,
                twilioSenderId,
                twilioAuthToken
            );
            setTwilioIntegration(result.integration);
            setTwilioSenderId(result.integration?.senderId || twilioSenderId);
            setRevealedTwilioWebhookUrl(result.webhookUrl);
            setTwilioAuthToken('');
            setTwilioNotice({
                type: 'info',
                text: result.webhookSetup?.message || 'Webhook URL generated. Paste it into Twilio and send a test WhatsApp message.',
            });
        } catch (error) {
            setTwilioNotice({ type: 'error', text: error instanceof Error ? error.message : 'Could not generate Twilio webhook.' });
        } finally {
            setLoadingKey(null);
        }
    };

    const handleTwilioRotate = async () => {
        setLoadingKey('twilio_rotate');
        setTwilioNotice(null);
        try {
            const result = await rotateTwilioWebhookSecret(restaurantId);
            setTwilioIntegration(result.integration);
            setRevealedTwilioWebhookUrl(result.webhookUrl);
            setTwilioNotice({
                type: result.integration?.setupMode === 'manual_webhook' ? 'info' : result.webhookSetup?.ok ? 'success' : 'info',
                text: result.integration?.setupMode === 'manual_webhook'
                    ? 'New webhook URL generated. Paste this new URL into Twilio before sending another test message.'
                    : result.webhookSetup?.ok
                        ? 'Webhook secret rotated and pushed to Twilio.'
                        : `New webhook URL generated. Copy it into Twilio manually: ${result.webhookSetup?.message || 'webhook update failed'}`,
            });
        } catch (error) {
            setTwilioNotice({ type: 'error', text: error instanceof Error ? error.message : 'Could not rotate webhook secret.' });
        } finally {
            setLoadingKey(null);
        }
    };

    const handleTwilioDisable = async () => {
        setLoadingKey('twilio_disable');
        try {
            const integration = await disableTwilioIntegration(restaurantId);
            setTwilioIntegration(integration);
            setTwilioNotice({ type: 'success', text: 'WhatsApp ordering was disabled for this restaurant.' });
        } catch (error) {
            setTwilioNotice({ type: 'error', text: error instanceof Error ? error.message : 'Could not disable Twilio.' });
        } finally {
            setLoadingKey(null);
        }
    };

    const handleTelegramVerify = async () => {
        setLoadingKey('telegram_verify');
        setTelegramNotice(null);
        try {
            const bot = await verifyTelegramOrderingBot(restaurantId, telegramToken);
            setVerifiedTelegramBot(bot);
            setTelegramNotice({ type: 'success', text: `Bot verified${bot?.username ? `: @${bot.username}` : ''}.` });
        } catch (error) {
            setVerifiedTelegramBot(null);
            setTelegramNotice({ type: 'error', text: error instanceof Error ? error.message : 'Telegram bot verification failed.' });
        } finally {
            setLoadingKey(null);
        }
    };

    const handleTelegramConnect = async () => {
        setLoadingKey('telegram_connect');
        setTelegramNotice(null);
        try {
            const result = await connectTelegramOrderingBot(restaurantId, telegramToken);
            setTelegramIntegration(result.integration);
            setRevealedTelegramWebhookUrl(result.webhookUrl);
            setTelegramNotice({
                type: result.webhookSetup?.ok ? 'success' : 'error',
                text: result.webhookSetup?.ok
                    ? 'Telegram ordering bot is connected to this restaurant agent.'
                    : result.webhookSetup?.message || 'Telegram webhook setup failed.',
            });
        } catch (error) {
            setTelegramNotice({ type: 'error', text: error instanceof Error ? error.message : 'Could not connect Telegram bot.' });
        } finally {
            setLoadingKey(null);
        }
    };

    const handleTelegramDisable = async () => {
        setLoadingKey('telegram_disable');
        try {
            const integration = await disableTelegramOrderingBot(restaurantId);
            setTelegramIntegration(integration);
            setTelegramNotice({ type: 'success', text: 'Telegram ordering bot was disabled.' });
        } catch (error) {
            setTelegramNotice({ type: 'error', text: error instanceof Error ? error.message : 'Could not disable Telegram bot.' });
        } finally {
            setLoadingKey(null);
        }
    };

    return (
        <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <section className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 p-4">
                    <div className="flex items-center justify-between gap-3 mb-3">
                        <span className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-200 flex items-center justify-center">
                            <Globe2 size={20} />
                        </span>
                        <span className="text-xs font-extrabold uppercase text-slate-500">Web Agent</span>
                    </div>
                    <h3 className="font-extrabold text-slate-900 dark:text-white mb-2">Public ordering link</h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">The existing OrdenAI web agent remains active as the first channel.</p>
                    {webAgentUrl ? (
                        <div className="flex gap-2">
                            <button
                                type="button"
                                onClick={() => copyToClipboard(webAgentUrl)}
                                className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-white dark:bg-neutral-950 border border-slate-200 dark:border-white/10 text-sm font-bold text-slate-700 dark:text-slate-200"
                            >
                                <Copy size={16} />
                                Copy
                            </button>
                            <a
                                href={webAgentUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-sm font-bold"
                            >
                                <ExternalLink size={16} />
                                Open
                            </a>
                        </div>
                    ) : (
                        <p className="text-sm font-semibold text-yellow-700 dark:text-yellow-300">Publish the agent to create the public link.</p>
                    )}
                </section>

                <section className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 p-4">
                    <div className="flex items-center justify-between gap-3 mb-3">
                        <span className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-200 flex items-center justify-center">
                            <MessageCircle size={20} />
                        </span>
                        <StatusBadge integration={twilioIntegration} />
                    </div>
                    <h3 className="font-extrabold text-slate-900 dark:text-white mb-2">WhatsApp through Twilio</h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400">Paste the OrdenAI webhook into the restaurant's approved Twilio WhatsApp Sender.</p>
                </section>

                <section className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 p-4">
                    <div className="flex items-center justify-between gap-3 mb-3">
                        <span className="w-10 h-10 rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-200 flex items-center justify-center">
                            <Send size={20} />
                        </span>
                        <StatusBadge integration={telegramIntegration} />
                    </div>
                    <h3 className="font-extrabold text-slate-900 dark:text-white mb-2">Telegram ordering bot</h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400">Connect the supported customer ordering bot here. Legacy Telegram notification settings have been retired.</p>
                </section>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                <section className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-neutral-950 p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                        <div>
                            <h3 className="text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                                <MessageCircle size={20} />
                                WhatsApp
                            </h3>
                            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">Create the WhatsApp Sender in Twilio first, then paste the OrdenAI webhook into Twilio.</p>
                        </div>
                        <StatusBadge integration={twilioIntegration} />
                    </div>

                    <ol className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm text-slate-600 dark:text-slate-400">
                        {[
                            'Create or approve the WhatsApp number in Twilio.',
                            'Open the Twilio WhatsApp Sender settings.',
                            'Set the incoming message webhook to the OrdenAI URL.',
                            'Use POST, save in Twilio, then send a test message.',
                        ].map((step, index) => (
                            <li key={step} className="flex gap-2 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 p-3">
                                <span className="shrink-0 w-6 h-6 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-200 text-xs font-extrabold flex items-center justify-center">
                                    {index + 1}
                                </span>
                                <span>{step}</span>
                            </li>
                        ))}
                    </ol>

                    <label className="space-y-1 block">
                        <span className="text-sm font-bold text-slate-700 dark:text-slate-200">Twilio WhatsApp Sender number</span>
                        <input
                            className={inputClassName}
                            value={twilioSenderId}
                            onChange={(event) => setTwilioSenderId(event.target.value.trim())}
                            placeholder="+5215551234567"
                            autoComplete="off"
                        />
                        <span className="block text-xs text-slate-500 dark:text-slate-400">Use the number already assigned as a WhatsApp Sender in Twilio. OrdenAI will store it as whatsapp:+number.</span>
                    </label>

                    <label className="space-y-1 block">
                        <span className="text-sm font-bold text-slate-700 dark:text-slate-200">Twilio Account Auth Token</span>
                        <input
                            className={inputClassName}
                            type="password"
                            value={twilioAuthToken}
                            onChange={(event) => setTwilioAuthToken(event.target.value.trim())}
                            placeholder="Enter the Account Auth Token"
                            autoComplete="new-password"
                            spellCheck={false}
                        />
                        <span className="block text-xs text-slate-500 dark:text-slate-400">Used only on the server to verify Twilio's signature on every inbound WhatsApp webhook. It is stored encrypted and never shown again.</span>
                    </label>

                    {twilioIntegration?.senderId && (
                        <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 p-3 text-sm text-slate-600 dark:text-slate-400">
                            <span className="font-extrabold text-slate-700 dark:text-slate-200">Connected sender: </span>
                            <span>{twilioIntegration.senderId}</span>
                            {twilioIntegration.lastInboundAt && (
                                <span className="block mt-1">Last valid inbound webhook received.</span>
                            )}
                        </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            onClick={handleTwilioManualConnect}
                            disabled={loadingKey === 'twilio_connect'}
                            className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-orange-600 text-white font-extrabold disabled:opacity-60"
                        >
                            {loadingKey === 'twilio_connect' ? <Loader2 size={18} className="animate-spin" /> : <PlugZap size={18} />}
                            Generate webhook
                        </button>
                        {twilioIntegration && (
                            <>
                                <button
                                    type="button"
                                    onClick={handleTwilioRotate}
                                    disabled={loadingKey === 'twilio_rotate'}
                                    className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-slate-300 dark:border-white/10 font-extrabold text-slate-700 dark:text-slate-200 disabled:opacity-60"
                                >
                                    {loadingKey === 'twilio_rotate' ? <Loader2 size={18} className="animate-spin" /> : <RefreshCw size={18} />}
                                    Regenerate webhook URL
                                </button>
                                <button
                                    type="button"
                                    onClick={handleTwilioDisable}
                                    disabled={loadingKey === 'twilio_disable'}
                                    className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-red-200 text-red-700 dark:border-red-900/40 dark:text-red-300 font-extrabold disabled:opacity-60"
                                >
                                    {loadingKey === 'twilio_disable' ? <Loader2 size={18} className="animate-spin" /> : <Power size={18} />}
                                    Disable
                                </button>
                            </>
                        )}
                    </div>

                    {revealedTwilioWebhookUrl && (
                        <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 p-3">
                            <div className="flex items-center justify-between gap-3 mb-2">
                                <span className="text-sm font-extrabold text-slate-700 dark:text-slate-200">Webhook URL</span>
                                <button
                                    type="button"
                                    onClick={() => copyToClipboard(revealedTwilioWebhookUrl)}
                                    className="inline-flex items-center gap-1 text-sm font-bold text-orange-700 dark:text-orange-300"
                                >
                                    <Copy size={15} />
                                    Copy
                                </button>
                            </div>
                            <p className="break-all text-xs text-slate-600 dark:text-slate-400 m-0">{revealedTwilioWebhookUrl}</p>
                        </div>
                    )}

                    {twilioIntegration?.lastVerificationResult && !revealedTwilioWebhookUrl && (
                        <p className="text-sm text-slate-600 dark:text-slate-400">
                            Last check: {twilioIntegration.lastVerificationResult.message}
                        </p>
                    )}
                    <NoticeBox notice={twilioNotice} />
                </section>

                <section className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-neutral-950 p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                        <div>
                            <h3 className="text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                                <Send size={20} />
                                Telegram ordering bot
                            </h3>
                            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">Create a customer-facing ordering bot with BotFather, then connect it through this server-managed setup.</p>
                        </div>
                        <StatusBadge integration={telegramIntegration} />
                    </div>

                    <ol className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm text-slate-600 dark:text-slate-400">
                        {[
                            'Open Telegram and search @BotFather.',
                            'Send /newbot and choose the bot display name.',
                            'Choose a unique username ending in bot.',
                            'Copy the token, paste it here, then verify and connect.',
                            'Open the bot and send /start before testing orders.',
                        ].map((step, index) => (
                            <li key={step} className="flex gap-2 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 p-3">
                                <span className="shrink-0 w-6 h-6 rounded-full bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-200 text-xs font-extrabold flex items-center justify-center">
                                    {index + 1}
                                </span>
                                <span>{step}</span>
                            </li>
                        ))}
                    </ol>

                    <label className="space-y-1 block">
                        <span className="text-sm font-bold text-slate-700 dark:text-slate-200">BotFather token</span>
                        <input
                            className={inputClassName}
                            type="password"
                            value={telegramToken}
                            onChange={(event) => setTelegramToken(event.target.value.trim())}
                            placeholder="123456:ABC..."
                            autoComplete="new-password"
                        />
                    </label>

                    {verifiedTelegramBot && (
                        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50 dark:bg-emerald-950/30 p-3 text-sm text-emerald-800 dark:text-emerald-200">
                            <div className="flex items-center gap-2 font-extrabold">
                                <CheckCircle size={17} />
                                {verifiedTelegramBot.username ? `@${verifiedTelegramBot.username}` : verifiedTelegramBot.first_name || 'Telegram bot'}
                            </div>
                        </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            onClick={handleTelegramVerify}
                            disabled={loadingKey === 'telegram_verify'}
                            className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-extrabold disabled:opacity-60"
                        >
                            {loadingKey === 'telegram_verify' ? <Loader2 size={18} className="animate-spin" /> : <KeyRound size={18} />}
                            Verify bot
                        </button>
                        <button
                            type="button"
                            onClick={handleTelegramConnect}
                            disabled={loadingKey === 'telegram_connect'}
                            className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-orange-600 text-white font-extrabold disabled:opacity-60"
                        >
                            {loadingKey === 'telegram_connect' ? <Loader2 size={18} className="animate-spin" /> : <PlugZap size={18} />}
                            Connect webhook
                        </button>
                        {telegramIntegration && (
                            <button
                                type="button"
                                onClick={handleTelegramDisable}
                                disabled={loadingKey === 'telegram_disable'}
                                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-red-200 text-red-700 dark:border-red-900/40 dark:text-red-300 font-extrabold disabled:opacity-60"
                            >
                                {loadingKey === 'telegram_disable' ? <Loader2 size={18} className="animate-spin" /> : <Power size={18} />}
                                Disable
                            </button>
                        )}
                    </div>

                    {revealedTelegramWebhookUrl && (
                        <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 p-3">
                            <div className="flex items-center justify-between gap-3 mb-2">
                                <span className="text-sm font-extrabold text-slate-700 dark:text-slate-200">Webhook URL</span>
                                <button
                                    type="button"
                                    onClick={() => copyToClipboard(revealedTelegramWebhookUrl)}
                                    className="inline-flex items-center gap-1 text-sm font-bold text-orange-700 dark:text-orange-300"
                                >
                                    <Copy size={15} />
                                    Copy
                                </button>
                            </div>
                            <p className="break-all text-xs text-slate-600 dark:text-slate-400 m-0">{revealedTelegramWebhookUrl}</p>
                        </div>
                    )}

                    {telegramIntegration?.lastVerificationResult && !revealedTelegramWebhookUrl && (
                        <p className="text-sm text-slate-600 dark:text-slate-400">
                            Last check: {telegramIntegration.lastVerificationResult.message}
                        </p>
                    )}
                    <NoticeBox notice={telegramNotice} />
                </section>
            </div>
        </div>
    );
};

export default ChannelSetupWizard;
