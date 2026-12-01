import React from 'react';
import { useTranslation } from 'react-i18next';
import { Globe, ChevronDown } from 'lucide-react';
import { ORDER_AGENT_LANGUAGES } from '../utils/languages';
import { useLocation, useNavigate } from 'react-router';
import {
    getMarketingLocaleFromPath,
    getMarketingPath,
    normalizeLocaleCode,
} from '../utils/localeRouting';

const LanguageSwitcher: React.FC = () => {
    const { i18n, t } = useTranslation();
    const location = useLocation();
    const navigate = useNavigate();

    const changeLanguage = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const lng = e.target.value;
        void i18n.changeLanguage(lng);
        localStorage.setItem('i18nextLng', lng);

        if (getMarketingLocaleFromPath(location.pathname)) {
            navigate({
                pathname: getMarketingPath(lng),
                hash: location.hash,
            });
        }
    };

    return (
        <div className="language-switcher-root">
            <Globe className="language-switcher-icon" size={16} aria-hidden="true" />
            <select
                value={normalizeLocaleCode(i18n.resolvedLanguage || i18n.language)}
                onChange={changeLanguage}
                aria-label={t('dashboard.select_language', 'Seleccionar Idioma')}
                title={t('dashboard.select_language', 'Seleccionar Idioma')}
                className="language-switcher-select"
            >
                {ORDER_AGENT_LANGUAGES.map(language => (
                    <option key={language.code} value={language.code}>
                        {language.nativeLabel} ({language.code})
                    </option>
                ))}
            </select>
            <ChevronDown className="language-switcher-chevron" size={14} aria-hidden="true" />
        </div>
    );
};

export default LanguageSwitcher;
