import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ArrowLeftRight,
    ClipboardList,
    Factory,
    Loader2,
    PackagePlus,
    Plus,
    RefreshCw,
    Scale,
    ShoppingCart,
    ListChecks,
    Trash2,
    Truck,
    Warehouse,
} from 'lucide-react';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Input, Select, Textarea } from '../ui/Input';
import { useOrganization } from '../../hooks/useOrganization';
import {
    adjustIngredientInventory,
    createInventoryIngredient,
    createInventoryPurchaseOrder,
    createInventorySupplier,
    finalizeInventoryStockCount,
    getInventoryWorkspace,
    receiveInventoryPurchaseOrder,
    receiveInventory as receiveInventoryStock,
    saveInventoryRecipe,
    startInventoryStockCount,
    transitionInventoryPurchaseOrder,
    transferInventory,
    type InventoryCanonicalUnit,
    type InventoryWorkspace,
} from '../../services/enterpriseApi';
import type { Product } from '../../types';

type OperationMode =
    | 'overview'
    | 'receive'
    | 'adjust'
    | 'transfer'
    | 'purchase'
    | 'count'
    | 'recipe'
    | 'setup';

interface InventoryOperationsPanelProps {
    orgId: string;
    locationId: string;
    products: Product[];
}

interface WorkspaceState {
    scopeKey: string;
    workspace: InventoryWorkspace | null;
    error: string;
}

interface RecipeRow {
    id: string;
    ingredientId: string;
    quantity: string;
}

const MODES: Array<{
    id: OperationMode;
    labelKey: string;
    defaultLabel: string;
    icon: typeof Warehouse;
}> = [
    {
        id: 'overview',
        labelKey: 'inventory.operations.ingredients',
        defaultLabel: 'Ingredients',
        icon: Warehouse,
    },
    {
        id: 'receive',
        labelKey: 'inventory.operations.receive',
        defaultLabel: 'Receive',
        icon: PackagePlus,
    },
    {
        id: 'adjust',
        labelKey: 'inventory.operations.adjust',
        defaultLabel: 'Waste / adjust',
        icon: Scale,
    },
    {
        id: 'transfer',
        labelKey: 'inventory.operations.transfer',
        defaultLabel: 'Transfer',
        icon: ArrowLeftRight,
    },
    {
        id: 'purchase',
        labelKey: 'inventory.operations.purchase_orders',
        defaultLabel: 'Purchase orders',
        icon: ShoppingCart,
    },
    {
        id: 'count',
        labelKey: 'inventory.operations.stock_counts',
        defaultLabel: 'Stock counts',
        icon: ListChecks,
    },
    {
        id: 'recipe',
        labelKey: 'inventory.operations.recipes',
        defaultLabel: 'Recipes',
        icon: ClipboardList,
    },
    {
        id: 'setup',
        labelKey: 'inventory.operations.setup',
        defaultLabel: 'Setup',
        icon: Factory,
    },
];

function newRecipeRow(): RecipeRow {
    return {
        id: crypto.randomUUID(),
        ingredientId: '',
        quantity: '',
    };
}

function fractionDigits(scale: number) {
    const digits = Math.log10(scale);
    return Number.isInteger(digits) ? digits : 0;
}

function parseScaledDecimal(
    value: FormDataEntryValue | string | null,
    scale: number,
    label: string,
    { allowZero = false }: { allowZero?: boolean } = {}
) {
    const raw = String(value || '').trim();
    const digits = fractionDigits(scale);
    const pattern = digits > 0
        ? new RegExp(`^\\d+(?:\\.\\d{1,${digits}})?$`)
        : /^\d+$/;
    if (!pattern.test(raw)) {
        throw new Error(
            `${label} must be a positive number with at most ${digits} decimal places.`
        );
    }
    const [whole, fraction = ''] = raw.split('.');
    const scaled = Number(whole) * scale +
        Number(fraction.padEnd(digits, '0') || 0);
    if (
        !Number.isSafeInteger(scaled) ||
        scaled < (allowZero ? 0 : 1)
    ) {
        throw new Error(`${label} is outside the supported range.`);
    }
    return scaled;
}

function currencyScale(currency: string) {
    try {
        const digits = new Intl.NumberFormat('en', {
            style: 'currency',
            currency,
        }).resolvedOptions().maximumFractionDigits ?? 2;
        return 10 ** digits;
    } catch {
        return 100;
    }
}

function formatScaled(quantityScaled: number, scale: number) {
    return new Intl.NumberFormat(undefined, {
        maximumFractionDigits: fractionDigits(scale),
    }).format(quantityScaled / scale);
}

function actionKey(prefix: string) {
    return `${prefix}-${crypto.randomUUID()}`;
}

