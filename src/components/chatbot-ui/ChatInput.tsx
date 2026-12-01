import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Send, Mic, MicOff } from 'lucide-react';
import type { ChatbotConfig } from '../../types';

interface ChatInputProps {
    input: string;
    setInput: (value: string) => void;
    handleSend: (message?: string) => void;
    toggleVoiceRecognition: () => void;
    isListening: boolean;
    hasVoiceSupport: boolean;
    isMobile: boolean;
    config: ChatbotConfig | null;
    inputRef: React.RefObject<HTMLInputElement | null>;
    languageCode: string;
}

// iOS Safari + Chromium mobile: visualViewport shrinks when the on-screen
// keyboard opens. We mirror that shrink as extra bottom padding on the sticky
// input so the field stays above the keyboard. Chromium's env(keyboard-inset-height)
// handles this declaratively; Safari needs this JS fallback.
const useKeyboardOffset = (enabled: boolean): number => {
    const [offset, setOffset] = useState(0);
    useEffect(() => {
        if (!enabled || typeof window === 'undefined' || !window.visualViewport) return;
        const vv = window.visualViewport;
        const update = () => {
            const delta = window.innerHeight - vv.height - vv.offsetTop;
            setOffset(delta > 40 ? delta : 0);
        };
        update();
        vv.addEventListener('resize', update);
        vv.addEventListener('scroll', update);
        return () => {
            vv.removeEventListener('resize', update);
            vv.removeEventListener('scroll', update);
        };
    }, [enabled]);
    return offset;
};

const ChatInput: React.FC<ChatInputProps> = ({
    input,
    setInput,
    handleSend,
    toggleVoiceRecognition,
    isListening,
    hasVoiceSupport,
    isMobile,
    config,
    inputRef,
    languageCode,
}) => {
    const { i18n } = useTranslation();
    const t = useMemo(
        () => i18n.getFixedT(languageCode),
        [i18n, languageCode]
    );
    const primaryColor = config?.primaryColor || '#f97316';
    const keyboardOffset = useKeyboardOffset(isMobile);

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter' && input.trim()) {
            handleSend();
        }
    };

    return (
        <div
            className={`flex items-center shrink-0 z-10 ${isMobile ? 'sticky bottom-0 bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl border-t border-white/10' : 'relative bg-transparent mt-2'}`}
            style={{
                padding: isMobile
                    ? '1rem'
                    : '0.75rem 1rem 1.25rem 1rem',
                // Prefer env(keyboard-inset-height) where supported (Chromium with
                // navigator.virtualKeyboard.overlaysContent), fall back to the JS
                // visualViewport delta for iOS, and finally safe-area-inset-bottom.
                paddingBottom: isMobile
                    ? `max(1rem, ${keyboardOffset}px, env(keyboard-inset-height, 0px), env(safe-area-inset-bottom, 0px))`
                    : undefined,
                gap: '0.75rem',
                transition: 'padding-bottom 0.15s ease-out',
            }}
        >
            <div className={`flex-1 flex items-center gap-2 p-1.5 rounded-full border border-black/5 dark:border-white/10 bg-white shadow-sm dark:bg-slate-800 focus-within:ring-2 focus-within:ring-orange-500/20 focus-within:border-orange-500/50 transition-all duration-300 ${!isMobile && 'shadow-lg'}`}>
                {/* Voice Recognition Button */}
                {hasVoiceSupport && (
                    <button
                        type="button"
                        onClick={toggleVoiceRecognition}
                        className={`w-11 h-11 min-w-11 flex items-center justify-center rounded-full transition-all duration-300 ${isListening ? 'bg-red-500 text-white animate-pulse shadow-md shadow-red-500/30' : 'bg-transparent hover:bg-black/5 dark:hover:bg-white/5 text-slate-500'}`}
                        style={{ color: !isListening ? primaryColor : undefined }}
                        title={isListening ? t('chatbot.voice_stop') : t('chatbot.voice_start')}
                        aria-label={isListening ? t('chatbot.voice_stop') : t('chatbot.voice_start')}
                    >
                        {isListening ? (
                            <MicOff size={20} strokeWidth={2.5} />
                        ) : (
                            <Mic size={20} strokeWidth={2.5} />
                        )}
                    </button>
                )}
                
                <input
                    ref={inputRef}
                    type="text"
                    inputMode="text"
                    enterKeyHint="send"
                    autoComplete="off"
                    value={input}
                    onChange={e => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={isListening ? t('chatbot.listening_placeholder') : t('chatbot.input_placeholder')}
                    className="flex-1 min-w-0 bg-transparent border-none outline-none text-slate-900 dark:text-white px-2 placeholder:text-slate-400 text-base"
                />
                
                <button
                    type="button"
                    onClick={() => handleSend()}
                    disabled={!input.trim()}
                    aria-label={t('agents.send')}
                    className={`w-11 h-11 min-w-11 min-h-11 flex items-center justify-center rounded-full transition-all duration-300 ${input.trim() ? 'shadow-md scale-100 hover:scale-105 active:scale-95' : 'opacity-50 cursor-not-allowed'}`}
                    style={{
                        background: input.trim()
                            ? config?.primaryColor
                                ? `linear-gradient(135deg, ${config.primaryColor} 0%, ${config.primaryColor}E6 100%)`
                                : 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)'
                            : 'var(--bg-secondary)',
                        color: input.trim() ? 'white' : 'var(--text-muted)',
                        boxShadow: input.trim() && primaryColor ? `0 4px 12px ${primaryColor}40` : undefined
                    }}
                >
                    <Send size={18} strokeWidth={2.5} className={input.trim() ? "translate-x-0.5" : ""} />
                </button>
            </div>
        </div>
    );
};

export default ChatInput;
