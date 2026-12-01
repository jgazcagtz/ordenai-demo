import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../hooks/useAuth';
import { getChatbotConfig, trainChatbot, deployChatbot, getChatbotConfigByUserId, updateChatbotConfig } from '../services/chatbotConfig';
import { getProducts } from '../services/products';
import { Rocket, CheckCircle, Loader2, Brain, ExternalLink, Bot } from 'lucide-react';
import Chatbot from './Chatbot';
import { useToast } from '../hooks/useToast';
import type { ChatbotConfig } from '../types';

const ChatbotPreview: React.FC = () => {
    const { user } = useAuth();
    const toast = useToast();
    const restaurantId = user?.uid || 'demo-restaurant';
    const [config, setConfig] = useState<ChatbotConfig | null>(null);
    const [deployedUrl, setDeployedUrl] = useState<string | null>(null);
    const [isTraining, setIsTraining] = useState(false);
    const [isDeploying, setIsDeploying] = useState(false);
    const [trainingStatus, setTrainingStatus] = useState<'idle' | 'training' | 'trained' | 'error'>('idle');
    const [deploymentStatus, setDeploymentStatus] = useState<'idle' | 'deployed' | 'error'>('idle');
    const [loading, setLoading] = useState(true);

    const loadChatbotData = useCallback(async () => {
        try {
            setLoading(true);
            if (user) {
                // Try to load user's chatbot config
                const userConfig = await getChatbotConfigByUserId(user.uid);
                if (userConfig) {
                    setConfig(userConfig);
                    // Convert relative path to full URL if needed
                    const url = userConfig.deployedUrl;
                    const fullUrl = url && !url.startsWith('http') 
                        ? `https://ordenai.cloud${url}` 
                        : url;
                    setDeployedUrl(fullUrl || null);
                    setTrainingStatus(userConfig.trainingData && userConfig.trainingData.length > 0 ? 'trained' : 'idle');
                    setDeploymentStatus(userConfig.deployedUrl ? 'deployed' : 'idle');
                } else {
                    // If no user config, try to load restaurant config and associate it with user
                    const restaurantConfig = await getChatbotConfig(restaurantId, user.uid);
                    if (restaurantConfig) {
                        // If config exists but doesn't have userId, update it
                        if (!restaurantConfig.userId || restaurantConfig.userId.trim() === '') {
                            await updateChatbotConfig(restaurantId, { userId: user.uid });
                            restaurantConfig.userId = user.uid;
                        }
                        setConfig(restaurantConfig);
                        // Convert relative path to full URL if needed
                        const url = restaurantConfig.deployedUrl;
                        const fullUrl = url && !url.startsWith('http') 
                            ? `https://ordenai.cloud${url}` 
                            : url;
                        setDeployedUrl(fullUrl || null);
                        setTrainingStatus(restaurantConfig.trainingData && restaurantConfig.trainingData.length > 0 ? 'trained' : 'idle');
                        setDeploymentStatus(restaurantConfig.deployedUrl ? 'deployed' : 'idle');
                    }
                }
            } else {
                // For non-logged-in users, just load restaurant config
                const restaurantConfig = await getChatbotConfig(restaurantId);
                if (restaurantConfig) {
                    setConfig(restaurantConfig);
                    // Convert relative path to full URL if needed
                    const url = restaurantConfig.deployedUrl;
                    const fullUrl = url && !url.startsWith('http') 
                        ? `https://ordenai.cloud${url}` 
                        : url;
                    setDeployedUrl(fullUrl || null);
                }
            }
        } catch (error) {
            console.error('Error loading chatbot data:', error);
        } finally {
            setLoading(false);
        }
    }, [restaurantId, user]);

    useEffect(() => {
        void loadChatbotData();
    }, [loadChatbotData]);

    const handleTrain = async () => {
        if (!user) {
            toast.error('Please log in to train your chatbot');
            return;
        }

        try {
            setIsTraining(true);
            setTrainingStatus('training');

            // Ensure config exists and has userId set
            // This allows users to train even if they haven't deployed yet
            if (config) {
                if (!config.userId || config.userId.trim() === '') {
                    await updateChatbotConfig(restaurantId, { userId: user.uid });
                    // Update local config state
                    setConfig({ ...config, userId: user.uid });
                }
            } else {
                // Create config if it doesn't exist
                const { createDefaultChatbotConfig } = await import('../services/chatbotConfig');
                const newConfig = await createDefaultChatbotConfig(restaurantId, user.uid);
                setConfig(newConfig);
            }

            // Get all products for training
            const products = await getProducts(restaurantId);
            
            // Build comprehensive training data including restaurant info
            const trainingData: string[] = [];
            
            // 1. Restaurant Information
            if (config) {
                if (config.restaurantName) {
                    trainingData.push(`Restaurant Name: ${config.restaurantName}`);
                    trainingData.push(`Business Name: ${config.restaurantName}`);
                    trainingData.push(`We are ${config.restaurantName}`);
                }
                
                if (config.restaurantAddress) {
                    trainingData.push(`Restaurant Address: ${config.restaurantAddress}`);
                    trainingData.push(`Location: ${config.restaurantAddress}`);
                    trainingData.push(`We are located at ${config.restaurantAddress}`);
                }
                
                if (config.restaurantPhone) {
                    trainingData.push(`Restaurant Phone: ${config.restaurantPhone}`);
                    trainingData.push(`Contact Number: ${config.restaurantPhone}`);
                    trainingData.push(`Call us at ${config.restaurantPhone}`);
                }
                
                if (config.restaurantEmail) {
                    trainingData.push(`Restaurant Email: ${config.restaurantEmail}`);
                    trainingData.push(`Email Contact: ${config.restaurantEmail}`);
                }
                
                if (config.restaurantWebsite) {
                    trainingData.push(`Restaurant Website: ${config.restaurantWebsite}`);
                    trainingData.push(`Website: ${config.restaurantWebsite}`);
                    trainingData.push(`Visit us at ${config.restaurantWebsite}`);
                    trainingData.push(`Our website is ${config.restaurantWebsite}`);
                }
                
                // Social Media Links
                if (config.socialLinks) {
                    if (config.socialLinks.facebook) {
                        trainingData.push(`Facebook: ${config.socialLinks.facebook}`);
                        trainingData.push(`Follow us on Facebook at ${config.socialLinks.facebook}`);
                    }
                    if (config.socialLinks.instagram) {
                        trainingData.push(`Instagram: ${config.socialLinks.instagram}`);
                        trainingData.push(`Follow us on Instagram at ${config.socialLinks.instagram}`);
                    }
                    if (config.socialLinks.twitter) {
                        trainingData.push(`Twitter: ${config.socialLinks.twitter}`);
                        trainingData.push(`Follow us on Twitter at ${config.socialLinks.twitter}`);
                    }
                    if (config.socialLinks.tiktok) {
                        trainingData.push(`TikTok: ${config.socialLinks.tiktok}`);
                        trainingData.push(`Follow us on TikTok at ${config.socialLinks.tiktok}`);
                    }
                }
                
                // Order Types Available
                const orderTypes: string[] = [];
                if (config.orderTypes.dineIn) orderTypes.push('dine-in', 'eat here', 'comer aquí');
                if (config.orderTypes.delivery) orderTypes.push('delivery', 'domicilio');
                if (config.orderTypes.pickup) orderTypes.push('pickup', 'takeout', 'para llevar');
                if (orderTypes.length > 0) {
                    trainingData.push(`Order Types Available: ${orderTypes.join(', ')}`);
                    trainingData.push(`We offer: ${orderTypes.join(', ')}`);
                }
                
                // Payment Methods
                const paymentMethods: string[] = [];
                if (config.paymentMethods.cash) paymentMethods.push('cash', 'efectivo');
                if (config.paymentMethods.paypal.enabled) paymentMethods.push('PayPal');
                if (config.paymentMethods.mercadoPago.enabled) paymentMethods.push('Mercado Pago');
                if (paymentMethods.length > 0) {
                    trainingData.push(`Payment Methods: ${paymentMethods.join(', ')}`);
                    trainingData.push(`We accept: ${paymentMethods.join(', ')}`);
                }
            }
            
            // 2. Product Information (Enhanced)
            products.forEach(p => {
                const productInfo = [
                    `Product: ${p.name}`,
                    `Item: ${p.name}`,
                    `Menu Item: ${p.name}`,
                    `Price: $${p.price}`,
                    `Cost: $${p.price}`,
                    `Category: ${p.category}`,
                ];
                
                if (p.description) {
                    productInfo.push(`Description: ${p.description}`);
                    productInfo.push(`${p.name} - ${p.description}`);
                }
                
                productInfo.push(`${p.name} costs $${p.price}`);
                productInfo.push(`${p.name} is in the ${p.category} category`);
                
                if (p.description) {
                    productInfo.push(`${p.name} is ${p.description} and costs $${p.price}`);
                }
                
                trainingData.push(...productInfo);
            });
            
            // 3. Category Information
            const categories = Array.from(new Set(products.map(p => p.category)));
            categories.forEach(category => {
                const categoryProducts = products.filter(p => p.category === category);
                trainingData.push(`Category: ${category}`);
                trainingData.push(`We have ${categoryProducts.length} items in ${category}`);
                trainingData.push(`In ${category} category we offer: ${categoryProducts.map(p => p.name).join(', ')}`);
            });
            
            // 4. General Business Context
            if (config?.restaurantName) {
                trainingData.push(`Welcome to ${config.restaurantName}`);
                trainingData.push(`At ${config.restaurantName} we offer quality food and service`);
            }
            
            if (config?.customInstructions) {
                trainingData.push(`Special Instructions: ${config.customInstructions}`);
            }

            // Train the chatbot with comprehensive data
            await trainChatbot(restaurantId, trainingData);
            
            setTrainingStatus('trained');
            setTimeout(() => {
                setTrainingStatus('idle');
            }, 3000);
        } catch (error) {
            console.error('Error training chatbot:', error);
            setTrainingStatus('error');
            toast.error('Error training chatbot. Please try again.');
        } finally {
            setIsTraining(false);
        }
    };

    const handleDeploy = async () => {
        if (!user) {
            toast.error('Please log in to deploy your chatbot');
            return;
        }

        // Since we use userId as restaurantId, each user can only have ONE chatbot
        // If they're deploying, it's either their first deployment or a re-deployment
        // Both are allowed - users should be able to update their deployed chatbot
        // No blocking needed here

        try {
            setIsDeploying(true);
            
            // Ensure config exists and has userId set
            if (config) {
                if (!config.userId || config.userId.trim() === '') {
                    await updateChatbotConfig(restaurantId, { userId: user.uid });
                    // Update local config state
                    setConfig({ ...config, userId: user.uid });
                }
            } else {
                // Create config if it doesn't exist
                const { createDefaultChatbotConfig } = await import('../services/chatbotConfig');
                const newConfig = await createDefaultChatbotConfig(restaurantId, user.uid);
                setConfig(newConfig);
            }
            
            const baseUrl = 'https://ordenai.cloud';
            const fullUrl = await deployChatbot(restaurantId, baseUrl);
            
            // Ensure userId is set after deployment
            await updateChatbotConfig(restaurantId, { userId: user.uid });
            
            setDeployedUrl(fullUrl);
            setDeploymentStatus('deployed');
            
            // Reload config to get updated deployment status
            await loadChatbotData();
            
            // Show success message
            toast.success('Chatbot deployed! Share the URL above with your customers.');
        } catch (error) {
            console.error('Error deploying chatbot:', error);
            setDeploymentStatus('error');
            toast.error('Error deploying chatbot. Please try again.');
        } finally {
            setIsDeploying(false);
        }
    };

    if (loading) {
        return (
            <div style={{ textAlign: 'center', padding: '3rem' }}>
                <Loader2 className="animate-spin" size={48} style={{ margin: '0 auto', color: 'var(--orange-500)' }} />
                <p style={{ marginTop: '1rem', color: 'var(--text-secondary)' }}>Loading chatbot...</p>
            </div>
        );
    }

    // IMPORTANT: Users should always be able to edit their OWN chatbot
    // Since we use userId as restaurantId, each user has exactly ONE chatbot
    // They should be able to create it, edit it, and deploy it
    // No blocking is needed - the architecture prevents multiple chatbots per user
    // The blocking logic below is REMOVED to allow users to edit their chatbot
    
    // The original blocking logic was preventing users from editing their own deployed chatbot
    // This was incorrect behavior - users need access to their chatbot to manage it

    return (
        <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
            {/* Chatbot Preview */}
            <div style={{ marginBottom: '2rem' }}>
                <h2 style={{ marginBottom: '1rem', fontSize: '1.5rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.5rem' }}><Bot size={24} style={{ color: 'var(--orange-500)' }} /> Chatbot Preview</h2>
                <div style={{ 
                    background: 'white',
                    borderRadius: '1rem',
                    padding: '1.5rem',
                    boxShadow: '0 4px 6px rgba(0,0,0,0.1)'
                }}>
                    <Chatbot restaurantId={restaurantId} />
                </div>
            </div>

            {/* Training & Deployment Section */}
            <div style={{ 
                display: 'grid', 
                gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', 
                gap: '1.5rem' 
            }}>
                {/* Training Card */}
                <div style={{
                    background: 'white',
                    borderRadius: '1rem',
                    padding: '1.5rem',
                    boxShadow: '0 4px 6px rgba(0,0,0,0.1)'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
                        <Brain size={24} style={{ color: 'var(--orange-500)' }} />
                        <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 700 }}>Train Chatbot</h3>
                    </div>
                    <p style={{ color: 'var(--text-secondary)', marginBottom: '1.5rem', fontSize: '0.875rem' }}>
                        Train your chatbot with your menu data so it can answer questions about your products.
                    </p>
                    
                    {trainingStatus === 'trained' && (
                        <div style={{
                            padding: '0.75rem',
                            background: 'var(--success-bg, #d1fae5)',
                            color: 'var(--success-color, #065f46)',
                            borderRadius: '0.5rem',
                            marginBottom: '1rem',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem'
                        }}>
                            <CheckCircle size={20} />
                            <span>Chatbot trained successfully!</span>
                        </div>
                    )}

                    <button
                        onClick={handleTrain}
                        disabled={isTraining || trainingStatus === 'training'}
                        style={{
                            width: '100%',
                            padding: '0.875rem',
                            background: trainingStatus === 'trained' 
                                ? 'var(--success-color, #10b981)' 
                                : 'var(--orange-500, #f97316)',
                            color: 'white',
                            border: 'none',
                            borderRadius: '0.5rem',
                            fontWeight: 600,
                            cursor: isTraining ? 'not-allowed' : 'pointer',
                            opacity: isTraining ? 0.6 : 1,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '0.5rem'
                        }}
                    >
                        {isTraining ? (
                            <>
                                <Loader2 className="animate-spin" size={20} />
                                Training...
                            </>
                        ) : trainingStatus === 'trained' ? (
                            <>
                                <CheckCircle size={20} />
                                Retrain Chatbot
                            </>
                        ) : (
                            <>
                                <Brain size={20} />
                                Train Chatbot
                            </>
                        )}
                    </button>
                </div>

                {/* Deployment Card */}
                <div style={{
                    background: 'white',
                    borderRadius: '1rem',
                    padding: '1.5rem',
                    boxShadow: '0 4px 6px rgba(0,0,0,0.1)'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
                        <Rocket size={24} style={{ color: 'var(--orange-500)' }} />
                        <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 700 }}>Deploy Chatbot</h3>
                    </div>
                    <p style={{ color: 'var(--text-secondary)', marginBottom: '1.5rem', fontSize: '0.875rem' }}>
                        Deploy your chatbot to get a public URL that customers can use to place orders.
                    </p>

                    {deployedUrl && (
                        <div style={{
                            padding: '1rem',
                            background: 'var(--bg-secondary, #f8fafc)',
                            borderRadius: '0.5rem',
                            marginBottom: '1rem',
                            border: '1px solid var(--border-color, #e2e8f0)'
                        }}>
                            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>
                                Your chatbot URL:
                            </p>
                            <a 
                                href={deployedUrl?.trim() || '#'} 
                                target="_blank" 
                                rel="noopener noreferrer"
                                style={{
                                    color: 'var(--orange-500, #f97316)',
                                    fontWeight: 600,
                                    textDecoration: 'none',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.5rem',
                                    wordBreak: 'break-all',
                                    cursor: 'pointer'
                                }}
                            >
                                {deployedUrl?.trim()}
                                <ExternalLink size={16} />
                            </a>
                        </div>
                    )}

                    <button
                        onClick={handleDeploy}
                        disabled={isDeploying}
                        style={{
                            width: '100%',
                            padding: '0.875rem',
                            background: deploymentStatus === 'deployed' 
                                ? 'var(--success-color, #10b981)' 
                                : 'var(--orange-500, #f97316)',
                            color: 'white',
                            border: 'none',
                            borderRadius: '0.5rem',
                            fontWeight: 600,
                            cursor: isDeploying ? 'not-allowed' : 'pointer',
                            opacity: isDeploying ? 0.6 : 1,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '0.5rem'
                        }}
                    >
                        {isDeploying ? (
                            <>
                                <Loader2 className="animate-spin" size={20} />
                                Deploying...
                            </>
                        ) : deploymentStatus === 'deployed' ? (
                            <>
                                <CheckCircle size={20} />
                                Redeploy Chatbot
                            </>
                        ) : (
                            <>
                                <Rocket size={20} />
                                Deploy Chatbot
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default ChatbotPreview;
