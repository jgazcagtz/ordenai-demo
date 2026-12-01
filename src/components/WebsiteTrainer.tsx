import React, { useState, useEffect } from 'react';
import { Globe, Link as LinkIcon, Sparkles, AlertCircle, CheckCircle, Loader2, Plus, Edit2, Trash2, Upload, FileText, Save, X, RefreshCw, Brain } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { scrapeMenu } from '../services/scrapingService';
import { updateChatbotConfig, trainChatbot } from '../services/chatbotConfig';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { getCatalogWorkspace } from '../services/enterpriseApi';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { getErrorMessage } from '../utils/errors';
import type { ChatbotConfig } from '../types';
import { formatMinorCurrency } from '../utils/currency';

interface WebsiteTrainerProps {
    restaurantId: string;
    isDemoMode?: boolean;
    onTrainingComplete?: (trainingData: string[]) => void;
    config?: ChatbotConfig | null;
}

type TrainerDeleteRequest =
    | { type: 'training'; index: number; preview: string }
    | { type: 'prompt'; index: number; preview: string };

interface ScrapedProduct {
    name?: string;
    price?: number | string;
    description?: string;
    category?: string;
}

const WebsiteTrainer: React.FC<WebsiteTrainerProps> = ({
    restaurantId, 
    isDemoMode = false, 
    onTrainingComplete,
    config 
}) => {
    const { orgId, locationId } = useRestaurantScope();
    const [websiteUrl, setWebsiteUrl] = useState('');
    const [loading, setLoading] = useState(false);
    const [message, setMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
    const [trainingData, setTrainingData] = useState<string[]>([]);
    const [editingIndex, setEditingIndex] = useState<number | null>(null);
    const [editValue, setEditValue] = useState('');
    const [newTrainingItem, setNewTrainingItem] = useState('');
    const [specialPrompts, setSpecialPrompts] = useState<string[]>([]);
    const [newPrompt, setNewPrompt] = useState('');
    const [isGeneratingFromMenu, setIsGeneratingFromMenu] = useState(false);
    const [deleteRequest, setDeleteRequest] = useState<TrainerDeleteRequest | null>(null);
    const [deleteLoading, setDeleteLoading] = useState(false);

    // Load existing training data and special prompts from config
    useEffect(() => {
        if (config?.trainingData) {
            setTrainingData(config.trainingData);
        }
        if (config?.customInstructions) {
            setSpecialPrompts([config.customInstructions]);
        }
    }, [config]);

    const showMessage = (type: 'success' | 'error' | 'info', text: string) => {
        setMessage({ type, text });
        setTimeout(() => setMessage(null), 7000);
    };

    const saveTrainingData = async (data: string[], prompts: string[] = specialPrompts) => {
        try {
            if (isDemoMode) {
                const demoConfig = JSON.parse(localStorage.getItem('demo_chatbot_config') || '{}');
                demoConfig.trainingData = data;
                demoConfig.customInstructions = prompts.join('\n');
                localStorage.setItem('demo_chatbot_config', JSON.stringify(demoConfig));
                if (onTrainingComplete) onTrainingComplete(data);
            } else {
                await updateChatbotConfig(restaurantId, {
                    trainingData: data,
                    customInstructions: prompts.join('\n')
                });
                // Also train the chatbot
                await trainChatbot(restaurantId, data);
                if (onTrainingComplete) onTrainingComplete(data);
            }
            showMessage('success', 'Datos de entrenamiento guardados exitosamente');
        } catch (error: unknown) {
            console.error('Error saving training data:', error);
            showMessage('error', `Error al guardar: ${getErrorMessage(error, 'Error desconocido')}`);
        }
    };

    const handleScrape = async () => {
        if (!websiteUrl) {
            showMessage('error', 'Por favor ingresa una URL válida');
            return;
        }

        try {
            new URL(websiteUrl);
        } catch {
            showMessage('error', 'Por favor ingresa una URL válida (debe comenzar con http:// o https://)');
            return;
        }

        setLoading(true);
        setMessage({ type: 'info', text: 'Analizando tu sitio web... Esto puede tomar unos momentos.' });

        try {
            const result = await scrapeMenu(websiteUrl, { orgId, locationId });
            
            if (result.error) {
                showMessage('error', `Error: ${result.error}`);
                return;
            }

            const training: string[] = [];
            
            if (result.restaurantName) {
                training.push(`Nombre del restaurante: ${result.restaurantName}`);
            }
            if (result.description) {
                training.push(`Descripción: ${result.description}`);
            }
            if (result.address) {
                training.push(`Dirección: ${result.address}`);
            }
            if (result.phone) {
                training.push(`Teléfono: ${result.phone}`);
            }
            if (result.email) {
                training.push(`Email: ${result.email}`);
            }
            if (result.hours) {
                training.push(`Horarios: ${result.hours}`);
            }

            if (result.products && result.products.length > 0) {
                training.push(`\nProductos del menú:`);
                result.products.forEach((product: ScrapedProduct) => {
                    let productInfo = `- ${product.name}`;
                    if (product.price) productInfo += `: $${product.price}`;
                    if (product.description) productInfo += ` - ${product.description}`;
                    if (product.category) productInfo += ` (${product.category})`;
                    training.push(productInfo);
                });
            }

            if (result.textContent && result.textContent.length > 0) {
                training.push('\nInformación adicional del sitio web:');
                result.textContent.slice(0, 10).forEach((text: string) => {
                    if (text && text.length > 20) {
                        training.push(text);
                    }
                });
            }

            // Merge with existing training data
            const mergedData = [...trainingData, ...training];
            setTrainingData(mergedData);
            await saveTrainingData(mergedData);

            showMessage('success', `¡Entrenamiento completado! Se extrajo información de ${result.products?.length || 0} productos y datos del restaurante.`);
        } catch (error: unknown) {
            console.error('Error scraping website:', error);
            showMessage('error', `Error al analizar el sitio web: ${getErrorMessage(error, 'Error desconocido')}`);
        } finally {
            setLoading(false);
        }
    };

    const handleGenerateFromMenu = async () => {
        setIsGeneratingFromMenu(true);
        setMessage({ type: 'info', text: 'Generando datos de entrenamiento desde tu menú, categorías y configuración...' });

        try {
            if (!orgId || !locationId) {
                throw new Error(
                    'Select an organization and location before generating menu training data.'
                );
            }
            const workspace = await getCatalogWorkspace({
                orgId,
                locationId,
            });
            const products = workspace.items.map((item) => item.effective);
            const categories = Array.from(new Set(
                products
                    .map((product) => product.categoryId)
                    .filter(Boolean)
            ));

            const generatedData: string[] = [];

            // Restaurant information from config
            if (config?.restaurantName) {
                generatedData.push(`Nombre del restaurante: ${config.restaurantName}`);
                generatedData.push(`Bienvenido a ${config.restaurantName}`);
                generatedData.push(`En ${config.restaurantName} ofrecemos comida de calidad y excelente servicio`);
            }
            if (config?.restaurantAddress) {
                generatedData.push(`Dirección: ${config.restaurantAddress}`);
            }
            if (config?.restaurantPhone) {
                generatedData.push(`Teléfono: ${config.restaurantPhone}`);
            }
            if (config?.restaurantEmail) {
                generatedData.push(`Email: ${config.restaurantEmail}`);
            }
            if (config?.restaurantWebsite) {
                generatedData.push(`Sitio web: ${config.restaurantWebsite}`);
            }

            // Categories information
            if (categories.length > 0) {
                generatedData.push(`\nCategorías disponibles:`);
                categories.forEach(categoryId => {
                    const categoryProducts = products.filter(
                        product => product.categoryId === categoryId
                    );
                    generatedData.push(
                        `- ${categoryId}: ${categoryProducts.length} productos disponibles`
                    );
                });
            }

            // Products with prices
            if (products.length > 0) {
                generatedData.push(`\nMenú completo:`);
                products.forEach(product => {
                    let productInfo = `- ${product.name}`;
                    productInfo += `: ${formatMinorCurrency(
                        product.priceMinor,
                        product.currency
                    )}`;
                    if (product.description) {
                        productInfo += ` - ${product.description}`;
                    }
                    if (product.categoryId) {
                        productInfo += ` (Categoría: ${product.categoryId})`;
                    }
                    if (!product.available) {
                        productInfo += ` [NO DISPONIBLE]`;
                    }
                    generatedData.push(productInfo);
                });

                // Price ranges
                const prices = products
                    .filter(product =>
                        product.available &&
                        product.currency === workspace.currency
                    )
                    .map(product => product.priceMinor);
                if (prices.length > 0) {
                    const minPrice = Math.min(...prices);
                    const maxPrice = Math.max(...prices);
                    generatedData.push(
                        `\nRango de precios: Desde ${formatMinorCurrency(
                            minPrice,
                            workspace.currency
                        )} hasta ${formatMinorCurrency(
                            maxPrice,
                            workspace.currency
                        )}`
                    );
                }

                // Popular items (if we had order data, we'd use that - for now, just mention available items)
                const availableProducts = products.filter(p => p.available);
                if (availableProducts.length > 0) {
                    generatedData.push(`\nTenemos ${availableProducts.length} productos disponibles actualmente`);
                }
            }

            // Payment methods
            if (config?.paymentMethods) {
                const paymentMethods: string[] = [];
                if (config.paymentMethods.cash) paymentMethods.push('efectivo');
                if (config.paymentMethods.paypal?.enabled) paymentMethods.push('PayPal');
                if (config.paymentMethods.mercadoPago?.enabled) paymentMethods.push('Mercado Pago');
                if (paymentMethods.length > 0) {
                    generatedData.push(`\nMétodos de pago aceptados: ${paymentMethods.join(', ')}`);
                }
            }

            // Order types
            if (config?.orderTypes) {
                const orderTypes: string[] = [];
                if (config.orderTypes.dineIn) orderTypes.push('comer aquí');
                if (config.orderTypes.delivery) orderTypes.push('entrega a domicilio');
                if (config.orderTypes.pickup) orderTypes.push('para llevar');
                if (orderTypes.length > 0) {
                    generatedData.push(`\nTipos de pedido disponibles: ${orderTypes.join(', ')}`);
                }
            }

            // Merge with existing training data (avoid duplicates)
            const mergedData = [...trainingData];
            generatedData.forEach(newItem => {
                if (!mergedData.includes(newItem)) {
                    mergedData.push(newItem);
                }
            });

            setTrainingData(mergedData);
            await saveTrainingData(mergedData);
            showMessage('success', `Generados ${generatedData.length} datos de entrenamiento desde tu menú y configuración`);
        } catch (error: unknown) {
            console.error('Error generating from menu:', error);
            showMessage('error', `Error al generar datos: ${getErrorMessage(error, 'Error desconocido')}`);
        } finally {
            setIsGeneratingFromMenu(false);
        }
    };

    const handleAddTrainingItem = () => {
        if (!newTrainingItem.trim()) return;
        const updated = [...trainingData, newTrainingItem.trim()];
        setTrainingData(updated);
        setNewTrainingItem('');
        saveTrainingData(updated);
    };

    const handleEditTrainingItem = (index: number) => {
        setEditingIndex(index);
        setEditValue(trainingData[index]);
    };

    const handleSaveEdit = () => {
        if (editingIndex === null || !editValue.trim()) return;
        const updated = [...trainingData];
        updated[editingIndex] = editValue.trim();
        setTrainingData(updated);
        setEditingIndex(null);
        setEditValue('');
        saveTrainingData(updated);
    };

    const handleDeleteTrainingItem = (index: number) => {
        setDeleteRequest({ type: 'training', index, preview: trainingData[index] || '' });
    };

    const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;

        if (!file.name.endsWith('.txt')) {
            showMessage('error', 'Por favor sube un archivo .txt');
            return;
        }

        try {
            const text = await file.text();
            const lines = text.split('\n').filter(line => line.trim().length > 0);
            
            if (lines.length === 0) {
                showMessage('error', 'El archivo está vacío');
                return;
            }

            const updated = [...trainingData, ...lines];
            setTrainingData(updated);
            await saveTrainingData(updated);
            showMessage('success', `${lines.length} líneas agregadas desde el archivo`);
        } catch (error: unknown) {
            console.error('Error reading file:', error);
            showMessage('error', `Error al leer el archivo: ${getErrorMessage(error)}`);
        }

        // Reset input
        event.target.value = '';
    };

    const handleAddPrompt = () => {
        if (!newPrompt.trim()) return;
        const updated = [...specialPrompts, newPrompt.trim()];
        setSpecialPrompts(updated);
        setNewPrompt('');
        saveTrainingData(trainingData, updated);
    };

    const handleDeletePrompt = (index: number) => {
        setDeleteRequest({ type: 'prompt', index, preview: specialPrompts[index] || '' });
    };

    const confirmDelete = async () => {
        if (!deleteRequest) return;

        setDeleteLoading(true);
        try {
            if (deleteRequest.type === 'training') {
                const updated = trainingData.filter((_, i) => i !== deleteRequest.index);
                setTrainingData(updated);
                setEditingIndex(null);
                setEditValue('');
                await saveTrainingData(updated);
            } else {
                const updated = specialPrompts.filter((_, i) => i !== deleteRequest.index);
                setSpecialPrompts(updated);
                await saveTrainingData(trainingData, updated);
            }
            setDeleteRequest(null);
        } finally {
            setDeleteLoading(false);
        }
    };

    const getMessageColor = () => {
        if (!message) return {};
        switch (message.type) {
            case 'success':
                return { background: 'var(--success-bg)', color: 'var(--success-color)' };
            case 'error':
                return { background: 'var(--error-bg)', color: 'var(--error-color)' };
            case 'info':
                return { background: 'var(--blue-50)', color: 'var(--blue-700)' };
        }
    };

    const getMessageIcon = () => {
        if (!message) return null;
        switch (message.type) {
            case 'success':
                return <CheckCircle size={20} />;
            case 'error':
                return <AlertCircle size={20} />;
            case 'info':
                return <Loader2 size={20} className="animate-spin" />;
        }
    };

    return (
        <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
            {/* Message Banner */}
            {message && (
                <motion.div
                    initial={{ opacity: 0, y: -20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -20 }}
                    style={{
                        padding: '1rem 1.5rem',
                        marginBottom: '1.5rem',
                        borderRadius: '0.75rem',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.75rem',
                        ...getMessageColor()
                    }}
                >
                    {getMessageIcon()}
                    <span style={{ fontWeight: 500 }}>{message.text}</span>
                </motion.div>
            )}

            {/* Auto-Generate from Menu Section */}
            <div className="card" style={{ marginBottom: '2rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
                    <Brain size={24} style={{ color: 'var(--orange-500)' }} />
                    <h3 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 700 }}>Generar desde Menú</h3>
                </div>
                <p style={{ color: 'var(--text-secondary)', marginBottom: '1.5rem' }}>
                    Genera automáticamente datos de entrenamiento desde tus productos, categorías, precios y configuración del restaurante.
                </p>
                <motion.button
                    whileHover={{ scale: isGeneratingFromMenu ? 1 : 1.02 }}
                    whileTap={{ scale: isGeneratingFromMenu ? 1 : 0.98 }}
                    onClick={handleGenerateFromMenu}
                    disabled={isGeneratingFromMenu}
                    style={{
                        padding: '0.875rem 1.5rem',
                        background: isGeneratingFromMenu
                            ? 'var(--slate-300)'
                            : 'linear-gradient(135deg, var(--orange-500), var(--orange-600))',
                        color: 'white',
                        border: 'none',
                        borderRadius: '0.75rem',
                        fontWeight: 600,
                        cursor: isGeneratingFromMenu ? 'not-allowed' : 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem'
                    }}
                >
                    {isGeneratingFromMenu ? (
                        <>
                            <Loader2 size={18} className="animate-spin" />
                            Generando...
                        </>
                    ) : (
                        <>
                            <RefreshCw size={18} />
                            Generar desde Menú
                        </>
                    )}
                </motion.button>
            </div>

            {/* Website Scraping Section */}
            <div className="card" style={{ marginBottom: '2rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
                    <Sparkles size={24} style={{ color: 'var(--orange-500)' }} />
                    <h3 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 700 }}>Entrenar con tu Sitio Web</h3>
                </div>
                <p style={{ color: 'var(--text-secondary)', marginBottom: '1.5rem' }}>
                    Ingresa la URL de tu sitio web y extraeremos automáticamente la información de tu menú, productos y datos del restaurante.
                </p>

                <div style={{ marginBottom: '1rem' }}>
                    <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                        <Globe size={16} style={{ display: 'inline', marginRight: '0.5rem', verticalAlign: 'middle' }} />
                        URL del Sitio Web
                    </label>
                    <div style={{ display: 'flex', gap: '0.75rem' }}>
                        <input
                            type="url"
                            value={websiteUrl}
                            onChange={(e) => setWebsiteUrl(e.target.value)}
                            placeholder="https://tu-restaurante.com"
                            disabled={loading}
                            style={{
                                flex: 1,
                                padding: '0.875rem 1rem',
                                border: '2px solid var(--border-color)',
                                borderRadius: '0.75rem',
                                fontSize: '1rem',
                                outline: 'none'
                            }}
                            onKeyDown={(e) => e.key === 'Enter' && handleScrape()}
                        />
                        <motion.button
                            whileHover={{ scale: loading ? 1 : 1.02 }}
                            whileTap={{ scale: loading ? 1 : 0.98 }}
                            onClick={handleScrape}
                            disabled={loading || !websiteUrl}
                            style={{
                                padding: '0.875rem 1.5rem',
                                background: loading || !websiteUrl
                                    ? 'var(--slate-300)'
                                    : 'linear-gradient(135deg, var(--orange-500), var(--orange-600))',
                                color: 'white',
                                border: 'none',
                                borderRadius: '0.75rem',
                                fontWeight: 600,
                                cursor: loading || !websiteUrl ? 'not-allowed' : 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.5rem',
                                whiteSpace: 'nowrap'
                            }}
                        >
                            {loading ? (
                                <>
                                    <Loader2 size={18} className="animate-spin" />
                                    Analizando...
                                </>
                            ) : (
                                <>
                                    <LinkIcon size={18} />
                                    Analizar Sitio
                                </>
                            )}
                        </motion.button>
                    </div>
                </div>
            </div>

            {/* Special Prompts Section */}
            <div className="card" style={{ marginBottom: '2rem' }}>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <FileText size={20} />
                    Prompts Especiales / Instrucciones Personalizadas
                </h3>
                <p style={{ color: 'var(--text-secondary)', marginBottom: '1rem', fontSize: '0.875rem' }}>
                    Agrega instrucciones especiales que el chatbot debe seguir. Estas ayudan a personalizar el comportamiento del chatbot.
                </p>
                
                <div style={{ marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <textarea
                            value={newPrompt}
                            onChange={(e) => setNewPrompt(e.target.value)}
                            placeholder="Ejemplo: Siempre menciona que aceptamos pedidos por WhatsApp. Sé amable y profesional..."
                            style={{
                                flex: 1,
                                padding: '0.875rem',
                                border: '2px solid var(--border-color)',
                                borderRadius: '0.5rem',
                                fontSize: '0.9375rem',
                                minHeight: '100px',
                                resize: 'vertical',
                                fontFamily: 'inherit'
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && e.ctrlKey) {
                                    handleAddPrompt();
                                }
                            }}
                        />
                        <motion.button
                            whileHover={{ scale: 1.02 }}
                            whileTap={{ scale: 0.98 }}
                            onClick={handleAddPrompt}
                            disabled={!newPrompt.trim()}
                            style={{
                                padding: '0.875rem 1rem',
                                background: newPrompt.trim()
                                    ? 'linear-gradient(135deg, var(--orange-500), var(--orange-600))'
                                    : 'var(--slate-300)',
                                color: 'white',
                                border: 'none',
                                borderRadius: '0.5rem',
                                fontWeight: 600,
                                cursor: newPrompt.trim() ? 'pointer' : 'not-allowed',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.5rem',
                                alignSelf: 'flex-start'
                            }}
                        >
                            <Plus size={18} />
                            Agregar
                        </motion.button>
                    </div>
                    <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.5rem' }}>
                        Presiona Ctrl+Enter para agregar rápidamente
                    </p>
                </div>

                <AnimatePresence>
                    {specialPrompts.map((prompt, index) => (
                        <motion.div
                            key={index}
                            initial={{ opacity: 0, y: -10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -10 }}
                            style={{
                                padding: '1rem',
                                background: 'var(--yellow-50)',
                                border: '1px solid var(--yellow-200)',
                                borderRadius: '0.5rem',
                                marginBottom: '0.75rem',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'flex-start',
                                gap: '1rem'
                            }}
                        >
                            <p style={{ margin: 0, flex: 1, color: 'var(--slate-700)', fontSize: '0.9375rem' }}>{prompt}</p>
                            <button
                                onClick={() => handleDeletePrompt(index)}
                                aria-label="Eliminar prompt especial"
                                style={{
                                    padding: '0.5rem',
                                    background: 'var(--error-50)',
                                    border: 'none',
                                    borderRadius: '0.375rem',
                                    cursor: 'pointer',
                                    color: 'var(--error-600)',
                                    display: 'flex',
                                    alignItems: 'center'
                                }}
                            >
                                <Trash2 size={16} />
                            </button>
                        </motion.div>
                    ))}
                </AnimatePresence>
            </div>

            {/* Training Data Management Section */}
            <div className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <h3 style={{ fontSize: '1.25rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <Sparkles size={20} />
                        Datos de Entrenamiento ({trainingData.length})
                    </h3>
                    <label style={{
                        padding: '0.625rem 1rem',
                        background: 'var(--blue-50)',
                        border: '2px solid var(--blue-200)',
                        borderRadius: '0.5rem',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                        fontWeight: 600,
                        color: 'var(--blue-700)',
                        fontSize: '0.875rem'
                    }}>
                        <Upload size={16} />
                        Subir .txt
                        <input
                            type="file"
                            accept=".txt"
                            onChange={handleFileUpload}
                            style={{ display: 'none' }}
                        />
                    </label>
                </div>

                {/* Add New Training Item */}
                <div style={{ marginBottom: '1.5rem', padding: '1rem', background: 'var(--slate-50)', borderRadius: '0.5rem' }}>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <input
                            type="text"
                            value={newTrainingItem}
                            onChange={(e) => setNewTrainingItem(e.target.value)}
                            placeholder="Agregar nuevo dato de entrenamiento..."
                            style={{
                                flex: 1,
                                padding: '0.75rem 1rem',
                                border: '2px solid var(--border-color)',
                                borderRadius: '0.5rem',
                                fontSize: '0.9375rem'
                            }}
                            onKeyDown={(e) => e.key === 'Enter' && handleAddTrainingItem()}
                        />
                        <motion.button
                            whileHover={{ scale: 1.02 }}
                            whileTap={{ scale: 0.98 }}
                            onClick={handleAddTrainingItem}
                            disabled={!newTrainingItem.trim()}
                            style={{
                                padding: '0.75rem 1rem',
                                background: newTrainingItem.trim()
                                    ? 'linear-gradient(135deg, var(--orange-500), var(--orange-600))'
                                    : 'var(--slate-300)',
                                color: 'white',
                                border: 'none',
                                borderRadius: '0.5rem',
                                fontWeight: 600,
                                cursor: newTrainingItem.trim() ? 'pointer' : 'not-allowed',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.5rem'
                            }}
                        >
                            <Plus size={18} />
                            Agregar
                        </motion.button>
                    </div>
                </div>

                {/* Training Data List */}
                <div style={{
                    maxHeight: '500px',
                    overflowY: 'auto',
                    border: '1px solid var(--border-color)',
                    borderRadius: '0.5rem',
                    padding: '0.5rem'
                }}>
                    {trainingData.length === 0 ? (
                        <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                            <FileText size={48} style={{ margin: '0 auto 1rem', opacity: 0.3 }} />
                            <p>No hay datos de entrenamiento. Agrega algunos o genera desde tu menú.</p>
                        </div>
                    ) : (
                        <AnimatePresence>
                            {trainingData.map((item, index) => (
                                <motion.div
                                    key={index}
                                    initial={{ opacity: 0, x: -20 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    exit={{ opacity: 0, x: 20 }}
                                    style={{
                                        padding: '0.875rem',
                                        marginBottom: '0.5rem',
                                        background: editingIndex === index ? 'var(--blue-50)' : 'white',
                                        border: editingIndex === index ? '2px solid var(--blue-500)' : '1px solid var(--border-color)',
                                        borderRadius: '0.5rem',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '0.75rem'
                                    }}
                                >
                                    {editingIndex === index ? (
                                        <>
                                            <input
                                                type="text"
                                                value={editValue}
                                                onChange={(e) => setEditValue(e.target.value)}
                                                style={{
                                                    flex: 1,
                                                    padding: '0.5rem',
                                                    border: '1px solid var(--border-color)',
                                                    borderRadius: '0.375rem',
                                                    fontSize: '0.9375rem'
                                                }}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') handleSaveEdit();
                                                    if (e.key === 'Escape') {
                                                        setEditingIndex(null);
                                                        setEditValue('');
                                                    }
                                                }}
                                                autoFocus
                                            />
                                            <button
                                                onClick={handleSaveEdit}
                                                style={{
                                                    padding: '0.5rem',
                                                    background: 'var(--success-500)',
                                                    color: 'white',
                                                    border: 'none',
                                                    borderRadius: '0.375rem',
                                                    cursor: 'pointer'
                                                }}
                                            >
                                                <Save size={16} />
                                            </button>
                                            <button
                                                onClick={() => {
                                                    setEditingIndex(null);
                                                    setEditValue('');
                                                }}
                                                style={{
                                                    padding: '0.5rem',
                                                    background: 'var(--slate-300)',
                                                    color: 'white',
                                                    border: 'none',
                                                    borderRadius: '0.375rem',
                                                    cursor: 'pointer'
                                                }}
                                            >
                                                <X size={16} />
                                            </button>
                                        </>
                                    ) : (
                                        <>
                                            <span style={{ flex: 1, fontSize: '0.9375rem', color: 'var(--text-primary)' }}>
                                                {item}
                                            </span>
                                            <button
                                                onClick={() => handleEditTrainingItem(index)}
                                                style={{
                                                    padding: '0.5rem',
                                                    background: 'var(--blue-50)',
                                                    border: 'none',
                                                    borderRadius: '0.375rem',
                                                    cursor: 'pointer',
                                                    color: 'var(--blue-600)'
                                                }}
                                            >
                                                <Edit2 size={16} />
                                            </button>
                                            <button
                                                onClick={() => handleDeleteTrainingItem(index)}
                                                aria-label="Eliminar dato de entrenamiento"
                                                style={{
                                                    padding: '0.5rem',
                                                    background: 'var(--error-50)',
                                                    border: 'none',
                                                    borderRadius: '0.375rem',
                                                    cursor: 'pointer',
                                                    color: 'var(--error-600)'
                                                }}
                                            >
                                                <Trash2 size={16} />
                                            </button>
                                        </>
                                    )}
                                </motion.div>
                            ))}
                        </AnimatePresence>
                    )}
                </div>
            </div>

            <ConfirmDialog
                open={deleteRequest !== null}
                title={deleteRequest?.type === 'prompt' ? 'Eliminar prompt especial' : 'Eliminar dato de entrenamiento'}
                description={deleteRequest?.preview ? `"${deleteRequest.preview.slice(0, 140)}"` : 'Esta accion no se puede deshacer.'}
                confirmLabel="Eliminar"
                cancelLabel="Cancelar"
                loading={deleteLoading}
                onClose={() => setDeleteRequest(null)}
                onConfirm={confirmDelete}
            />
        </div>
    );
};

export default WebsiteTrainer;
