import React, { useState } from 'react';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { generateMenu } from '../services/aiService';
import { importCanonicalCatalogItems } from '../services/catalogImport';
import { Sparkles, Loader2, CheckCircle, AlertCircle, Save } from 'lucide-react';
import { motion } from 'framer-motion';
import { getErrorMessage } from '../utils/errors';
import { formatMajorCurrency } from '../utils/currency';

interface GeneratedMenuItem {
    name?: string;
    price?: number | string;
    description?: string;
    category?: string;
}

interface GeneratedMenuEnvelope {
    items?: unknown;
    menu?: unknown;
}

const normalizeGeneratedItem = (item: unknown): GeneratedMenuItem | null => {
    if (!item || typeof item !== 'object') return null;
    const record = item as Record<string, unknown>;
    return {
        name: typeof record.name === 'string' ? record.name : undefined,
        price: typeof record.price === 'number' || typeof record.price === 'string' ? record.price : undefined,
        description: typeof record.description === 'string' ? record.description : undefined,
        category: typeof record.category === 'string' ? record.category : undefined,
    };
};

const AIGeneratePage: React.FC = () => {
    const {
        orgId,
        locationId,
        activeOrganization,
        role,
    } = useRestaurantScope();
    const canEditBaseCatalog = role === 'org_owner' || role === 'org_admin';
    const catalogCurrency = activeOrganization?.defaultCurrency || 'USD';
    
    const [prompt, setPrompt] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [generatedItems, setGeneratedItems] = useState<GeneratedMenuItem[]>([]);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);

    const examplePrompts = [
        "Create a Mexican restaurant menu with tacos, burritos, and enchiladas",
        "Generate an Italian restaurant menu with pasta, pizza, and desserts",
        "Create a healthy cafe menu with salads, smoothies, and wraps",
        "Generate a fast food menu with burgers, fries, and drinks",
    ];

    const handleGenerate = async () => {
        if (!prompt.trim()) return;

        setLoading(true);
        setError('');
        setGeneratedItems([]);
        setSaved(false);

        try {
            const result = await generateMenu(prompt);
            console.log('AI Generation Result:', result);

            // Handle different response formats
            const response = result as GeneratedMenuEnvelope | GeneratedMenuItem[];
            let items: unknown;
            if (!Array.isArray(response) && Array.isArray(response.items)) {
                items = response.items;
            } else if (Array.isArray(response)) {
                items = response;
            } else if (!Array.isArray(response) && Array.isArray(response.menu)) {
                items = response.menu;
            } else {
                throw new Error('Unexpected response format from AI service');
            }

            const normalizedItems = (items as unknown[])
                .map(normalizeGeneratedItem)
                .filter((item): item is GeneratedMenuItem => item !== null);

            if (normalizedItems.length === 0) {
                throw new Error('No menu items generated. Please try a different prompt.');
            }

            setGeneratedItems(normalizedItems);
        } catch (err: unknown) {
            console.error('AI generation error:', err);
            setError(getErrorMessage(err, 'Failed to generate menu. Please try again.'));
        } finally {
            setLoading(false);
        }
    };

    const handleSaveToCatalog = async () => {
        if (generatedItems.length === 0) return;
        if (!canEditBaseCatalog || !orgId || !locationId) {
            setError(
                'Only organization owners and administrators can add generated items to the base menu.'
            );
            return;
        }

        setSaving(true);
        setError('');

        try {
            const productsToImport = generatedItems.map((item) => ({
                name: item.name || 'Unnamed Item',
                price: parseFloat(String(item.price ?? 0)) || 0,
                description: item.description || '',
                category: item.category || 'Uncategorized',
                available: true,
            }));

            const result = await importCanonicalCatalogItems({
                orgId,
                locationId,
                currency: catalogCurrency,
                items: productsToImport,
            });

            if (result.errors.length > 0) {
                console.warn('Some items failed to import:', result.errors);
            }
            if (result.success === 0) {
                throw new Error(result.errors[0] || 'No items were imported.');
            }

            setSaved(true);
            setTimeout(() => {
                setGeneratedItems([]);
                setPrompt('');
                setSaved(false);
            }, 2000);
        } catch (err: unknown) {
            console.error('Error saving products:', err);
            setError(getErrorMessage(err, 'Failed to save products to the canonical catalog'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-6">
            {/* Header */}
            <div>
                <h1 className="text-3xl font-bold text-slate-900 mb-2">AI Menu Generator</h1>
                <p className="text-slate-600">Generate restaurant menus using advanced AI technology</p>
            </div>
            {!canEditBaseCatalog ? (
                <p className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm font-medium text-blue-900">
                    Generated items can be reviewed here, but only organization
                    owners and administrators can save them to the base menu.
                    Location managers can configure overrides from Products.
                </p>
            ) : null}

            {/* Main Card */}
            <div className="bg-white rounded-3xl p-8 md:p-10 shadow-sm border border-slate-200">
                <div className="space-y-8">
                    {/* Prompt Input */}
                    <div>
                        <label className="block text-base font-semibold text-slate-800 mb-3">
                            Describe your menu
                        </label>
                        <textarea
                            value={prompt}
                            onChange={(e) => setPrompt(e.target.value)}
                            rows={6}
                            placeholder="e.g., Create a Mexican restaurant menu with tacos, burritos, enchiladas, and traditional desserts. Include prices between $5-$15."
                            className="w-full px-5 py-4 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-400 transition-all bg-slate-50 hover:bg-white resize-none"
                        />
                        <p className="mt-3 text-sm text-slate-600">
                            Be specific about cuisine type, items, and price range for best results
                        </p>
                    </div>

                    {/* Example Prompts */}
                    <div>
                        <p className="text-base font-semibold text-slate-800 mb-3">Example prompts:</p>
                        <div className="flex flex-wrap gap-3">
                            {examplePrompts.map((example, index) => (
                                <button
                                    key={index}
                                    type="button"
                                    onClick={() => setPrompt(example)}
                                    className="px-5 py-3 text-sm bg-slate-100 hover:bg-orange-50 hover:border-orange-300 border-2 border-transparent text-slate-700 hover:text-orange-700 rounded-xl font-medium transition-all duration-200 hover:scale-105 active:scale-95"
                                >
                                    {example}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Generate Button */}
                    <button
                        onClick={handleGenerate}
                        disabled={loading || !prompt.trim()}
                        className="w-full flex items-center justify-center gap-3 px-8 py-5 bg-gradient-to-r from-orange-500 to-orange-600 text-white rounded-xl font-semibold hover:shadow-xl hover:scale-[1.02] transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100 active:scale-95 text-lg"
                    >
                        {loading ? (
                            <>
                                <Loader2 className="animate-spin" size={22} />
                                Generating Menu...
                            </>
                        ) : (
                            <>
                                <Sparkles size={22} />
                                Generate Menu
                            </>
                        )}
                    </button>
                </div>
            </div>

            {/* Error Message */}
            {error && (
                <motion.div
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3"
                >
                    <AlertCircle className="text-red-600 flex-shrink-0 mt-0.5" size={20} />
                    <div>
                        <h3 className="font-semibold text-red-900 mb-1">Error</h3>
                        <p className="text-sm text-red-700">{error}</p>
                    </div>
                </motion.div>
            )}

            {/* Generated Items */}
            {generatedItems.length > 0 && (
                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="bg-white rounded-3xl p-8 md:p-10 shadow-sm border border-slate-200"
                >
                    <div className="flex items-center justify-between mb-8">
                        <div>
                            <h2 className="text-2xl font-bold text-slate-900">
                                Generated Menu ({generatedItems.length} items)
                            </h2>
                            <p className="text-sm text-slate-600 mt-1">
                                Review the items below and save them to your menu
                            </p>
                        </div>
                        <button
                            onClick={handleSaveToCatalog}
                            disabled={saving || saved || !canEditBaseCatalog}
                            className="flex items-center gap-2.5 px-8 py-4 bg-gradient-to-r from-green-500 to-green-600 text-white rounded-xl font-semibold hover:shadow-xl hover:scale-105 transition-all duration-200 disabled:opacity-50 disabled:hover:scale-100 active:scale-95"
                        >
                            {saved ? (
                                <>
                                    <CheckCircle size={22} />
                                    Saved!
                                </>
                            ) : saving ? (
                                <>
                                    <Loader2 className="animate-spin" size={22} />
                                    Saving...
                                </>
                            ) : (
                                <>
                                    <Save size={22} />
                                    Save All to Menu
                                </>
                            )}
                        </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {generatedItems.map((item, index) => (
                            <motion.div
                                key={index}
                                initial={{ opacity: 0, scale: 0.95 }}
                                animate={{ opacity: 1, scale: 1 }}
                                transition={{ delay: index * 0.05 }}
                                className="border border-slate-200 rounded-xl p-4 hover:shadow-md transition-shadow"
                            >
                                <div className="flex items-start justify-between mb-2">
                                    <h3 className="font-semibold text-slate-900">{item.name || 'Unnamed Item'}</h3>
                                    <span className="text-lg font-bold text-orange-600">
                                        {formatMajorCurrency(
                                            parseFloat(String(item.price || 0)) || 0,
                                            catalogCurrency
                                        )}
                                    </span>
                                </div>
                                {item.description && (
                                    <p className="text-sm text-slate-600 mb-2 line-clamp-2">{item.description}</p>
                                )}
                                {item.category && (
                                    <span className="inline-block text-xs px-2 py-1 bg-slate-100 text-slate-700 rounded-full">
                                        {item.category}
                                    </span>
                                )}
                            </motion.div>
                        ))}
                    </div>
                </motion.div>
            )}
        </div>
    );
};

export default AIGeneratePage;

