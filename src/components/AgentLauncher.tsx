// Multi-agent launcher UI — a floating panel that lets the restaurant owner
// switch between OrdenAI agents (Operations Copilot, Inventory, Marketing, etc.)
// and chat with them through the provider-neutral streaming boundary.

import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import {
    Bot, Send, X, ChevronDown, Sparkles,
    UtensilsCrossed, CalendarDays, Activity, Package,
    ChefHat, Megaphone, DollarSign, Users, Loader2, Check, Slash,
    type LucideIcon,
} from 'lucide-react';
import {
    AGENTS,
    AGENT_IDS,
    canAccessManagementAgents,
    type AgentContext,
} from '../services/agents';
import { useStreamingChat } from '../hooks/useStreamingChat';
import type { ToolCall } from '../services/agentTools';
import type { OrganizationRole } from '../types/enterprise';

const ICON_MAP: Record<string, LucideIcon> = {
    UtensilsCrossed, CalendarDays, Activity, Package,
    ChefHat, Megaphone, DollarSign, Users,
};

interface AgentLauncherProps {
    role: OrganizationRole | null;
    orgId: string;
    locationId: string;
    restaurantId: string;
    restaurantName?: string;
    ownerName?: string;
    currency?: string;
    language?: string;
    stats?: AgentContext['stats'];
}

const AgentLauncherWorkspace: React.FC<
    Omit<AgentLauncherProps, 'role'>
