import React from 'react';
import Chatbot from '../components/Chatbot';

const Home: React.FC = () => {
    return (
        <div style={{ textAlign: 'center' }}>
            <h2 style={{
                fontSize: '2.5rem',
                marginBottom: '1rem',
                background: 'var(--secondary-gradient)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent'
            }}>Welcome to the Future of Food Ordering</h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '1.2rem', marginBottom: '2rem' }}>
                Chat with our AI assistant to place your order instantly.
            </p>

            <div style={{ maxWidth: '800px', margin: '0 auto' }}>
                <Chatbot />
            </div>
        </div>
    );
};

export default Home;
