import React from 'react';
import { Link, Outlet, useNavigate } from 'react-router';
import { ShoppingBag, User as UserIcon, LogOut, LayoutDashboard, UtensilsCrossed } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import WhatsAppButton from './WhatsAppButton';

const Layout: React.FC = () => {
    const { user, role, signOut } = useAuth();
    const navigate = useNavigate();

    const handleLogout = async () => {
        await signOut();
        navigate('/login');
    };

    return (
        <div className="min-h-screen flex flex-col">
            <header className="sticky top-0 z-[100] flex items-center justify-between px-6 py-4 bg-[color:var(--glass-bg)] backdrop-blur-xl border-b border-[color:var(--glass-border)]">
                <Link to="/" className="flex items-center gap-2 no-underline">
                    <UtensilsCrossed size={24} style={{ color: 'var(--orange-500)' }} />
                    <h1 className="m-0 text-2xl font-bold bg-clip-text text-transparent"
                        style={{
                            backgroundImage: 'var(--primary-gradient, linear-gradient(135deg, #f97316, #ea580c))',
                        }}>OrdenAI</h1>
                </Link>

                <nav className="flex gap-4 items-center">
                    {user ? (
                        <>
                            <span className="text-sm" style={{ color: 'var(--text-secondary)' }}>Hello, {user.displayName || user.email}</span>
                            {role === 'superadmin' && (
                                <Link to="/super-admin" className="flex items-center gap-2 no-underline" style={{ color: 'var(--text-primary)' }}>
                                    <LayoutDashboard size={20} />
                                    <span>Admin</span>
                                </Link>
                            )}
                            {role === 'owner' && (
                                <Link to="/owner" className="flex items-center gap-2 no-underline" style={{ color: 'var(--text-primary)' }}>
                                    <LayoutDashboard size={20} />
                                    <span>Dashboard</span>
                                </Link>
                            )}
                            <button onClick={handleLogout} className="flex items-center gap-2 bg-transparent border-none cursor-pointer" style={{ color: 'var(--text-primary)' }}>
                                <LogOut size={20} />
                                <span>Logout</span>
                            </button>
                        </>
                    ) : (
                        <Link to="/login" className="flex items-center gap-2 no-underline" style={{ color: 'var(--text-primary)' }}>
                            <UserIcon size={20} />
                            <span>Login</span>
                        </Link>
                    )}
                    <div className="relative cursor-pointer">
                        <ShoppingBag size={20} color="var(--text-primary)" />
                    </div>
                </nav>
            </header>

            <main className="flex-1 px-8 py-8 max-w-[1200px] mx-auto w-full">
                <Outlet />
            </main>

            <footer className="text-center py-4 border-t text-sm" style={{
                borderTopColor: 'var(--glass-border)',
                color: 'var(--text-secondary)',
            }}>
                © {new Date().getFullYear()} OrdenAI - AI Powered Restaurant Solutions
            </footer>
            <WhatsAppButton />
        </div>
    );
};

export default Layout;