export function InventoryOperationsPanel({
    orgId,
    locationId,
    products,
}: InventoryOperationsPanelProps) {
    const { t } = useTranslation();
    const { organizations, activeOrganization, role } = useOrganization();
    const scopeKey = `${orgId}:${locationId}`;
    const [mode, setMode] = useState<OperationMode>('overview');
    const [reloadRevision, setReloadRevision] = useState(0);
    const [workspaceState, setWorkspaceState] = useState<WorkspaceState>({
        scopeKey: '',
        workspace: null,
        error: '',
    });
    const [busy, setBusy] = useState(false);
    const [feedback, setFeedback] = useState<{
        kind: 'success' | 'error';
        message: string;
    } | null>(null);
    const [recipeRows, setRecipeRows] = useState<RecipeRow[]>(
        () => [newRecipeRow()]
    );
    const attemptKeysRef = useRef(new Map<string, string>());

    useEffect(() => {
        if (!orgId || !locationId) return;
        let current = true;
        void getInventoryWorkspace({ orgId, locationId })
            .then((workspace) => {
                if (!current) return;
                setWorkspaceState({ scopeKey, workspace, error: '' });
            })
            .catch((error) => {
                if (!current) return;
                setWorkspaceState({
                    scopeKey,
                    workspace: null,
                    error: error instanceof Error
                        ? error.message
                        : 'Inventory operations could not be loaded.',
                });
            });
        return () => {
            current = false;
        };
    }, [locationId, orgId, reloadRevision, scopeKey]);

    const loading = workspaceState.scopeKey !== scopeKey;
    const workspace = loading ? null : workspaceState.workspace;
    const stockByIngredient = useMemo(
        () => new Map(
            (workspace?.stocks || []).map((stock) => [
                stock.ingredientId,
                stock,
            ])
        ),
        [workspace?.stocks]
    );
    const reorderByIngredient = useMemo(
        () => new Map(
            (workspace?.reorderSignals || []).map((signal) => [
                signal.ingredientId,
                signal,
            ])
        ),
        [workspace?.reorderSignals]
    );
    const activeAccess = organizations.find(
        (entry) => entry.organization.id === orgId
    );
    const destinations = (activeAccess?.locations || []).filter(
        (location) => location.id !== locationId
    );
    const compatibleDestinations = destinations.filter(
        (location) => location.currency === workspace?.currency
    );
    const canManage = role === 'org_owner' ||
        role === 'org_admin' ||
        role === 'location_manager';
    const availableModes = MODES.filter(
        (item) => canManage ||
            !['transfer', 'purchase', 'recipe', 'setup'].includes(item.id)
    );
    const effectiveMode = availableModes.some((item) => item.id === mode)
        ? mode
        : 'overview';

    const reload = () => {
        setWorkspaceState({ scopeKey: '', workspace: null, error: '' });
        setReloadRevision((current) => current + 1);
    };

    const attemptKey = (scope: string) => {
        const existing = attemptKeysRef.current.get(scope);
        if (existing) return existing;
        const next = actionKey(scope);
        attemptKeysRef.current.set(scope, next);
        return next;
    };

    const runOperation = async (
        operation: () => Promise<unknown>,
        successMessage: string,
        form?: HTMLFormElement,
        attemptScope?: string
    ) => {
        setBusy(true);
        setFeedback(null);
        try {
            await operation();
            setFeedback({ kind: 'success', message: successMessage });
            form?.reset();
            if (attemptScope) attemptKeysRef.current.delete(attemptScope);
            reload();
            return true;
        } catch (error) {
            setFeedback({
                kind: 'error',
                message: error instanceof Error
                    ? error.message
                    : 'The inventory operation could not be completed.',
            });
            return false;
        } finally {
            setBusy(false);
        }
    };

    const selectedIngredient = (form: HTMLFormElement) => {
        const data = new FormData(form);
        const ingredientId = String(data.get('ingredientId') || '');
        const ingredient = workspace?.ingredients.find(
            (candidate) => candidate.id === ingredientId
        );
        if (!ingredient) throw new Error('Select a valid ingredient.');
        return { data, ingredient };
    };

    const handleIngredientCreate = (
        event: React.FormEvent<HTMLFormElement>
    ) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const canonicalUnit = String(
            data.get('canonicalUnit') || ''
        ) as InventoryCanonicalUnit;
        const quantityScale = canonicalUnit === 'each' ? 1 : 1_000;
        const reorderPointRaw = String(data.get('reorderPoint') || '').trim();
        const reorderQuantityRaw = String(data.get('reorderQuantity') || '').trim();
        const attemptScope = 'ingredient';
        void runOperation(
            () => createInventoryIngredient({
                orgId,
                locationId,
                name: String(data.get('name') || ''),
                sku: String(data.get('sku') || ''),
                canonicalUnit,
                reorderPointScaled: reorderPointRaw
                    ? parseScaledDecimal(
                        reorderPointRaw,
                        quantityScale,
                        t('inventory.operations.reorder_point', {
                            defaultValue: 'Reorder point',
                        }),
                        { allowZero: true }
                    )
                    : 0,
                reorderQuantityScaled: reorderQuantityRaw
                    ? parseScaledDecimal(
                        reorderQuantityRaw,
                        quantityScale,
                        t('inventory.operations.reorder_quantity', {
                            defaultValue: 'Reorder quantity',
                        }),
                        { allowZero: true }
                    )
                    : 0,
            }, attemptKey(attemptScope)),
            'Ingredient created with a canonical unit.',
            form,
            attemptScope
        );
    };

    const handlePurchaseOrderCreate = (
        event: React.FormEvent<HTMLFormElement>
    ) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const moneyScale = currencyScale(workspace?.currency || 'USD');
        const attemptScope = 'purchase-order-create';
        void runOperation(
            () => createInventoryPurchaseOrder({
                orgId,
                locationId,
                supplierId: String(data.get('supplierId') || ''),
                currency: workspace?.currency || '',
                reference: String(data.get('reference') || ''),
                items: [{
                    ingredientId: String(data.get('ingredientId') || ''),
                    quantity: String(data.get('quantity') || ''),
                    unit: String(data.get('unit') || ''),
                    estimatedCostMinor: parseScaledDecimal(
                        data.get('estimatedCost'),
                        moneyScale,
                        t('inventory.operations.estimated_cost', {
                            defaultValue: 'Estimated cost',
                        }),
                        { allowZero: true }
                    ),
                }],
            }, attemptKey(attemptScope)),
            t('inventory.operations.purchase_order_created', {
                defaultValue: 'Purchase order draft created.',
            }),
            form,
            attemptScope
        );
    };

    const handlePurchaseOrderTransition = (
        purchaseOrderId: string,
        action: 'submit' | 'cancel'
    ) => {
        const attemptScope = `purchase-order-${action}-${purchaseOrderId}`;
        void runOperation(
            () => transitionInventoryPurchaseOrder({
                orgId,
                locationId,
                purchaseOrderId,
                action,
            }, attemptKey(attemptScope)),
            t(`inventory.operations.purchase_order_${action}ted`, {
                defaultValue: action === 'submit'
                    ? 'Purchase order submitted.'
                    : 'Purchase order cancelled.',
            }),
            undefined,
            attemptScope
        );
    };

    const handlePurchaseOrderReceiving = (
        event: React.FormEvent<HTMLFormElement>
    ) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const moneyScale = currencyScale(workspace?.currency || 'USD');
        const attemptScope = 'purchase-order-receive';
        void runOperation(
            () => receiveInventoryPurchaseOrder({
                orgId,
                locationId,
                purchaseOrderId: String(data.get('purchaseOrderId') || ''),
                items: [{
                    ingredientId: String(data.get('ingredientId') || ''),
                    quantity: String(data.get('quantity') || ''),
                    unit: String(data.get('unit') || ''),
                    totalCostMinor: parseScaledDecimal(
                        data.get('totalCost'),
                        moneyScale,
                        t('inventory.operations.total_cost', {
                            defaultValue: 'Total cost',
                        }),
                        { allowZero: true }
                    ),
                }],
            }, attemptKey(attemptScope)),
            t('inventory.operations.purchase_order_received', {
                defaultValue: 'Purchase order receipt posted.',
            }),
            form,
            attemptScope
        );
    };

    const handleStockCountStart = (
        event: React.FormEvent<HTMLFormElement>
    ) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const attemptScope = 'stock-count-start';
        void runOperation(
            () => startInventoryStockCount({
                orgId,
                locationId,
                ingredientIds: [String(data.get('ingredientId') || '')],
                note: String(data.get('note') || ''),
            }, attemptKey(attemptScope)),
            t('inventory.operations.stock_count_started', {
                defaultValue: 'Physical stock count started.',
            }),
            form,
            attemptScope
        );
    };

    const handleStockCountFinalize = (
        event: React.FormEvent<HTMLFormElement>
    ) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const [countId, ingredientId] =
            String(data.get('countItem') || '').split(':');
        const attemptScope = `stock-count-finalize-${countId}`;
        void runOperation(
            () => finalizeInventoryStockCount({
                orgId,
                locationId,
                countId,
                items: [{
                    ingredientId,
                    quantity: String(data.get('quantity') || ''),
                    unit: String(data.get('unit') || ''),
                }],
            }, attemptKey(attemptScope)),
            t('inventory.operations.stock_count_completed', {
                defaultValue: 'Stock count completed and variance posted.',
            }),
            form,
            attemptScope
        );
    };

    const handleSupplierCreate = (
        event: React.FormEvent<HTMLFormElement>
    ) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const attemptScope = 'supplier';
        void runOperation(
            () => createInventorySupplier({
                orgId,
                locationId,
                name: String(data.get('name') || ''),
                currency: workspace?.currency || '',
                leadTimeDays: Number(data.get('leadTimeDays') || 0),
            }, attemptKey(attemptScope)),
            'Supplier created for this organization.',
            form,
            attemptScope
        );
    };

    const handleReceiving = (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        try {
            const { data, ingredient } = selectedIngredient(form);
            const quantityScaled = parseScaledDecimal(
                data.get('quantity'),
                ingredient.quantityScale,
                'Received quantity'
            );
            const moneyScale = currencyScale(workspace?.currency || 'USD');
            const totalCostMinor = parseScaledDecimal(
                data.get('totalCost'),
                moneyScale,
                'Total cost',
                { allowZero: true }
            );
            const attemptScope = 'receiving';
            void runOperation(
                () => receiveInventoryStock({
                    orgId,
                    locationId,
                    supplierId: String(data.get('supplierId') || ''),
                    currency: workspace?.currency || '',
                    reference: String(data.get('reference') || ''),
                    note: String(data.get('note') || ''),
                    items: [{
                        ingredientId: ingredient.id,
                        quantityScaled,
                        totalCostMinor,
                    }],
                }, attemptKey(attemptScope)),
                'Receiving posted and the stock ledger was updated.',
                form,
                attemptScope
            );
        } catch (error) {
            setFeedback({
                kind: 'error',
                message: error instanceof Error
                    ? error.message
                    : 'Review the receiving values.',
            });
        }
    };

    const handleAdjustment = (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        try {
            const { data, ingredient } = selectedIngredient(form);
            const operation = String(data.get('operation') || '');
            const absoluteQuantity = parseScaledDecimal(
                data.get('quantity'),
                ingredient.quantityScale,
                'Adjustment quantity'
            );
            const isDecrease = operation === 'waste' ||
                operation === 'adjustment_remove';
            const reason = operation === 'waste' ? 'waste' : 'adjustment';
            const attemptScope = 'adjustment';
            void runOperation(
                () => adjustIngredientInventory({
                    orgId,
                    locationId,
                    ingredientId: ingredient.id,
                    quantityDeltaScaled: isDecrease
                        ? -absoluteQuantity
                        : absoluteQuantity,
                    reason,
                    note: String(data.get('note') || ''),
                }, attemptKey(attemptScope)),
                'Adjustment posted to the immutable stock ledger.',
                form,
                attemptScope
            );
        } catch (error) {
            setFeedback({
                kind: 'error',
                message: error instanceof Error
                    ? error.message
                    : 'Review the adjustment values.',
            });
        }
    };

    const handleTransfer = (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        try {
            const { data, ingredient } = selectedIngredient(form);
            const quantityScaled = parseScaledDecimal(
                data.get('quantity'),
                ingredient.quantityScale,
                'Transfer quantity'
            );
            const attemptScope = 'transfer';
            void runOperation(
                () => transferInventory({
                    orgId,
                    sourceLocationId: locationId,
                    destinationLocationId: String(
                        data.get('destinationLocationId') || ''
                    ),
                    ingredientId: ingredient.id,
                    quantityScaled,
                    note: String(data.get('note') || ''),
                }, attemptKey(attemptScope)),
                'Transfer posted atomically at both locations.',
                form,
                attemptScope
            );
        } catch (error) {
            setFeedback({
                kind: 'error',
                message: error instanceof Error
                    ? error.message
                    : 'Review the transfer values.',
            });
        }
    };

    const handleRecipe = (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        try {
            const items = recipeRows.map((row, index) => {
                const ingredient = workspace?.ingredients.find(
                    (candidate) => candidate.id === row.ingredientId
                );
                if (!ingredient) {
                    throw new Error(`Select ingredient ${index + 1}.`);
                }
                return {
                    ingredientId: ingredient.id,
                    quantityScaled: parseScaledDecimal(
                        row.quantity,
                        ingredient.quantityScale,
                        `Ingredient ${index + 1} quantity`
                    ),
                };
            });
            if (new Set(items.map((item) => item.ingredientId)).size !== items.length) {
                throw new Error('Each ingredient may appear only once in a recipe.');
            }
            const yieldQuantityScaled = parseScaledDecimal(
                data.get('yieldQuantity'),
                1_000,
                'Recipe yield'
            );
            const attemptScope = 'recipe';
            void runOperation(
                () => saveInventoryRecipe({
                    orgId,
                    locationId,
                    productId: String(data.get('productId') || ''),
                    yieldQuantityScaled,
                    items,
                }, attemptKey(attemptScope)),
                'Recipe BOM saved with scaled ingredient quantities.',
                form,
                attemptScope
            ).then((succeeded) => {
                if (succeeded) setRecipeRows([newRecipeRow()]);
            });
        } catch (error) {
            setFeedback({
                kind: 'error',
                message: error instanceof Error
                    ? error.message
                    : 'Review the recipe values.',
            });
        }
    };

    return (
        <section
            aria-labelledby="ingredient-inventory-title"
            className="rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-4 shadow-sm sm:p-6"
        >
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div>
                    <p className="text-sm font-semibold text-[color:var(--accent-color)]">
                        {activeOrganization?.name || 'Organization inventory'}
                    </p>
                    <h2
                        id="ingredient-inventory-title"
                        className="mt-1 flex items-center gap-2 text-xl font-bold text-[color:var(--text-primary)] sm:text-2xl"
                    >
                        <Warehouse size={24} aria-hidden="true" />
                        Ingredient operations
                    </h2>
                    <p className="mt-2 max-w-3xl text-sm text-[color:var(--text-secondary)]">
                        Receive, waste, adjust, and transfer canonical ingredient
                        quantities. Every stock change creates an immutable ledger
                        entry.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {workspace?.currency && (
                        <Badge variant="outline" size="lg">
                            {workspace.currency}
                        </Badge>
                    )}
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="min-h-11"
                        leftIcon={<RefreshCw size={16} />}
                        onClick={reload}
                        disabled={loading || busy}
                    >
                        Refresh
                    </Button>
                </div>
            </div>

            <div
                role="tablist"
                aria-label="Ingredient inventory workflows"
                className="mt-5 flex gap-2 overflow-x-auto pb-2"
            >
                {availableModes.map((item) => {
                    const Icon = item.icon;
                    const selected = effectiveMode === item.id;
                    return (
                        <button
                            key={item.id}
                            type="button"
                            role="tab"
                            id={`inventory-tab-${item.id}`}
                            aria-selected={selected}
                            aria-controls={`inventory-panel-${item.id}`}
                            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent-color)] ${
                                selected
                                    ? 'border-[color:var(--accent-color)] bg-[color:var(--accent-color)] text-white'
                                    : 'border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] text-[color:var(--text-primary)] hover:border-[color:var(--accent-color)]'
                            }`}
                            onClick={() => {
                                setMode(item.id);
                                setFeedback(null);
                            }}
                        >
                            <Icon size={17} aria-hidden="true" />
                            {t(item.labelKey, { defaultValue: item.defaultLabel })}
                        </button>
                    );
                })}
            </div>

            {feedback && (
                <div
                    role={feedback.kind === 'error' ? 'alert' : 'status'}
                    aria-live="polite"
                    className={`mt-4 rounded-xl border p-3 text-sm ${
                        feedback.kind === 'error'
                            ? 'border-[color:var(--error-color)] bg-[color:var(--error-light)] text-[color:var(--error-color)]'
                            : 'border-[color:var(--success-color)] bg-[color:var(--success-light)] text-[color:var(--success-color)]'
                    }`}
                >
                    {feedback.message}
                </div>
            )}

            {!loading && workspaceState.error && (
                <div
                    role="alert"
                    className="mt-4 rounded-xl border border-[color:var(--error-color)] bg-[color:var(--error-light)] p-4 text-sm text-[color:var(--error-color)]"
                >
                    {workspaceState.error}
                </div>
            )}

            {loading ? (
                <div
                    className="grid min-h-48 place-items-center text-[color:var(--accent-color)]"
                    role="status"
                    aria-live="polite"
                >
                    <Loader2 className="animate-spin" size={28} />
                    <span className="sr-only">Loading ingredient inventory</span>
                </div>
            ) : workspace ? (
                <div
                    id={`inventory-panel-${effectiveMode}`}
                    role="tabpanel"
                    aria-labelledby={`inventory-tab-${effectiveMode}`}
                    className="mt-5"
                >
                    {effectiveMode === 'overview' && (
                        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                            {workspace.ingredients.length === 0 ? (
                                <div className="sm:col-span-2 xl:col-span-3 rounded-xl border border-dashed border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-6 text-center text-sm text-[color:var(--text-secondary)]">
                                    No ingredients are configured yet.
                                    {canManage ? ' Open Setup to add the first one.' : ''}
                                </div>
                            ) : workspace.ingredients.map((ingredient) => {
                                const stock = stockByIngredient.get(ingredient.id);
                                const reorderSignal =
                                    reorderByIngredient.get(ingredient.id);
                                return (
                                    <article
                                        key={ingredient.id}
                                        className="rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4"
                                    >
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0">
                                                <h3 className="truncate font-bold text-[color:var(--text-primary)]">
                                                    {ingredient.name}
                                                </h3>
                                                <p className="mt-1 font-mono text-xs text-[color:var(--text-muted)]">
                                                    {ingredient.sku || ingredient.id}
                                                </p>
                                            </div>
                                            <Badge variant="outline">
                                                {ingredient.canonicalUnit}
                                            </Badge>
                                        </div>
                                        <p className="mt-4 text-2xl font-bold text-[color:var(--text-primary)]">
                                            {formatScaled(
                                                stock?.quantityScaled || 0,
                                                ingredient.quantityScale
                                            )}
                                            {' '}
                                            <span className="text-sm font-semibold text-[color:var(--text-muted)]">
                                                {ingredient.canonicalUnit}
                                            </span>
                                        </p>
                                        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[color:var(--text-secondary)]">
                                            {reorderSignal && (
                                                <Badge variant="warning">
                                                    {t(
                                                        reorderSignal.status ===
                                                            'out_of_stock'
                                                            ? 'inventory.operations.out_of_stock'
                                                            : 'inventory.operations.low_stock',
                                                        {
                                                            defaultValue:
                                                                reorderSignal.status ===
                                                                    'out_of_stock'
                                                                    ? 'Out of stock'
                                                                    : 'Low stock',
                                                        }
                                                    )}
                                                </Badge>
                                            )}
                                            <span>
                                                {t(
                                                    'inventory.operations.inventory_value',
                                                    {
                                                        defaultValue:
                                                            'Inventory value',
                                                    }
                                                )}
                                                :{' '}
                                                {new Intl.NumberFormat(undefined, {
                                                    style: 'currency',
                                                    currency:
                                                        workspace.currency,
                                                }).format(
                                                    (stock?.inventoryValueMinor ||
                                                        0) /
                                                        currencyScale(
                                                            workspace.currency
                                                        )
                                                )}
                                            </span>
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    )}

                    {effectiveMode === 'receive' && (
                        <form
                            onSubmit={handleReceiving}
                            className="grid gap-4 lg:grid-cols-2"
                        >
                            <Select
                                required
                                name="supplierId"
                                label="Supplier"
                                className="min-h-11"
                            >
                                <option value="">Select supplier</option>
                                {workspace.suppliers.map((supplier) => (
                                    <option key={supplier.id} value={supplier.id}>
                                        {supplier.name} · {supplier.currency}
                                    </option>
                                ))}
                            </Select>
                            <Select
                                required
                                name="ingredientId"
                                label="Ingredient"
                                className="min-h-11"
                            >
                                <option value="">Select ingredient</option>
                                {workspace.ingredients.map((ingredient) => (
                                    <option key={ingredient.id} value={ingredient.id}>
                                        {ingredient.name} ({ingredient.canonicalUnit})
                                    </option>
                                ))}
                            </Select>
                            <Input
                                required
                                name="quantity"
                                label="Received quantity"
                                helperText="Enter the amount in the ingredient’s canonical unit."
                                inputMode="decimal"
                                min="0"
                                step="any"
                                className="min-h-11"
                            />
                            <Input
                                required
                                name="totalCost"
                                label={`Total cost (${workspace.currency})`}
                                inputMode="decimal"
                                min="0"
                                step="any"
                                className="min-h-11"
                            />
                            <Input
                                name="reference"
                                label="Supplier reference"
                                maxLength={120}
                                className="min-h-11"
                            />
                            <Textarea
                                name="note"
                                label="Receiving note"
                                maxLength={500}
                            />
                            <Button
                                type="submit"
                                loading={busy}
                                className="min-h-11 lg:col-span-2"
                                leftIcon={<Truck size={18} />}
                                disabled={
                                    workspace.ingredients.length === 0 ||
                                    workspace.suppliers.length === 0
                                }
                            >
                                Post receiving
                            </Button>
                        </form>
                    )}

                    {effectiveMode === 'adjust' && (
                        <form
                            onSubmit={handleAdjustment}
                            className="grid gap-4 lg:grid-cols-2"
                        >
                            <Select
                                required
                                name="ingredientId"
                                label="Ingredient"
                                className="min-h-11"
                            >
                                <option value="">Select ingredient</option>
                                {workspace.ingredients.map((ingredient) => (
                                    <option key={ingredient.id} value={ingredient.id}>
                                        {ingredient.name} ({ingredient.canonicalUnit})
                                    </option>
                                ))}
                            </Select>
                            <Select
                                required
                                name="operation"
                                label="Operation"
                                className="min-h-11"
                            >
                                <option value="waste">Record waste</option>
                                <option value="adjustment_add">Correction — add</option>
                                <option value="adjustment_remove">
                                    Correction — remove
                                </option>
                            </Select>
                            <Input
                                required
                                name="quantity"
                                label="Quantity"
                                helperText="Use the selected ingredient’s canonical unit."
                                inputMode="decimal"
                                min="0"
                                step="any"
                                className="min-h-11"
                            />
                            <Textarea
                                required
                                name="note"
                                label="Reason / note"
                                maxLength={500}
                            />
                            <Button
                                type="submit"
                                loading={busy}
                                className="min-h-11 lg:col-span-2"
                                leftIcon={<Scale size={18} />}
                                disabled={workspace.ingredients.length === 0}
                            >
                                Post ledger adjustment
                            </Button>
                        </form>
                    )}

                    {effectiveMode === 'transfer' && canManage && (
                        <form
                            onSubmit={handleTransfer}
                            className="grid gap-4 lg:grid-cols-2"
                        >
                            <Select
                                required
                                name="destinationLocationId"
                                label="Destination location"
                                className="min-h-11"
                            >
                                <option value="">Select destination</option>
                                {destinations.map((location) => (
                                    <option
                                        key={location.id}
                                        value={location.id}
                                        disabled={
                                            location.currency !== workspace.currency
                                        }
                                    >
                                        {location.name} · {location.currency}
                                        {location.currency !== workspace.currency
                                            ? ' — currency mismatch'
                                            : ''}
                                    </option>
                                ))}
                            </Select>
                            <Select
                                required
                                name="ingredientId"
                                label="Ingredient"
                                className="min-h-11"
                            >
                                <option value="">Select ingredient</option>
                                {workspace.ingredients.map((ingredient) => (
                                    <option key={ingredient.id} value={ingredient.id}>
                                        {ingredient.name} ({ingredient.canonicalUnit})
                                    </option>
                                ))}
                            </Select>
                            <Input
                                required
                                name="quantity"
                                label="Transfer quantity"
                                helperText="The server rejects insufficient stock, currency differences, and unit mismatches."
                                inputMode="decimal"
                                min="0"
                                step="any"
                                className="min-h-11"
                            />
                            <Textarea
                                name="note"
                                label="Transfer note"
                                maxLength={500}
                            />
                            <Button
                                type="submit"
                                loading={busy}
                                className="min-h-11 lg:col-span-2"
                                leftIcon={<ArrowLeftRight size={18} />}
                                disabled={
                                    compatibleDestinations.length === 0 ||
                                    workspace.ingredients.length === 0
                                }
                            >
                                Transfer atomically
                            </Button>
                        </form>
                    )}

                    {effectiveMode === 'purchase' && canManage && (
                        <div className="grid gap-6 xl:grid-cols-2">
                            <form
                                onSubmit={handlePurchaseOrderCreate}
                                className="grid content-start gap-4 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4"
                            >
                                <h3 className="font-bold text-[color:var(--text-primary)]">
                                    {t('inventory.operations.new_purchase_order', {
                                        defaultValue: 'New purchase order',
                                    })}
                                </h3>
                                <Select required name="supplierId" label={t(
                                    'inventory.operations.supplier',
                                    { defaultValue: 'Supplier' }
                                )} className="min-h-11">
                                    <option value="">
                                        {t('inventory.operations.select_supplier', {
                                            defaultValue: 'Select supplier',
                                        })}
                                    </option>
                                    {workspace.suppliers.map((supplier) => (
                                        <option key={supplier.id} value={supplier.id}>
                                            {supplier.name}
                                        </option>
                                    ))}
                                </Select>
                                <Select required name="ingredientId" label={t(
                                    'inventory.operations.ingredient',
                                    { defaultValue: 'Ingredient' }
                                )} className="min-h-11">
                                    <option value="">
                                        {t('inventory.operations.select_ingredient', {
                                            defaultValue: 'Select ingredient',
                                        })}
                                    </option>
                                    {workspace.ingredients.map((ingredient) => (
                                        <option key={ingredient.id} value={ingredient.id}>
                                            {ingredient.name}
                                        </option>
                                    ))}
                                </Select>
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <Input required name="quantity" label={t(
                                        'inventory.operations.ordered_quantity',
                                        { defaultValue: 'Ordered quantity' }
                                    )} inputMode="decimal" className="min-h-11" />
                                    <Select required name="unit" label={t(
                                        'inventory.operations.unit',
                                        { defaultValue: 'Unit' }
                                    )} className="min-h-11">
                                        {workspace.unitConversions.map((conversion) => (
                                            <option
                                                key={conversion.unit}
                                                value={conversion.unit}
                                            >
                                                {conversion.unit}
                                            </option>
                                        ))}
                                    </Select>
                                </div>
                                <Input
                                    required
                                    name="estimatedCost"
                                    label={t('inventory.operations.estimated_cost', {
                                        defaultValue: 'Estimated cost',
                                    })}
                                    inputMode="decimal"
                                    className="min-h-11"
                                />
                                <Input
                                    name="reference"
                                    label={t('inventory.operations.reference', {
                                        defaultValue: 'Reference',
                                    })}
                                    maxLength={120}
                                    className="min-h-11"
                                />
                                <Button type="submit" loading={busy} className="min-h-11">
                                    {t('inventory.operations.create_draft', {
                                        defaultValue: 'Create draft',
                                    })}
                                </Button>
                            </form>

                            <div className="grid content-start gap-3">
                                {workspace.purchaseOrders.map((purchaseOrder) => (
                                    <article
                                        key={purchaseOrder.id}
                                        className="rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4"
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <h3 className="font-bold text-[color:var(--text-primary)]">
                                                {purchaseOrder.reference ||
                                                    purchaseOrder.id}
                                            </h3>
                                            <Badge variant="outline">
                                                {purchaseOrder.status}
                                            </Badge>
                                        </div>
                                        <p className="mt-2 text-sm text-[color:var(--text-secondary)]">
                                            {purchaseOrder.supplierSnapshot.name}
                                        </p>
                                        <div className="mt-3 flex flex-wrap gap-2">
                                            {purchaseOrder.status === 'draft' && (
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    className="min-h-11"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        handlePurchaseOrderTransition(
                                                            purchaseOrder.id,
                                                            'submit'
                                                        )
                                                    }
                                                >
                                                    {t('inventory.operations.submit', {
                                                        defaultValue: 'Submit',
                                                    })}
                                                </Button>
                                            )}
                                            {['draft', 'submitted', 'partially_received']
                                                .includes(purchaseOrder.status) && (
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="secondary"
                                                    className="min-h-11"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        handlePurchaseOrderTransition(
                                                            purchaseOrder.id,
                                                            'cancel'
                                                        )
                                                    }
                                                >
                                                    {t('inventory.operations.cancel', {
                                                        defaultValue: 'Cancel',
                                                    })}
                                                </Button>
                                            )}
                                        </div>
                                    </article>
                                ))}
                            </div>

                            <form
                                onSubmit={handlePurchaseOrderReceiving}
                                className="grid gap-4 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4 xl:col-span-2 lg:grid-cols-2"
                            >
                                <h3 className="font-bold text-[color:var(--text-primary)] lg:col-span-2">
                                    {t('inventory.operations.receive_purchase_order', {
                                        defaultValue: 'Receive purchase order',
                                    })}
                                </h3>
                                <Select required name="purchaseOrderId" label={t(
                                    'inventory.operations.purchase_order',
                                    { defaultValue: 'Purchase order' }
                                )} className="min-h-11">
                                    <option value="">
                                        {t('inventory.operations.select_purchase_order', {
                                            defaultValue: 'Select purchase order',
                                        })}
                                    </option>
                                    {workspace.purchaseOrders
                                        .filter((order) => [
                                            'submitted',
                                            'partially_received',
                                        ].includes(order.status))
                                        .map((order) => (
                                            <option key={order.id} value={order.id}>
                                                {order.reference || order.id}
                                            </option>
                                        ))}
                                </Select>
                                <Select required name="ingredientId" label={t(
                                    'inventory.operations.ingredient',
                                    { defaultValue: 'Ingredient' }
                                )} className="min-h-11">
                                    <option value="">
                                        {t('inventory.operations.select_ingredient', {
                                            defaultValue: 'Select ingredient',
                                        })}
                                    </option>
                                    {workspace.ingredients.map((ingredient) => (
                                        <option key={ingredient.id} value={ingredient.id}>
                                            {ingredient.name}
                                        </option>
                                    ))}
                                </Select>
                                <Input required name="quantity" label={t(
                                    'inventory.operations.received_quantity',
                                    { defaultValue: 'Received quantity' }
                                )} inputMode="decimal" className="min-h-11" />
                                <Select required name="unit" label={t(
                                    'inventory.operations.unit',
                                    { defaultValue: 'Unit' }
                                )} className="min-h-11">
                                    {workspace.unitConversions.map((conversion) => (
                                        <option key={conversion.unit} value={conversion.unit}>
                                            {conversion.unit}
                                        </option>
                                    ))}
                                </Select>
                                <Input required name="totalCost" label={t(
                                    'inventory.operations.total_cost',
                                    { defaultValue: 'Total cost' }
                                )} inputMode="decimal" className="min-h-11" />
                                <Button
                                    type="submit"
                                    loading={busy}
                                    className="min-h-11 lg:self-end"
                                >
                                    {t('inventory.operations.post_receipt', {
                                        defaultValue: 'Post receipt',
                                    })}
                                </Button>
                            </form>
                        </div>
                    )}

                    {effectiveMode === 'count' && (
                        <div className="grid gap-6 xl:grid-cols-2">
                            <form
                                onSubmit={handleStockCountStart}
                                className="grid content-start gap-4 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4"
                            >
                                <h3 className="font-bold text-[color:var(--text-primary)]">
                                    {t('inventory.operations.start_stock_count', {
                                        defaultValue: 'Start physical count',
                                    })}
                                </h3>
                                <Select required name="ingredientId" label={t(
                                    'inventory.operations.ingredient',
                                    { defaultValue: 'Ingredient' }
                                )} className="min-h-11">
                                    <option value="">
                                        {t('inventory.operations.select_ingredient', {
                                            defaultValue: 'Select ingredient',
                                        })}
                                    </option>
                                    {workspace.ingredients.map((ingredient) => (
                                        <option key={ingredient.id} value={ingredient.id}>
                                            {ingredient.name}
                                        </option>
                                    ))}
                                </Select>
                                <Textarea name="note" label={t(
                                    'inventory.operations.count_note',
                                    { defaultValue: 'Count note' }
                                )} maxLength={500} />
                                <Button type="submit" loading={busy} className="min-h-11">
                                    {t('inventory.operations.start_count', {
                                        defaultValue: 'Start count',
                                    })}
                                </Button>
                            </form>
                            <form
                                onSubmit={handleStockCountFinalize}
                                className="grid content-start gap-4 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4"
                            >
                                <h3 className="font-bold text-[color:var(--text-primary)]">
                                    {t('inventory.operations.finalize_stock_count', {
                                        defaultValue: 'Finalize count',
                                    })}
                                </h3>
                                <Select required name="countItem" label={t(
                                    'inventory.operations.open_count',
                                    { defaultValue: 'Open count' }
                                )} className="min-h-11">
                                    <option value="">
                                        {t('inventory.operations.select_open_count', {
                                            defaultValue: 'Select open count',
                                        })}
                                    </option>
                                    {workspace.stockCounts
                                        .filter((count) => count.status === 'open')
                                        .flatMap((count) => count.items.map((item) => (
                                            <option
                                                key={`${count.id}:${item.ingredientId}`}
                                                value={`${count.id}:${item.ingredientId}`}
                                            >
                                                {item.name}
                                            </option>
                                        )))}
                                </Select>
                                <Input required name="quantity" label={t(
                                    'inventory.operations.counted_quantity',
                                    { defaultValue: 'Counted quantity' }
                                )} inputMode="decimal" className="min-h-11" />
                                <Select required name="unit" label={t(
                                    'inventory.operations.unit',
                                    { defaultValue: 'Unit' }
                                )} className="min-h-11">
                                    {workspace.unitConversions.map((conversion) => (
                                        <option key={conversion.unit} value={conversion.unit}>
                                            {conversion.unit}
                                        </option>
                                    ))}
                                </Select>
                                <Button type="submit" loading={busy} className="min-h-11">
                                    {t('inventory.operations.post_variance', {
                                        defaultValue: 'Post variance',
                                    })}
                                </Button>
                            </form>
                        </div>
                    )}

                    {effectiveMode === 'recipe' && canManage && (
                        <form onSubmit={handleRecipe} className="grid gap-4">
                            <div className="grid gap-4 lg:grid-cols-2">
                                <Select
                                    required
                                    name="productId"
                                    label="Menu product"
                                    className="min-h-11"
                                >
                                    <option value="">Select product</option>
                                    {products.filter((product) => product.id).map(
                                        (product) => (
                                            <option
                                                key={product.id}
                                                value={product.id}
                                            >
                                                {product.name}
                                            </option>
                                        )
                                    )}
                                </Select>
                                <Input
                                    required
                                    name="yieldQuantity"
                                    label="Recipe yield (servings)"
                                    defaultValue="1"
                                    inputMode="decimal"
                                    min="0"
                                    step="0.001"
                                    className="min-h-11"
                                />
                            </div>
                            <fieldset className="grid gap-3">
                                <legend className="text-sm font-bold text-[color:var(--text-primary)]">
                                    Bill of materials
                                </legend>
                                {recipeRows.map((row, index) => (
                                    <div
                                        key={row.id}
                                        className="grid gap-3 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-3 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,0.4fr)_auto]"
                                    >
                                        <Select
                                            required
                                            label={`Ingredient ${index + 1}`}
                                            value={row.ingredientId}
                                            className="min-h-11"
                                            onChange={(event) => {
                                                setRecipeRows((current) =>
                                                    current.map((candidate) =>
                                                        candidate.id === row.id
                                                            ? {
                                                                ...candidate,
                                                                ingredientId:
                                                                    event.target.value,
                                                            }
                                                            : candidate
                                                    )
                                                );
                                            }}
                                        >
                                            <option value="">Select ingredient</option>
                                            {workspace.ingredients.map(
                                                (ingredient) => (
                                                    <option
                                                        key={ingredient.id}
                                                        value={ingredient.id}
                                                    >
                                                        {ingredient.name} (
                                                        {ingredient.canonicalUnit})
                                                    </option>
                                                )
                                            )}
                                        </Select>
                                        <Input
                                            required
                                            label="Quantity"
                                            value={row.quantity}
                                            inputMode="decimal"
                                            min="0"
                                            step="any"
                                            className="min-h-11"
                                            onChange={(event) => {
                                                setRecipeRows((current) =>
                                                    current.map((candidate) =>
                                                        candidate.id === row.id
                                                            ? {
                                                                ...candidate,
                                                                quantity:
                                                                    event.target.value,
                                                            }
                                                            : candidate
                                                    )
                                                );
                                            }}
                                        />
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            className="min-h-11 self-end"
                                            aria-label={`Remove ingredient ${index + 1}`}
                                            disabled={recipeRows.length === 1}
                                            onClick={() => {
                                                setRecipeRows((current) =>
                                                    current.filter(
                                                        (candidate) =>
                                                            candidate.id !== row.id
                                                    )
                                                );
                                            }}
                                        >
                                            <Trash2 size={18} />
                                        </Button>
                                    </div>
                                ))}
                                <Button
                                    type="button"
                                    variant="secondary"
                                    className="min-h-11 justify-self-start"
                                    leftIcon={<Plus size={17} />}
                                    disabled={recipeRows.length >= 50}
                                    onClick={() => {
                                        setRecipeRows((current) => [
                                            ...current,
                                            newRecipeRow(),
                                        ]);
                                    }}
                                >
                                    Add ingredient
                                </Button>
                            </fieldset>
                            <Button
                                type="submit"
                                loading={busy}
                                className="min-h-11"
                                leftIcon={<ClipboardList size={18} />}
                                disabled={
                                    products.length === 0 ||
                                    workspace.ingredients.length === 0
                                }
                            >
                                Save recipe BOM
                            </Button>
                        </form>
                    )}

                    {effectiveMode === 'setup' && canManage && (
                        <div className="grid gap-6 xl:grid-cols-2">
                            <form
                                onSubmit={handleIngredientCreate}
                                className="grid content-start gap-4 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4"
                            >
                                <h3 className="font-bold text-[color:var(--text-primary)]">
                                    Add ingredient
                                </h3>
                                <Input
                                    required
                                    name="name"
                                    label="Ingredient name"
                                    maxLength={160}
                                    className="min-h-11"
                                />
                                <Input
                                    name="sku"
                                    label="SKU (optional)"
                                    maxLength={64}
                                    dir="ltr"
                                    className="min-h-11 font-mono uppercase"
                                />
                                <Select
                                    required
                                    name="canonicalUnit"
                                    label="Canonical unit"
                                    helperText="Kilograms convert to grams; liters convert to milliliters before submission."
                                    className="min-h-11"
                                >
                                    <option value="g">Gram (g)</option>
                                    <option value="ml">Milliliter (ml)</option>
                                    <option value="each">Each</option>
                                </Select>
                                <Input
                                    name="reorderPoint"
                                    label={t('inventory.operations.reorder_point', {
                                        defaultValue: 'Reorder point',
                                    })}
                                    inputMode="decimal"
                                    min="0"
                                    step="any"
                                    className="min-h-11"
                                />
                                <Input
                                    name="reorderQuantity"
                                    label={t(
                                        'inventory.operations.reorder_quantity',
                                        { defaultValue: 'Reorder quantity' }
                                    )}
                                    inputMode="decimal"
                                    min="0"
                                    step="any"
                                    className="min-h-11"
                                />
                                <Button
                                    type="submit"
                                    loading={busy}
                                    className="min-h-11"
                                    leftIcon={<Plus size={18} />}
                                >
                                    Create ingredient
                                </Button>
                            </form>

                            <form
                                onSubmit={handleSupplierCreate}
                                className="grid content-start gap-4 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4"
                            >
                                <h3 className="font-bold text-[color:var(--text-primary)]">
                                    Add supplier
                                </h3>
                                <Input
                                    required
                                    name="name"
                                    label="Supplier name"
                                    maxLength={160}
                                    className="min-h-11"
                                />
                                <Input
                                    required
                                    name="leadTimeDays"
                                    type="number"
                                    label="Lead time (days)"
                                    defaultValue="0"
                                    min="0"
                                    max="365"
                                    step="1"
                                    className="min-h-11"
                                />
                                <div className="flex min-h-11 items-center justify-between rounded-xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] px-4">
                                    <span className="text-sm font-semibold text-[color:var(--text-primary)]">
                                        Supplier currency
                                    </span>
                                    <Badge variant="outline">
                                        {workspace.currency}
                                    </Badge>
                                </div>
                                <Button
                                    type="submit"
                                    loading={busy}
                                    className="min-h-11"
                                    leftIcon={<Plus size={18} />}
                                >
                                    Create supplier
                                </Button>
                            </form>
                        </div>
                    )}
                </div>
            ) : null}
        </section>
    );
}
