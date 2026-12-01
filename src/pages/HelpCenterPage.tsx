import React, { useState } from 'react';
import { 
    BookOpen, 
    FileText, 
    MessageCircle, 
    Search,
    ChevronRight,
    Package,
    ShoppingBag,
    Sparkles,
    Bot,
    Warehouse,
    Rocket,
    QrCode,
    Languages
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import helpES from '../locales/help-es.json';
import helpEN from '../locales/help-en.json';

interface Tutorial {
    id: string;
    title: string;
    description: string;
    category: string;
    icon: React.ElementType;
    steps: string[];
    videoUrl?: string;
}

const HelpCenterPage: React.FC = () => {
    const { t, i18n } = useTranslation();
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedCategory, setSelectedCategory] = useState('all');
    const [expandedTutorial, setExpandedTutorial] = useState<string | null>(null);

    // Get tutorials based on current language
    const isSpanishHelp = i18n.language.startsWith('es');
    const helpData = isSpanishHelp ? helpES : helpEN;
    const launchCategory = isSpanishHelp ? 'Lanzamiento' : 'Launch';
    const sharingCategory = isSpanishHelp ? 'Compartir' : 'Sharing';
    const languagesCategory = isSpanishHelp ? 'Idiomas' : 'Languages';
    
    const iconMap: Record<string, React.ElementType> = {
        'ordenai-launch-overview': Rocket,
        'create-agent-launch': Bot,
        'language-setup': Languages,
        'share-link-qr': QrCode,
        'multilingual-kiosk-ready': Sparkles,
        'getting-started': BookOpen,
        'add-products': Package,
        'manage-categories': FileText,
        'inventory-tracking': Warehouse,
        'create-orders': ShoppingBag,
        'manage-orders': ShoppingBag,
        'ai-menu-generation': Sparkles,
        'chatbot-setup': Bot,
        'website-training': Bot,
        'upload-menu': FileText,
    };

    const tutorials: Tutorial[] = helpData.tutorials.map(t => ({
        ...t,
        icon: iconMap[t.id] || BookOpen
    }));

    const categories = ['all', ...Array.from(new Set(tutorials.map(t => t.category)))];

    const filteredTutorials = tutorials.filter(tutorial => {
        const matchesSearch = tutorial.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                             tutorial.description.toLowerCase().includes(searchQuery.toLowerCase());
        const matchesCategory = selectedCategory === 'all' || tutorial.category === selectedCategory;
        return matchesSearch && matchesCategory;
    });

    const faqItems = helpData.faq;

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="text-center">
                <h1 className="text-4xl font-bold text-slate-900">{t('help.title')}</h1>
                <p className="text-slate-600 mt-2 text-lg">{t('help.subtitle')}</p>
            </div>

            {/* Search and Filter */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
                <div className="flex flex-col md:flex-row gap-4">
                    <div className="flex-1 relative">
                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400 w-5 h-5" />
                        <input
                            type="text"
                            placeholder={t('help.search_placeholder')}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full pl-10 pr-4 py-3 border border-slate-300 rounded-lg focus:ring-2 focus:ring-orange-500 focus:border-transparent"
                        />
                    </div>
                    <select
                        value={selectedCategory}
                        onChange={(e) => setSelectedCategory(e.target.value)}
                        className="px-4 py-3 border border-slate-300 rounded-lg focus:ring-2 focus:ring-orange-500 focus:border-transparent"
                    >
                        {categories.map(cat => (
                            <option key={cat} value={cat}>
                                {cat === 'all' ? t('help.all_categories') : cat}
                            </option>
                        ))}
                    </select>
                </div>
            </div>

            {/* Quick Links */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <motion.div
                    whileHover={{ scale: 1.02 }}
                    className="bg-gradient-to-br from-orange-500 to-orange-600 rounded-xl p-6 text-white cursor-pointer"
                    onClick={() => setSelectedCategory(launchCategory)}
                >
                    <Rocket className="w-8 h-8 mb-3" />
                    <h3 className="text-lg font-semibold">{isSpanishHelp ? 'Lanzamiento' : 'Launch checklist'}</h3>
                    <p className="text-orange-100 text-sm mt-1">
                        {isSpanishHelp ? 'Publica tu agente y dejalo listo para clientes' : 'Publish your agent and get it customer-ready'}
                    </p>
                </motion.div>

                <motion.div
                    whileHover={{ scale: 1.02 }}
                    className="bg-gradient-to-br from-blue-500 to-blue-600 rounded-xl p-6 text-white cursor-pointer"
                    onClick={() => setSelectedCategory(languagesCategory)}
                >
                    <Languages className="w-8 h-8 mb-3" />
                    <h3 className="text-lg font-semibold">{isSpanishHelp ? 'Idiomas' : 'Languages'}</h3>
                    <p className="text-blue-100 text-sm mt-1">
                        {isSpanishHelp ? 'Atiende locales, turistas y visitantes' : 'Serve locals, tourists, and visitors'}
                    </p>
                </motion.div>

                <motion.div
                    whileHover={{ scale: 1.02 }}
                    className="bg-gradient-to-br from-green-500 to-green-600 rounded-xl p-6 text-white cursor-pointer"
                    onClick={() => setSelectedCategory(sharingCategory)}
                >
                    <QrCode className="w-8 h-8 mb-3" />
                    <h3 className="text-lg font-semibold">{isSpanishHelp ? 'QR y enlace' : 'QR and link'}</h3>
                    <p className="text-green-100 text-sm mt-1">
                        {isSpanishHelp ? 'Comparte tu agente en linea y en el local' : 'Share your agent online and in-store'}
                    </p>
                </motion.div>

                <motion.div
                    whileHover={{ scale: 1.02 }}
                    className="bg-gradient-to-br from-purple-500 to-purple-600 rounded-xl p-6 text-white cursor-pointer"
                    onClick={() => setSelectedCategory(isSpanishHelp ? 'Pedidos' : 'Orders')}
                >
                    <ShoppingBag className="w-8 h-8 mb-3" />
                    <h3 className="text-lg font-semibold">{t('help.orders')}</h3>
                    <p className="text-purple-100 text-sm mt-1">{t('help.orders_desc')}</p>
                </motion.div>
            </div>

            {/* Tutorials */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
                <h2 className="text-2xl font-bold text-slate-900 mb-6">{t('help.tutorials')}</h2>
                <div className="space-y-4">
                    <AnimatePresence>
                        {filteredTutorials.map(tutorial => {
                            const Icon = tutorial.icon;
                            const isExpanded = expandedTutorial === tutorial.id;

                            return (
                                <motion.div
                                    key={tutorial.id}
                                    initial={{ opacity: 0, y: 20 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -20 }}
                                    className="border border-slate-200 rounded-lg overflow-hidden"
                                >
                                    <button
                                        onClick={() => setExpandedTutorial(isExpanded ? null : tutorial.id)}
                                        className="w-full p-4 flex items-center gap-4 hover:bg-slate-50 transition-colors text-left"
                                    >
                                        <div className="p-3 bg-orange-100 rounded-lg">
                                            <Icon className="w-6 h-6 text-orange-600" />
                                        </div>
                                        <div className="flex-1">
                                            <h3 className="font-semibold text-slate-900">{tutorial.title}</h3>
                                            <p className="text-sm text-slate-600">{tutorial.description}</p>
                                        </div>
                                        <motion.div
                                            animate={{ rotate: isExpanded ? 90 : 0 }}
                                            transition={{ duration: 0.2 }}
                                        >
                                            <ChevronRight className="w-5 h-5 text-slate-400" />
                                        </motion.div>
                                    </button>

                                    <AnimatePresence>
                                        {isExpanded && (
                                            <motion.div
                                                initial={{ height: 0, opacity: 0 }}
                                                animate={{ height: 'auto', opacity: 1 }}
                                                exit={{ height: 0, opacity: 0 }}
                                                transition={{ duration: 0.3 }}
                                                className="border-t border-slate-200"
                                            >
                                                <div className="p-4 bg-slate-50">
                                                    <h4 className="font-semibold text-slate-900 mb-3">{t('help.steps')}:</h4>
                                                    <ol className="space-y-2">
                                                        {tutorial.steps.map((step, index) => (
                                                            <li key={index} className="flex gap-3">
                                                                <span className="flex-shrink-0 w-6 h-6 bg-orange-500 text-white rounded-full flex items-center justify-center text-sm font-semibold">
                                                                    {index + 1}
                                                                </span>
                                                                <span className="text-slate-700">{step}</span>
                                                            </li>
                                                        ))}
                                                    </ol>
                                                </div>
                                            </motion.div>
                                        )}
                                    </AnimatePresence>
                                </motion.div>
                            );
                        })}
                    </AnimatePresence>

                    {filteredTutorials.length === 0 && (
                        <div className="text-center py-12 text-slate-500">
                            {t('help.no_results')}
                        </div>
                    )}
                </div>
            </div>

            {/* FAQ Section */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
                <h2 className="text-2xl font-bold text-slate-900 mb-6 flex items-center gap-2">
                    <MessageCircle className="w-6 h-6 text-orange-500" />
                    {t('help.faq')}
                </h2>
                <div className="space-y-4">
                    {faqItems.map((item, index) => (
                        <div key={index} className="border-b border-slate-200 pb-4 last:border-0">
                            <h3 className="font-semibold text-slate-900 mb-2">{item.question}</h3>
                            <p className="text-slate-600">{item.answer}</p>
                        </div>
                    ))}
                </div>
            </div>

            {/* Contact Support */}
            <div className="bg-gradient-to-r from-orange-500 to-orange-600 rounded-xl p-8 text-white text-center">
                <h2 className="text-2xl font-bold mb-2">{t('help.still_need_help')}</h2>
                <p className="mb-4">{t('help.support_message')}</p>
                <div className="flex flex-wrap justify-center gap-4">
                    <button className="bg-white text-orange-600 px-6 py-3 rounded-lg font-semibold hover:bg-orange-50 transition-colors">
                        {t('help.contact_support')}
                    </button>
                    <button className="bg-orange-700 text-white px-6 py-3 rounded-lg font-semibold hover:bg-orange-800 transition-colors">
                        {t('help.watch_videos')}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default HelpCenterPage;

