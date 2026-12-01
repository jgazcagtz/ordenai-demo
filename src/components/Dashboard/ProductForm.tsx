import { Package } from 'lucide-react';
import { useNavigate } from 'react-router';

/**
 * The inline legacy Firestore form is retired. Catalog mutations belong in the
 * canonical Products workspace where role, currency, and audit rules apply.
 */
export default function ProductForm() {
    const navigate = useNavigate();

    return (
        <div className="dashboard-empty-state">
            <Package
                aria-hidden="true"
                className="dashboard-empty-state-icon"
                size={40}
            />
            <h3 className="dashboard-empty-state-title">
                Manage menu items in Products
            </h3>
            <p className="dashboard-empty-state-desc">
                This quick-add form was retired so menu changes always use the
                audited organization catalog API.
            </p>
            <button
                type="button"
                className="dashboard-button-primary"
                onClick={() => navigate('/owner/products')}
            >
                Open Products
            </button>
        </div>
    );
}
