import React, { useCallback, useEffect, useState } from 'react';
import { getOrders } from '../../services/orders';
import { useAuth } from '../../hooks/useAuth';
import { type Order } from '../../types';

const OrderList: React.FC = () => {
    const { user } = useAuth();
    const [orders, setOrders] = useState<Order[]>([]);
    const [loading, setLoading] = useState(true);

    const loadOrders = useCallback(async () => {
        if (!user) return;
        const data = await getOrders(user.uid);
        setOrders(data);
        setLoading(false);
    }, [user]);

    useEffect(() => {
        if (user) {
            const timer = window.setTimeout(() => void loadOrders(), 0);
            return () => window.clearTimeout(timer);
        }
    }, [user, loadOrders]);

    if (loading) return <div>Loading orders...</div>;

    return (
        <div style={{ display: 'grid', gap: '1rem' }}>
            {orders.map(order => (
                <div key={order.id} style={{
                    background: 'var(--bg-secondary)',
                    padding: '1.5rem',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--glass-border)'
                }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1rem' }}>
                        <span style={{ fontWeight: 'bold' }}>Order #{order.id.slice(0, 6)}</span>
                        <span style={{
                            padding: '0.2rem 0.8rem',
                            borderRadius: 'var(--radius-xl)',
                            background: order.status === 'delivered' ? 'var(--success-gradient)' : 'var(--warning-gradient)',
                            color: 'white',
                            fontSize: '0.8rem'
                        }}>{order.status}</span>
                    </div>
                    <div style={{ marginBottom: '1rem' }}>
                        {order.items.map((item, idx) => (
                            <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                                <span>{item.quantity}x {item.name}</span>
                                <span>${(item.price * item.quantity).toFixed(2)}</span>
                            </div>
                        ))}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--glass-border)', paddingTop: '1rem' }}>
                        <span style={{ fontWeight: 'bold', fontSize: '1.1rem' }}>Total: ${order.total.toFixed(2)}</span>
                        <span>{order.status}</span>
                    </div>
                </div>
            ))}
            {orders.length === 0 && <p style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>No orders yet.</p>}
        </div>
    );
};

export default OrderList;
