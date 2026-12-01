import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { CheckCircle, Copy, Download, ExternalLink, MessageCircle, Printer, QrCode, Share2 } from 'lucide-react';
import { ORDER_AGENT_LANGUAGES } from '../utils/languages';

interface AgentShareKitProps {
    publicUrl: string;
    restaurantName?: string;
    supportedLanguages?: string[];
    isActive?: boolean;
    compact?: boolean;
}

const downloadDataUrl = (dataUrl: string, filename: string) => {
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = filename;
    link.click();
};

const downloadText = (text: string, filename: string, type: string) => {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    downloadDataUrl(url, filename);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const escapeHtml = (value: string) => value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const AgentShareKit: React.FC<AgentShareKitProps> = ({
    publicUrl,
    restaurantName = 'OrdenAI',
    supportedLanguages = ['es', 'en'],
    isActive = true,
    compact = false,
}) => {
    const [qrDataUrl, setQrDataUrl] = useState('');
    const [qrSvg, setQrSvg] = useState('');
    const [copied, setCopied] = useState(false);
    const safeUrl = publicUrl?.trim();

    const languageLabel = useMemo(() => {
        const enabled = ORDER_AGENT_LANGUAGES
            .filter(language => supportedLanguages.includes(language.code))
            .map(language => language.nativeLabel);
        return enabled.length > 0 ? enabled.join(', ') : 'Espanol, English';
    }, [supportedLanguages]);

    useEffect(() => {
        let cancelled = false;
        const generateQr = async () => {
            if (!safeUrl) return { dataUrl: '', svg: '' };

            const dataUrl = await QRCode.toDataURL(safeUrl, {
                margin: 1,
                scale: 8,
                color: {
                    dark: '#0f172a',
                    light: '#ffffff',
                },
            });

            const svg = await QRCode.toString(safeUrl, {
                type: 'svg',
                margin: 1,
                color: {
                    dark: '#0f172a',
                    light: '#ffffff',
                },
            });

            return { dataUrl, svg };
        };

        generateQr().then(({ dataUrl, svg }) => {
            if (cancelled) return;
            setQrDataUrl(dataUrl);
            setQrSvg(svg);
        }).catch(error => {
            console.error('QR generation failed:', error);
            if (!cancelled) {
                setQrDataUrl('');
                setQrSvg('');
            }
        });

        return () => {
            cancelled = true;
        };
    }, [safeUrl]);

    const copyLink = async () => {
        if (!safeUrl) return;
        await navigator.clipboard.writeText(safeUrl);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
    };

    const printPoster = () => {
        if (!safeUrl || !qrDataUrl) return;
        const printWindow = window.open('', '_blank');
        if (!printWindow) return;
        const title = `Order at ${restaurantName}`;
        const safeRestaurantName = escapeHtml(restaurantName);
        const safePrintUrl = escapeHtml(safeUrl);
        const safeTitle = escapeHtml(title);
        printWindow.document.write(`
            <!doctype html>
            <html>
            <head>
                <title>${safeTitle}</title>
                <style>
                    body { margin: 0; font-family: Inter, Arial, sans-serif; background: #fff7ed; color: #0f172a; }
                    .poster { min-height: 100vh; display: grid; place-items: center; padding: 40px; box-sizing: border-box; }
                    .sheet { width: min(760px, 100%); background: white; border: 3px solid #0f172a; border-radius: 28px; padding: 44px; text-align: center; box-shadow: 0 24px 80px rgba(15,23,42,0.18); }
                    h1 { font-size: 56px; line-height: 1; margin: 0 0 16px; }
                    p { font-size: 24px; line-height: 1.35; margin: 0 0 28px; color: #475569; }
                    img { width: 340px; height: 340px; margin: 16px auto 24px; display: block; }
                    .url { font-size: 18px; word-break: break-all; color: #ea580c; font-weight: 700; }
                    .badge { display: inline-block; margin-bottom: 24px; padding: 10px 16px; border-radius: 999px; background: #ffedd5; color: #9a3412; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; font-size: 13px; }
                    @media print { body { background: white; } .sheet { box-shadow: none; } }
                </style>
            </head>
            <body>
                <main class="poster">
                    <section class="sheet">
                        <div class="badge">AI ordering menu</div>
                        <h1>Order here</h1>
                        <p>Scan to order from ${safeRestaurantName} in multiple languages.</p>
                        <img src="${qrDataUrl}" alt="QR code for ${safeRestaurantName}" />
                        <div class="url">${safePrintUrl}</div>
                    </section>
                </main>
            </body>
            </html>
        `);
        printWindow.document.close();
        printWindow.focus();
        window.setTimeout(() => printWindow.print(), 350);
    };

    const shareMessage = `Order from ${restaurantName} with OrdenAI: ${safeUrl}`;
    const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareMessage)}`;
    const xUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareMessage)}`;

    return (
        <section
            aria-label="Agent share kit"
            style={{
                border: '1px solid var(--border-color)',
                borderRadius: compact ? '1rem' : '1.25rem',
                padding: compact ? '1rem' : '1.25rem',
                background: 'var(--card-bg, #fff)',
                boxShadow: compact ? 'none' : '0 10px 30px rgba(15, 23, 42, 0.08)',
            }}
        >
            <div style={{ display: 'flex', alignItems: 'start', justifyContent: 'space-between', gap: '1rem', marginBottom: '1rem' }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--orange-600)', fontWeight: 800, fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                        <QrCode size={16} />
                        Share kit
                    </div>
                    <h3 style={{ margin: '0.35rem 0 0', fontSize: compact ? '1.125rem' : '1.375rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                        Public AI ordering link
                    </h3>
                    <p style={{ margin: '0.35rem 0 0', color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.5 }}>
                        QR menu for tables, counters, iPads, kiosks, and multilingual ordering.
                    </p>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: isActive ? '#16a34a' : '#dc2626', fontSize: '0.8rem', fontWeight: 700 }}>
                    <CheckCircle size={16} />
                    {isActive ? 'Live' : 'Inactive'}
                </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: compact ? '1fr' : 'minmax(160px, 220px) 1fr', gap: '1rem', alignItems: 'center' }}>
                <div style={{ display: 'grid', placeItems: 'center', padding: '1rem', borderRadius: '1rem', border: '1px solid var(--border-color)', background: '#fff' }}>
                    {qrDataUrl ? (
                        <img src={qrDataUrl} alt={`QR code for ${restaurantName}`} width={180} height={180} style={{ width: '100%', maxWidth: 180, height: 'auto' }} />
                    ) : (
                        <div style={{ minHeight: 160, display: 'grid', placeItems: 'center', color: 'var(--text-secondary)', textAlign: 'center' }}>
                            Publish to generate QR
                        </div>
                    )}
                </div>

                <div style={{ minWidth: 0 }}>
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                        padding: '0.75rem',
                        borderRadius: '0.75rem',
                        background: 'var(--bg-secondary)',
                        border: '1px solid var(--border-color)',
                        marginBottom: '0.75rem',
                    }}>
                        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 700, color: 'var(--text-primary)' }}>
                            {safeUrl || 'Publish your agent to create a public link'}
                        </span>
                    </div>

                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', lineHeight: 1.5, margin: '0 0 1rem' }}>
                        Enabled languages: {languageLabel}
                    </p>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.625rem' }}>
                        <button onClick={copyLink} disabled={!safeUrl} style={shareButtonStyle(Boolean(safeUrl))}>
                            {copied ? <CheckCircle size={16} /> : <Copy size={16} />}
                            {copied ? 'Copied' : 'Copy link'}
                        </button>
                        <a href={safeUrl || '#'} target="_blank" rel="noopener noreferrer" style={shareAnchorStyle(Boolean(safeUrl))}>
                            <ExternalLink size={16} />
                            Open
                        </a>
                        <button onClick={() => qrDataUrl && downloadDataUrl(qrDataUrl, 'ordenai-qr.png')} disabled={!qrDataUrl} style={shareButtonStyle(Boolean(qrDataUrl))}>
                            <Download size={16} />
                            PNG
                        </button>
                        <button onClick={() => qrSvg && downloadText(qrSvg, 'ordenai-qr.svg', 'image/svg+xml')} disabled={!qrSvg} style={shareButtonStyle(Boolean(qrSvg))}>
                            <Download size={16} />
                            SVG
                        </button>
                        <button onClick={printPoster} disabled={!qrDataUrl} style={shareButtonStyle(Boolean(qrDataUrl))}>
                            <Printer size={16} />
                            Print
                        </button>
                        <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" style={shareAnchorStyle(Boolean(safeUrl))}>
                            <MessageCircle size={16} />
                            WhatsApp
                        </a>
                        <a href={xUrl} target="_blank" rel="noopener noreferrer" style={shareAnchorStyle(Boolean(safeUrl))}>
                            <Share2 size={16} />
                            Social
                        </a>
                    </div>
                </div>
            </div>
        </section>
    );
};

const shareButtonStyle = (enabled: boolean): React.CSSProperties => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.45rem',
    padding: '0.625rem 0.85rem',
    borderRadius: '0.75rem',
    border: '1px solid var(--border-color)',
    background: enabled ? 'var(--bg-primary)' : 'var(--bg-secondary)',
    color: enabled ? 'var(--text-primary)' : 'var(--text-muted)',
    cursor: enabled ? 'pointer' : 'not-allowed',
    fontWeight: 700,
    fontSize: '0.85rem',
});

const shareAnchorStyle = (enabled: boolean): React.CSSProperties => ({
    ...shareButtonStyle(enabled),
    textDecoration: 'none',
    pointerEvents: enabled ? 'auto' : 'none',
});

export default AgentShareKit;
