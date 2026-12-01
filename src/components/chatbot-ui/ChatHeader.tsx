import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ShoppingCart, Facebook, Instagram, Twitter, Music } from 'lucide-react';
import type { ChatbotConfig } from '../../types';
import { ORDER_AGENT_LANGUAGES } from '../../utils/languages';

interface ChatHeaderProps {
    config: ChatbotConfig | null;
    isMobile: boolean;
    supportedLanguages: string[];
    currentLanguage: string;
    translationLanguage: string;
    onLanguageChange: (languageCode: string) => void;
}

const ChatHeader: React.FC<ChatHeaderProps> = ({
    config,
    isMobile,
    supportedLanguages,
    currentLanguage,
    translationLanguage,
    onLanguageChange,
}) => {
    const { i18n } = useTranslation();
    const t = useMemo(
        () => i18n.getFixedT(translationLanguage),
        [i18n, translationLanguage]
    );
    const availableLanguages = ORDER_AGENT_LANGUAGES.filter(language => supportedLanguages.includes(language.code));
    return (
        <div 
            className="flex items-center shrink-0 relative z-10 shadow-lg backdrop-blur-xl border-b border-white/10"
            style={{
                padding: isMobile ? '1rem' : '1.25rem 1.5rem',
                paddingTop: isMobile ? 'max(1rem, env(safe-area-inset-top, 0px))' : undefined,
                background: config?.primaryColor
                    ? `linear-gradient(135deg, ${config.primaryColor}E6 0%, ${config.primaryColor}99 100%)`
                    : 'linear-gradient(135deg, rgba(249, 115, 22, 0.9) 0%, rgba(234, 88, 12, 0.6) 100%)',
                color: 'white',
                gap: isMobile ? '0.75rem' : '1rem'
            }}
        >
            <div className="flex items-center justify-center bg-white/20 p-2 rounded-xl backdrop-blur-md shadow-inner">
                <ShoppingCart size={isMobile ? 22 : 26} strokeWidth={2.5} />
            </div>
            
            <div className="flex-1 min-w-0">
                <h3 className="m-0 font-extrabold leading-tight truncate text-lg md:text-xl drop-shadow-md">
                    {config?.restaurantName || t('chatbot.default_title')}
                </h3>
                <p className="m-0 text-xs md:text-sm font-medium text-white/80 truncate mt-0.5">
                    {t('chatbot.help_hint')}
                </p>
            </div>

            {availableLanguages.length > 1 && (
                <select
                    value={currentLanguage}
                    onChange={(event) => onLanguageChange(event.target.value)}
                    aria-label={t('chatbot.language_selector', { defaultValue: 'Choose ordering language' })}
                    className="bg-white/15 text-white border border-white/25 rounded-xl px-2.5 py-2 text-xs font-bold outline-none max-w-[120px]"
                    style={{ colorScheme: 'dark' }}
                >
                    {availableLanguages.map(language => (
                        <option key={language.code} value={language.code} style={{ color: '#0f172a' }}>
                            {language.nativeLabel}
                        </option>
                    ))}
                </select>
            )}

            {config?.socialLinks && (config.socialLinks.facebook || config.socialLinks.instagram || config.socialLinks.twitter || config.socialLinks.tiktok) && (
                <div className="flex gap-2 items-center bg-black/10 rounded-full px-3 py-1.5 backdrop-blur-sm">
                    {config.socialLinks.facebook && (
                        <a href={config.socialLinks.facebook} target="_blank" rel="noopener noreferrer" className="text-white opacity-90 hover:opacity-100 hover:scale-110 transition-all">
                            <Facebook size={18} strokeWidth={2} />
                        </a>
                    )}
                    {config.socialLinks.instagram && (
                        <a href={config.socialLinks.instagram} target="_blank" rel="noopener noreferrer" className="text-white opacity-90 hover:opacity-100 hover:scale-110 transition-all">
                            <Instagram size={18} strokeWidth={2} />
                        </a>
                    )}
                    {config.socialLinks.twitter && (
                        <a href={config.socialLinks.twitter} target="_blank" rel="noopener noreferrer" className="text-white opacity-90 hover:opacity-100 hover:scale-110 transition-all">
                            <Twitter size={18} strokeWidth={2} />
                        </a>
                    )}
                    {config.socialLinks.tiktok && (
                        <a href={config.socialLinks.tiktok} target="_blank" rel="noopener noreferrer" className="text-white opacity-90 hover:opacity-100 hover:scale-110 transition-all">
                            <Music size={18} strokeWidth={2} />
                        </a>
                    )}
                </div>
            )}
        </div>
    );
};

export default ChatHeader;