> = ({
    orgId,
    locationId,
    restaurantId,
    restaurantName,
    ownerName,
    currency,
    language,
    stats,
}) => {
    const { t } = useTranslation();
    const [isOpen, setIsOpen] = useState(false);
    const [selectedAgent, setSelectedAgent] = useState<string>('operations_copilot');
    const [showPicker, setShowPicker] = useState(false);
    const [input, setInput] = useState('');
    const [confirmingTool, setConfirmingTool] = useState<ToolCall | null>(null);
    const confirmResolverRef = useRef<((ok: boolean) => void) | null>(null);
    const scrollRef = useRef<HTMLDivElement>(null);

    const context: AgentContext = useMemo(
        () => ({
            orgId,
            locationId,
            restaurantName,
            ownerName,
            currency,
            language,
            stats,
        }),
        [
            orgId,
            locationId,
            restaurantName,
            ownerName,
            currency,
            language,
            stats,
        ]
    );

    const { messages, isStreaming, send, reset } = useStreamingChat({
        agentId: selectedAgent,
        restaurantId,
        context,
        onToolConfirm: async (call) => {
            setConfirmingTool(call);
            return new Promise<boolean>((resolve) => {
                confirmResolverRef.current = resolve;
            });
        },
    });

    useEffect(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }, [messages]);

    const agent = AGENTS[selectedAgent];
    const Icon = ICON_MAP[agent?.icon] || Bot;

    const handleSend = () => {
        if (!input.trim() || isStreaming) return;
        send(input.trim());
        setInput('');
    };

    const switchAgent = (id: string) => {
        setSelectedAgent(id);
        setShowPicker(false);
        reset();
    };

    const resolveConfirm = (ok: boolean) => {
        confirmResolverRef.current?.(ok);
        confirmResolverRef.current = null;
        setConfirmingTool(null);
    };

    const isRtl = /^(ar|he|fa|ur)(-|$)/i.test(language || '');
    const inlineSafeArea = isRtl
        ? 'env(safe-area-inset-left, 0px)'
        : 'env(safe-area-inset-right, 0px)';
    const launcherInlineOffset = `max(var(--agent-launcher-inline-offset, 1.5rem), ${inlineSafeArea})`;
    const launcherBlockOffset = 'max(var(--agent-launcher-block-offset, var(--dashboard-floating-bottom, 1.5rem)), env(safe-area-inset-bottom, 0px))';

    return (
        <>
            {/* Floating launcher button */}
            <motion.button
                onClick={() => setIsOpen(true)}
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                style={{
                    position: 'fixed',
                    insetBlockEnd: launcherBlockOffset,
                    insetInlineEnd: launcherInlineOffset,
                    zIndex: 40,
                    width: 64,
                    height: 64,
                    borderRadius: '50%',
                    background: 'linear-gradient(135deg, #f97316, #ec4899)',
                    border: 'none',
                    boxShadow: '0 8px 32px rgba(249,115,22,0.4)',
                    cursor: 'pointer',
                    display: isOpen ? 'none' : 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'white',
                }}
                aria-label={t('agents.launcher_title')}
            >
                <Sparkles size={28} />
            </motion.button>

            <AnimatePresence>
                {isOpen && (
                    <motion.div
                        initial={{ opacity: 0, y: 20, scale: 0.95 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 20, scale: 0.95 }}
                        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                        style={{
                            position: 'fixed',
                            insetBlockEnd: launcherBlockOffset,
                            insetInlineEnd: launcherInlineOffset,
                            zIndex: 50,
                            width: 'min(420px, calc(100vw - 2rem - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)))',
                            height: 'min(640px, calc(100dvh - 3rem - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)))',
                            background: 'var(--bg-primary, white)',
                            borderRadius: '1.5rem',
                            boxShadow: '0 20px 60px rgba(0,0,0,0.3)',
                            border: '1px solid var(--border-color, #e2e8f0)',
                            display: 'flex',
                            flexDirection: 'column',
                            overflow: 'hidden',
                        }}
                    >
                        {/* Header */}
                        <div style={{
                            padding: '1rem 1.25rem',
                            background: `linear-gradient(135deg, ${agent.accent}15, ${agent.accent}05)`,
                            borderBottom: '1px solid var(--border-color, #e2e8f0)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.75rem',
                        }}>
                            <button
                                onClick={() => setShowPicker(s => !s)}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.625rem',
                                    background: 'transparent',
                                    border: 'none',
                                    cursor: 'pointer',
                                    flex: 1,
                                    textAlign: 'left',
                                }}
                            >
                                <div style={{
                                    width: 40, height: 40, borderRadius: 12,
                                    background: agent.accent,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    color: 'white', flexShrink: 0,
                                }}>
                                    <Icon size={20} />
                                </div>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-primary)' }}>
                                        {t(agent.nameKey)}
                                    </div>
                                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {t(agent.descriptionKey)}
                                    </div>
                                </div>
                                <ChevronDown size={16} style={{ opacity: 0.5, transform: showPicker ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
                            </button>
                            <button
                                onClick={() => setIsOpen(false)}
                                style={{
                                    background: 'transparent',
                                    border: 'none',
                                    padding: 6,
                                    cursor: 'pointer',
                                    color: 'var(--text-secondary)',
                                    borderRadius: 8,
                                }}
                                aria-label="Close"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Agent picker */}
                        <AnimatePresence>
                            {showPicker && (
                                <motion.div
                                    initial={{ height: 0, opacity: 0 }}
                                    animate={{ height: 'auto', opacity: 1 }}
                                    exit={{ height: 0, opacity: 0 }}
                                    style={{
                                        borderBottom: '1px solid var(--border-color, #e2e8f0)',
                                        overflow: 'hidden',
                                    }}
                                >
                                    <div style={{ padding: '0.5rem', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                                        {AGENT_IDS.map(id => {
                                            const a = AGENTS[id];
                                            const AIcon = ICON_MAP[a.icon] || Bot;
                                            const active = id === selectedAgent;
                                            return (
                                                <button
                                                    key={id}
                                                    onClick={() => switchAgent(id)}
                                                    style={{
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: '0.5rem',
                                                        padding: '0.625rem 0.75rem',
                                                        background: active ? `${a.accent}20` : 'transparent',
                                                        border: `1px solid ${active ? a.accent : 'var(--border-color, #e2e8f0)'}`,
                                                        borderRadius: 10,
                                                        cursor: 'pointer',
                                                        textAlign: 'left',
                                                        fontSize: 12,
                                                        color: 'var(--text-primary)',
                                                    }}
                                                >
                                                    <AIcon size={14} color={a.accent} />
                                                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                        {t(a.nameKey)}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </motion.div>
                            )}
                        </AnimatePresence>

                        {/* Messages */}
                        <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', padding: '1rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                            {messages.length === 0 && (
                                <div style={{
                                    margin: 'auto',
                                    textAlign: 'center',
                                    color: 'var(--text-secondary)',
                                    fontSize: 13,
                                    lineHeight: 1.6,
                                    maxWidth: 280,
                                }}>
                                    <Sparkles size={28} color={agent.accent} style={{ marginBottom: 12 }} />
                                    <div style={{ fontWeight: 600, color: 'var(--text-primary)', marginBottom: 4 }}>
                                        {t(agent.nameKey)}
                                    </div>
                                    <div>{t(agent.descriptionKey)}</div>
                                </div>
                            )}
                            {messages.filter(m => m.role === 'user' || m.role === 'assistant').map(msg => (
                                <div
                                    key={msg.id}
                                    style={{
                                        alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                                        maxWidth: '85%',
                                        padding: '0.625rem 0.875rem',
                                        borderRadius: 14,
                                        background: msg.role === 'user' ? agent.accent : 'var(--bg-secondary, #f1f5f9)',
                                        color: msg.role === 'user' ? 'white' : 'var(--text-primary)',
                                        fontSize: 14,
                                        lineHeight: 1.5,
                                        whiteSpace: 'pre-wrap',
                                        wordBreak: 'break-word',
                                    }}
                                >
                                    {msg.content || (msg.streaming ? <Loader2 size={14} className="animate-spin" /> : '')}
                                    {msg.streaming && msg.content && <span style={{ opacity: 0.5 }}>▋</span>}
                                </div>
                            ))}
                        </div>

                        {/* Tool confirmation banner */}
                        {confirmingTool && (
                            <div style={{
                                padding: '0.75rem 1rem',
                                background: '#fef3c7',
                                borderTop: '1px solid #fbbf24',
                                fontSize: 13,
                            }}>
                                <div style={{ fontWeight: 600, marginBottom: 6 }}>
                                    {t('agents.confirm_action_title')}
                                </div>
                                <div style={{ marginBottom: 8, color: '#78350f' }}>
                                    {t('agents.confirm_action_description', { action: confirmingTool.function.name })}
                                </div>
                                <div style={{ display: 'flex', gap: 8 }}>
                                    <button
                                        onClick={() => resolveConfirm(true)}
                                        style={{
                                            flex: 1,
                                            padding: '0.5rem',
                                            background: '#22c55e',
                                            color: 'white',
                                            border: 'none',
                                            borderRadius: 8,
                                            fontSize: 13,
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4,
                                        }}
                                    >
                                        <Check size={14} />{t('agents.confirm_yes')}
                                    </button>
                                    <button
                                        onClick={() => resolveConfirm(false)}
                                        style={{
                                            flex: 1,
                                            padding: '0.5rem',
                                            background: 'white',
                                            color: '#78350f',
                                            border: '1px solid #fbbf24',
                                            borderRadius: 8,
                                            fontSize: 13,
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4,
                                        }}
                                    >
                                        <Slash size={14} />{t('agents.confirm_no')}
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Input */}
                        <div style={{
                            padding: '0.875rem 1rem',
                            borderTop: '1px solid var(--border-color, #e2e8f0)',
                            display: 'flex',
                            gap: '0.5rem',
                        }}>
                            <input
                                value={input}
                                onChange={e => setInput(e.target.value)}
                                onKeyDown={e => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), handleSend())}
                                placeholder={t('agents.ask_placeholder')}
                                disabled={isStreaming}
                                style={{
                                    flex: 1,
                                    padding: '0.625rem 0.875rem',
                                    border: '1px solid var(--border-color, #e2e8f0)',
                                    borderRadius: 10,
                                    fontSize: 14,
                                    background: 'var(--bg-secondary, #f8fafc)',
                                    color: 'var(--text-primary)',
                                    outline: 'none',
                                }}
                            />
                            <button
                                onClick={handleSend}
                                disabled={!input.trim() || isStreaming}
                                style={{
                                    width: 40,
                                    height: 40,
                                    borderRadius: 10,
                                    background: agent.accent,
                                    border: 'none',
                                    color: 'white',
                                    cursor: input.trim() && !isStreaming ? 'pointer' : 'not-allowed',
                                    opacity: input.trim() && !isStreaming ? 1 : 0.5,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    flexShrink: 0,
                                }}
                                aria-label={t('agents.send')}
                            >
                                {isStreaming ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                            </button>
                        </div>

                        <div style={{
                            padding: '0.375rem 1rem 0.625rem',
                            fontSize: 10,
                            color: 'var(--text-secondary)',
                            textAlign: 'center',
                            opacity: 0.6,
                        }}>
                            {t('agents.powered_by')}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </>
    );
};

const AgentLauncher: React.FC<AgentLauncherProps> = ({
    role,
    ...workspaceProps
}) => {
    if (!canAccessManagementAgents(role)) return null;
    return <AgentLauncherWorkspace {...workspaceProps} />;
};

export default AgentLauncher;
