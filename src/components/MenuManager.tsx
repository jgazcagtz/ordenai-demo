import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generateMenu } from '../services/aiService';
import { scrapeMenu } from '../services/scrapingService';
import { getErrorMessage } from '../utils/errors';
import { useRestaurantScope } from '../hooks/useRestaurantScope';

interface MenuItem {
    name: string;
    price: number;
    description: string;
}

const MenuManager: React.FC = () => {
    const { t } = useTranslation();
    const { orgId, locationId } = useRestaurantScope();
    const [url, setUrl] = useState('');
    const [prompt, setPrompt] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [scrapedItems, setScrapedItems] = useState<MenuItem[]>([]);
    const [generatedItems, setGeneratedItems] = useState<MenuItem[]>([]);

    const handleScrape = async () => {
        setLoading(true);
        setError('');
        setScrapedItems([]);

        try {
            const result = await scrapeMenu(url, { orgId, locationId });

            if (result.items && result.items.length > 0) {
                setScrapedItems(result.items);
                console.log('✅ Scraped items:', result.items);
            } else {
                setError(result.message || 'No menu items found on this website.');
            }
        } catch (err: unknown) {
            console.error('Scraping error:', err);
            setError(getErrorMessage(err, 'Failed to scrape website'));
        } finally {
            setLoading(false);
        }
    };

    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            console.log('File uploaded:', file.name);
            // TODO: Implement Excel parsing
        }
    };

    const handleAIGenerate = async () => {
        setLoading(true);
        setError('');
        setGeneratedItems([]);

        try {
            const menu = await generateMenu(prompt) as { items?: MenuItem[] };
            console.log('✅ Generated Menu:', menu);

            if (Array.isArray(menu.items)) {
                setGeneratedItems(menu.items);
            } else {
                setError('No menu items generated. Please try a different prompt.');
            }
        } catch (err: unknown) {
            console.error('AI generation error:', err);
            setError(getErrorMessage(err, 'Failed to generate menu'));
        } finally {
            setLoading(false);
        }
    };

    const renderMenuItems = (items: MenuItem[], title: string) => {
        if (items.length === 0) return null;

        return (
            <div className="card" style={{ marginTop: '2rem' }}>
                <h3>{title}</h3>
                <div style={{ maxHeight: '400px', overflowY: 'auto' }}>
                    {items.map((item, index) => (
                        <div key={index} style={{
                            padding: '1rem',
                            borderBottom: '1px solid var(--border-color)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'flex-start'
                        }}>
                            <div style={{ flex: 1 }}>
                                <strong>{item.name}</strong>
                                {item.description && (
                                    <p style={{ margin: '0.5rem 0 0 0', fontSize: '0.9rem', opacity: 0.8 }}>
                                        {item.description}
                                    </p>
                                )}
                            </div>
                            <div style={{ fontWeight: 'bold', marginLeft: '1rem' }}>
                                ${item.price.toFixed(2)}
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        );
    };

    return (
        <div className="menu-manager">
            <div className="card">
                <h3>{t('dashboard.menu_manager')}</h3>

                {error && (
                    <div style={{
                        padding: '1rem',
                        backgroundColor: 'var(--error-bg, #fee)',
                        color: 'var(--error-color, #c00)',
                        borderRadius: '8px',
                        marginBottom: '1rem'
                    }}>
                        {error}
                    </div>
                )}

                <div className="input-group">
                    <label>{t('dashboard.scrape_website')}</label>
                    <div style={{ display: 'flex', gap: '1rem' }}>
                        <input
                            type="url"
                            placeholder="https://restaurant.com"
                            value={url}
                            onChange={(e) => setUrl(e.target.value)}
                        />
                        <button onClick={handleScrape} disabled={loading || !url}>
                            {loading ? '⏳ Scraping...' : t('dashboard.scrape_website')}
                        </button>
                    </div>
                </div>

                <div className="input-group">
                    <label>{t('dashboard.upload_file')}</label>
                    <input
                        type="file"
                        accept=".csv,text/csv"
                        onChange={handleFileUpload}
                    />
                </div>
            </div>

            <div className="card" style={{ marginTop: '2rem' }}>
                <h3>{t('dashboard.ai_generator')}</h3>
                <p>{t('landing.feature_ai_menu_desc')}</p>
                <textarea
                    rows={4}
                    placeholder={t('dashboard.ai_prompt_placeholder')}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                />
                <button onClick={handleAIGenerate} disabled={loading || !prompt}>
                    {loading ? '⏳ Generating...' : t('dashboard.generate_button')}
                </button>
            </div>

            {renderMenuItems(scrapedItems, 'Scraped Menu Items')}
            {renderMenuItems(generatedItems, 'AI Generated Menu')}
        </div>
    );
};

export default MenuManager;
