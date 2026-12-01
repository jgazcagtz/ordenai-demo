import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { motion, AnimatePresence } from 'framer-motion';
import { callAI } from '../../services/aiService';
import {
    Bot, Send, X, Minimize2, Maximize2,
    BarChart3, Package, DollarSign, Users, ChefHat,
    Loader2, Lightbulb, Tag, Heart, Calculator
} from 'lucide-react';


interface AgentMessage {
    id: string;
    role: 'user' | 'agent';
    content: string;
    timestamp: Date;
    isTyping?: boolean;
}

interface QuickAction {
    label: string;
    icon: React.ElementType;
    prompt: string;
    color: string;
}

interface AgentWidgetProps {
    /** If true, render as floating bubble in bottom-right. If false, render inline. */
    variant: 'inline' | 'floating';
    /** Restaurant data for context */
    todayStats?: {
        orders: number;
        revenue: number;
        pending: number;
        topProduct: string;
    };
    totalProducts?: number;
    totalCategories?: number;
    totalOrders?: number;
    totalRevenue?: number;
    currency?: string;
    locale?: string;
}

const typingDelayStyle = (delay: string): React.CSSProperties & { '--delay': string } => ({
    '--delay': delay,
});

const AgentWidget: React.FC<AgentWidgetProps> = ({
    variant,
    todayStats,
    totalProducts = 0,
    totalCategories = 0,
    totalOrders = 0,
    totalRevenue = 0,
    currency,
    locale,
}) => {
    const { user } = useAuth();
    const [messages, setMessages] = useState<AgentMessage[]>([]);
    const [input, setInput] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isOpen, setIsOpen] = useState(false); // For floating variant
    const [isMinimized, setIsMinimized] = useState(false);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    // Auto-scroll
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    // Welcome message
    useEffect(() => {
        if (messages.length === 0) {
            const userName = user?.email?.split('@')[0] || 'there';
            setMessages([{
                id: 'welcome',
                role: 'agent',
                content: `Hey ${userName}! I'm your **OrdenAI Agent**. I can help you with:\n\n• Sales analytics & daily briefings\n• Inventory management suggestions\n• Smart pricing recommendations\n• Customer insights & CRM\n• Menu optimization\n• Setup & configuration guidance\n\nAsk me anything about your restaurant, or try a quick action below!`,
                timestamp: new Date(),
            }]);
        }
    }, [messages.length, user?.email]);

    const quickActions: QuickAction[] = [
        { label: 'Daily Briefing', icon: BarChart3, prompt: 'Give me my daily sales briefing and analysis', color: '#a855f7' },
        { label: 'Inventory Check', icon: Package, prompt: 'Check my inventory and suggest what I need to reorder', color: '#3b82f6' },
        { label: 'Pricing Tips', icon: DollarSign, prompt: 'Suggest pricing optimizations for my menu items', color: '#22c55e' },
        { label: 'Customer Insights', icon: Users, prompt: 'Analyze my customer base and suggest retention strategies', color: '#f59e0b' },
        { label: 'Menu Optimization', icon: ChefHat, prompt: 'Analyze my menu and suggest what to promote or remove', color: '#ef4444' },
        { label: 'Daily Specials', icon: Tag, prompt: 'Suggest daily specials and promotions based on my inventory and sales', color: '#f97316' },
        { label: 'Re-engagement', icon: Heart, prompt: 'Help me re-engage lapsed customers with personalized messages', color: '#ec4899' },
        { label: 'Recipe Costing', icon: Calculator, prompt: 'Analyze the profitability and food cost of my menu items', color: '#14b8a6' },
        { label: 'Setup Guide', icon: Lightbulb, prompt: 'Guide me through setting up my restaurant on OrdenAI', color: '#0ea5e9' },
    ];

    const sendMessage = async (text: string) => {
        if (!text.trim() || isLoading) return;

        const userMessage: AgentMessage = {
            id: Date.now().toString(),
            role: 'user',
            content: text,
            timestamp: new Date(),
        };

        setMessages(prev => [...prev, userMessage]);
        setInput('');
        setIsLoading(true);

        try {
            // Build context for the AI
            const context = {
                restaurantStats: {
                    todayOrders: todayStats?.orders || 0,
                    todayRevenue: todayStats?.revenue || 0,
                    pendingOrders: todayStats?.pending || 0,
                    topProduct: todayStats?.topProduct || 'N/A',
                    totalProducts,
                    totalCategories,
                    totalOrders,
                    totalRevenue,
                },
                userName: user?.email?.split('@')[0] || 'User',
                currency,
                locale,
            };

            const result = await callAI({
                prompt: {
                    question: text,
                    context,
                    conversationHistory: messages.slice(-6).map(m => ({
                        role: m.role === 'agent' ? 'assistant' : 'user',
                        content: m.content,
                    })),
                },
                mode: 'agent_response',
            });

            const agentResponse = result.content || 'I encountered an issue. Please try again.';

            const agentMessage: AgentMessage = {
                id: (Date.now() + 1).toString(),
                role: 'agent',
                content: agentResponse,
                timestamp: new Date(),
            };

            setMessages(prev => [...prev, agentMessage]);
        } catch (error) {
            console.error('Agent error:', error);
            setMessages(prev => [...prev, {
                id: (Date.now() + 1).toString(),
                role: 'agent',
                content: 'I\'m having trouble connecting right now. Please check your connection and try again.',
                timestamp: new Date(),
            }]);
        } finally {
            setIsLoading(false);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage(input);
        }
    };

    // ─── Inline variant ───
    if (variant === 'inline') {
        return (
            <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2 }}
                style={{
                    background: 'var(--bg-secondary, white)',
                    borderRadius: '1.25rem',
                    border: '1px solid var(--border-color, #e2e8f0)',
                    boxShadow: '0 4px 24px rgba(0,0,0,0.08)',
                    overflow: 'hidden',
                    marginBottom: '1.5rem',
                }}
            >
                {/* Header */}
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '1.25rem 1.5rem',
                    background: 'linear-gradient(135deg, rgba(249, 115, 22, 0.08), rgba(168, 85, 247, 0.05))',
                    borderBottom: '1px solid var(--border-color, #e2e8f0)',
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <div style={{
                            width: '2.5rem',
                            height: '2.5rem',
                            borderRadius: '0.75rem',
                            background: 'linear-gradient(135deg, #ea580c, #9333ea)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: '0 4px 12px rgba(249, 115, 22, 0.3)',
                        }}>
                            <Bot size={20} style={{ color: 'white' }} />
                        </div>
                        <div>
                            <h2 style={{ fontWeight: 700, color: 'var(--text-primary)', margin: 0, fontSize: '1.125rem' }}>
                                OrdenAI Agent
                            </h2>
                            <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', margin: 0 }}>
                                Your AI-powered restaurant assistant
                            </p>
                        </div>
                    </div>
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.25rem',
                        padding: '0.25rem 0.75rem',
                        background: 'rgba(34, 197, 94, 0.1)',
                        borderRadius: '2rem',
                        border: '1px solid rgba(34, 197, 94, 0.2)',
                    }}>
                        <div style={{
                            width: '6px',
                            height: '6px',
                            borderRadius: '50%',
                            background: '#22c55e',
                            animation: 'pulse 2s infinite',
                        }} />
                        <span style={{ fontSize: '0.6875rem', fontWeight: 600, color: '#16a34a' }}>Online</span>
                    </div>
                </div>

                {/* Quick Actions */}
                <div style={{
                    display: 'flex',
                    gap: '0.5rem',
                    padding: '1rem 1.5rem',
                    overflowX: 'auto',
                    borderBottom: '1px solid var(--border-color, #e2e8f0)',
                }}>
                    {quickActions.map((action) => {
                        const ActionIcon = action.icon;
                        return (
                            <button
                            key={action.label}
                            onClick={() => sendMessage(action.prompt)}
                            disabled={isLoading}
                            style={{
                                padding: '0.5rem 0.875rem',
                                borderRadius: '2rem',
                                border: '1px solid var(--border-color, #e2e8f0)',
                                background: 'var(--bg-tertiary, #f8fafc)',
                                color: 'var(--text-primary)',
                                fontSize: '0.75rem',
                                fontWeight: 600,
                                cursor: isLoading ? 'wait' : 'pointer',
                                whiteSpace: 'nowrap',
                                transition: 'all 0.2s',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.375rem',
                                opacity: isLoading ? 0.6 : 1,
                            }}
                            onMouseOver={(e) => {
                                if (!isLoading) {
                                    e.currentTarget.style.background = `${action.color}15`;
                                    e.currentTarget.style.borderColor = `${action.color}40`;
                                }
                            }}
                            onMouseOut={(e) => {
                                e.currentTarget.style.background = 'var(--bg-tertiary, #f8fafc)';
                                e.currentTarget.style.borderColor = 'var(--border-color, #e2e8f0)';
                            }}
                        >
                            <ActionIcon size={14} /> {action.label}
                        </button>
                        );
                    })}
                </div>

                {/* Messages */}
                <div style={{
                    height: '320px',
                    overflowY: 'auto',
                    padding: '1rem 1.5rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.75rem',
                }}>
                    {messages.map((msg) => (
                        <motion.div
                            key={msg.id}
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            style={{
                                display: 'flex',
                                justifyContent: msg.role === 'user' ? 'flex-end' : 'flex-start',
                            }}
                        >
                            <div style={{
                                maxWidth: '85%',
                                padding: '0.75rem 1rem',
                                borderRadius: msg.role === 'user'
                                    ? '1rem 1rem 0.25rem 1rem'
                                    : '1rem 1rem 1rem 0.25rem',
                                background: msg.role === 'user'
                                    ? 'linear-gradient(135deg, #c2410c, #9a3412)'
                                    : 'var(--bg-tertiary, #f1f5f9)',
                                color: msg.role === 'user' ? 'white' : 'var(--text-primary)',
                                fontSize: '0.875rem',
                                lineHeight: 1.6,
                                whiteSpace: 'pre-wrap',
                                wordBreak: 'break-word',
                                boxShadow: msg.role === 'user'
                                    ? '0 2px 8px rgba(249, 115, 22, 0.25)'
                                    : '0 1px 3px rgba(0,0,0,0.05)',
                            }}>
                                {msg.content}
                            </div>
                        </motion.div>
                    ))}
                    {isLoading && (
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem 0' }}
                        >
                            <div style={{
                                display: 'flex',
                                gap: '0.25rem',
                                padding: '0.75rem 1rem',
                                background: 'var(--bg-tertiary, #f1f5f9)',
                                borderRadius: '1rem 1rem 1rem 0.25rem',
                            }}>
                                <span className="agent-typing-dot" style={typingDelayStyle('0s')} />
                                <span className="agent-typing-dot" style={typingDelayStyle('0.2s')} />
                                <span className="agent-typing-dot" style={typingDelayStyle('0.4s')} />
                            </div>
                        </motion.div>
                    )}
                    <div ref={messagesEndRef} />
                </div>

                {/* Input */}
                <div style={{
                    padding: '1rem 1.5rem',
                    borderTop: '1px solid var(--border-color, #e2e8f0)',
                    display: 'flex',
                    gap: '0.75rem',
                    alignItems: 'center',
                    background: 'var(--bg-secondary, white)',
                }}>
                    <input
                        ref={inputRef}
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        onKeyDown={handleKeyDown}
                        placeholder="Ask OrdenAI Agent anything..."
                        disabled={isLoading}
                        style={{
                            flex: 1,
                            padding: '0.75rem 1rem',
                            borderRadius: '0.75rem',
                            border: '1px solid var(--border-color, #e2e8f0)',
                            background: 'var(--bg-tertiary, #f8fafc)',
                            color: 'var(--text-primary)',
                            fontSize: '0.875rem',
                            outline: 'none',
                            transition: 'all 0.2s',
                        }}
                        onFocus={(e) => {
                            e.currentTarget.style.borderColor = '#f97316';
                            e.currentTarget.style.boxShadow = '0 0 0 3px rgba(249, 115, 22, 0.1)';
                        }}
                        onBlur={(e) => {
                            e.currentTarget.style.borderColor = 'var(--border-color, #e2e8f0)';
                            e.currentTarget.style.boxShadow = 'none';
                        }}
                    />
                    <button
                        onClick={() => sendMessage(input)}
                        disabled={isLoading || !input.trim()}
                        style={{
                            width: '2.75rem',
                            height: '2.75rem',
                            borderRadius: '0.75rem',
                            border: 'none',
                            background: input.trim() ? 'linear-gradient(135deg, #c2410c, #9a3412)' : 'var(--bg-tertiary, #e2e8f0)',
                            color: input.trim() ? 'white' : 'var(--text-muted)',
                            cursor: input.trim() ? 'pointer' : 'not-allowed',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            transition: 'all 0.2s',
                            flexShrink: 0,
                        }}
                    >
                        {isLoading ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
                    </button>
                </div>
            </motion.div>
        );
    }

    // ─── Floating variant ───
    return (
        <>
            {/* Floating Button */}
            <AnimatePresence>
                {!isOpen && (
                    <motion.button
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        exit={{ scale: 0 }}
                        whileHover={{ scale: 1.1 }}
                        whileTap={{ scale: 0.9 }}
                        onClick={() => setIsOpen(true)}
                        style={{
                            position: 'fixed',
                            bottom: '1.5rem',
                            right: '1.5rem',
                            width: '3.5rem',
                            height: '3.5rem',
                            borderRadius: '50%',
                            background: 'linear-gradient(135deg, #ea580c, #9333ea)',
                            border: 'none',
                            color: 'white',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: '0 8px 32px rgba(249, 115, 22, 0.4), 0 0 0 4px rgba(249, 115, 22, 0.1)',
                            zIndex: 1000,
                        }}
                        aria-label="Open OrdenAI Agent"
                    >
                        <Bot size={24} />
                    </motion.button>
                )}
            </AnimatePresence>

            {/* Floating Chat Panel */}
            <AnimatePresence>
                {isOpen && (
                    <motion.div
                        initial={{ opacity: 0, y: 20, scale: 0.95 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 20, scale: 0.95 }}
                        transition={{ type: 'spring', damping: 25, stiffness: 200 }}
                        style={{
                            position: 'fixed',
                            bottom: '1.5rem',
                            right: '1.5rem',
                            width: isMinimized ? '320px' : '380px',
                            height: isMinimized ? '60px' : '520px',
                            borderRadius: '1.25rem',
                            background: 'var(--bg-secondary, white)',
                            border: '1px solid var(--border-color, #e2e8f0)',
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25), 0 0 0 1px rgba(0, 0, 0, 0.05)',
                            zIndex: 1000,
                            display: 'flex',
                            flexDirection: 'column',
                            overflow: 'hidden',
                            transition: 'width 0.3s, height 0.3s',
                        }}
                    >
                        {/* Header */}
                        <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '0.875rem 1rem',
                            background: 'linear-gradient(135deg, #ea580c, #9333ea)',
                            color: 'white',
                            flexShrink: 0,
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                <Bot size={20} />
                                <span style={{ fontWeight: 700, fontSize: '0.875rem' }}>OrdenAI Agent</span>
                            </div>
                            <div style={{ display: 'flex', gap: '0.25rem' }}>
                                <button
                                    onClick={() => setIsMinimized(!isMinimized)}
                                    style={{
                                        background: 'rgba(255,255,255,0.2)',
                                        border: 'none',
                                        borderRadius: '0.375rem',
                                        padding: '0.25rem',
                                        cursor: 'pointer',
                                        color: 'white',
                                        display: 'flex',
                                        alignItems: 'center',
                                    }}
                                >
                                    {isMinimized ? <Maximize2 size={14} /> : <Minimize2 size={14} />}
                                </button>
                                <button
                                    onClick={() => setIsOpen(false)}
                                    style={{
                                        background: 'rgba(255,255,255,0.2)',
                                        border: 'none',
                                        borderRadius: '0.375rem',
                                        padding: '0.25rem',
                                        cursor: 'pointer',
                                        color: 'white',
                                        display: 'flex',
                                        alignItems: 'center',
                                    }}
                                >
                                    <X size={14} />
                                </button>
                            </div>
                        </div>

                        {!isMinimized && (
                            <>
                                {/* Quick Actions (compact) */}
                                <div style={{
                                    display: 'flex',
                                    gap: '0.375rem',
                                    padding: '0.625rem 0.75rem',
                                    overflowX: 'auto',
                                    borderBottom: '1px solid var(--border-color, #e2e8f0)',
                                    flexShrink: 0,
                                }}>
                                    {quickActions.slice(0, 4).map((action) => {
                                        const ActionIcon = action.icon;
                                        return (
                                            <button
                                            key={action.label}
                                            onClick={() => sendMessage(action.prompt)}
                                            disabled={isLoading}
                                            style={{
                                                padding: '0.375rem 0.625rem',
                                                borderRadius: '2rem',
                                                border: '1px solid var(--border-color)',
                                                background: 'var(--bg-tertiary, #f8fafc)',
                                                color: 'var(--text-primary)',
                                                fontSize: '0.6875rem',
                                                fontWeight: 600,
                                                cursor: isLoading ? 'wait' : 'pointer',
                                                whiteSpace: 'nowrap',
                                                opacity: isLoading ? 0.6 : 1,
                                            }}
                                        >
                                            <ActionIcon size={12} /> {action.label}
                                        </button>
                                        );
                                    })}
                                </div>

                                {/* Messages */}
                                <div style={{
                                    flex: 1,
                                    overflowY: 'auto',
                                    padding: '0.75rem',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '0.5rem',
                                }}>
                                    {messages.map((msg) => (
                                        <div
                                            key={msg.id}
                                            style={{
                                                display: 'flex',
                                                justifyContent: msg.role === 'user' ? 'flex-end' : 'flex-start',
                                            }}
                                        >
                                            <div style={{
                                                maxWidth: '85%',
                                                padding: '0.625rem 0.875rem',
                                                borderRadius: msg.role === 'user'
                                                    ? '0.875rem 0.875rem 0.25rem 0.875rem'
                                                    : '0.875rem 0.875rem 0.875rem 0.25rem',
                                                background: msg.role === 'user'
                                                    ? 'linear-gradient(135deg, #c2410c, #9a3412)'
                                                    : 'var(--bg-tertiary, #f1f5f9)',
                                                color: msg.role === 'user' ? 'white' : 'var(--text-primary)',
                                                fontSize: '0.8125rem',
                                                lineHeight: 1.5,
                                                whiteSpace: 'pre-wrap',
                                                wordBreak: 'break-word',
                                            }}>
                                                {msg.content}
                                            </div>
                                        </div>
                                    ))}
                                    {isLoading && (
                                        <div style={{ display: 'flex', padding: '0.5rem 0' }}>
                                            <div style={{
                                                display: 'flex',
                                                gap: '0.25rem',
                                                padding: '0.625rem 0.875rem',
                                                background: 'var(--bg-tertiary, #f1f5f9)',
                                                borderRadius: '0.875rem 0.875rem 0.875rem 0.25rem',
                                            }}>
                                                <span className="agent-typing-dot" style={typingDelayStyle('0s')} />
                                                <span className="agent-typing-dot" style={typingDelayStyle('0.2s')} />
                                                <span className="agent-typing-dot" style={typingDelayStyle('0.4s')} />
                                            </div>
                                        </div>
                                    )}
                                    <div ref={messagesEndRef} />
                                </div>

                                {/* Input */}
                                <div style={{
                                    padding: '0.625rem 0.75rem',
                                    borderTop: '1px solid var(--border-color, #e2e8f0)',
                                    display: 'flex',
                                    gap: '0.5rem',
                                    alignItems: 'center',
                                    flexShrink: 0,
                                }}>
                                    <input
                                        value={input}
                                        onChange={(e) => setInput(e.target.value)}
                                        onKeyDown={handleKeyDown}
                                        placeholder="Ask anything..."
                                        disabled={isLoading}
                                        style={{
                                            flex: 1,
                                            padding: '0.625rem 0.75rem',
                                            borderRadius: '0.625rem',
                                            border: '1px solid var(--border-color)',
                                            background: 'var(--bg-tertiary, #f8fafc)',
                                            color: 'var(--text-primary)',
                                            fontSize: '0.8125rem',
                                            outline: 'none',
                                        }}
                                    />
                                    <button
                                        onClick={() => sendMessage(input)}
                                        disabled={isLoading || !input.trim()}
                                        style={{
                                            width: '2.25rem',
                                            height: '2.25rem',
                                            borderRadius: '0.625rem',
                                            border: 'none',
                                            background: input.trim() ? 'linear-gradient(135deg, #c2410c, #9a3412)' : 'var(--bg-tertiary)',
                                            color: input.trim() ? 'white' : 'var(--text-muted)',
                                            cursor: input.trim() ? 'pointer' : 'not-allowed',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            flexShrink: 0,
                                        }}
                                    >
                                        {isLoading ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                                    </button>
                                </div>
                            </>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Typing dots animation CSS */}
            <style>{`
                .agent-typing-dot {
                    width: 6px;
                    height: 6px;
                    border-radius: 50%;
                    background: var(--text-muted, #94a3b8);
                    animation: agentTypingBounce 1.4s var(--delay, 0s) infinite ease-in-out both;
                }
                @keyframes agentTypingBounce {
                    0%, 80%, 100% { transform: scale(0.6); opacity: 0.4; }
                    40% { transform: scale(1); opacity: 1; }
                }
            `}</style>
        </>
    );
};

export default AgentWidget;
