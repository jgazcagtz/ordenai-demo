import { useEffect, useMemo, useState } from 'react';
import {
    AlertTriangle,
    Building2,
    Loader2,
    Package,
    ReceiptText,
    ShoppingBag,
    Users,
} from 'lucide-react';
import {
    collection,
    getDocs,
    query,
    where,
    type DocumentData,
    type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { useTranslation } from 'react-i18next';
import ChainBenchmarking from '../components/Dashboard/ChainBenchmarking';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useOrganization } from '../hooks/useOrganization';
import { db } from '../services/firebase';
import type { Location } from '../types/enterprise';

const EXCLUDED_ORDER_STATUSES = new Set(['cancelled', 'rejected']);
const LOCATION_QUERY_CONCURRENCY = 4;

export interface LocationBenchmark {
    id: string;
    locationId: string;
    name: string;
    currency: string;
    totalOrders: number;
    totalRevenue: number;
    avgOrderValue: number;
    topProduct: string;
    totalProducts: number;
    customerCount: number;
    expenses: number;
}

interface BenchmarkLoadState {
    orgId: string;
    revision: number;
    benchmarks: LocationBenchmark[];
    error: string;
}

function cleanCurrency(value: unknown, fallback: string) {
    const currency = typeof value === 'string' ? value.trim().toUpperCase() : '';
    return /^[A-Z]{3}$/.test(currency) ? currency : fallback;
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

function orderAmount(data: DocumentData, currency: string) {
    if (Number.isSafeInteger(data.totalMinor)) {
        return Number(data.totalMinor) / currencyScale(currency);
    }
    const legacyTotal = Number(data.total || 0);
    return Number.isFinite(legacyTotal) ? legacyTotal : 0;
}

function expenseAmount(data: DocumentData, currency: string) {
    if (Number.isSafeInteger(data.amountMinor)) {
        return Number(data.amountMinor) / currencyScale(currency);
    }
    const legacyAmount = Number(data.amount || 0);
    return Number.isFinite(legacyAmount) ? legacyAmount : 0;
}

function documentMap(
    ...snapshots: Array<{ docs: QueryDocumentSnapshot<DocumentData>[] }>
) {
    const documents = new Map<string, QueryDocumentSnapshot<DocumentData>>();
    for (const snapshot of snapshots) {
        for (const document of snapshot.docs) documents.set(document.id, document);
    }
    return [...documents.values()];
}

async function loadLocationBenchmark(
    orgId: string,
    location: Location
): Promise<LocationBenchmark[]> {
    const [
        canonicalOrders,
        compatibleOrders,
        products,
        customers,
        expenses,
    ] = await Promise.all([
        getDocs(query(
            collection(db, 'orders'),
            where('orgId', '==', orgId),
            where('locationId', '==', location.id)
        )),
        getDocs(query(
            collection(db, 'orders'),
            where('restaurantId', '==', location.id)
        )),
        getDocs(query(
            collection(db, 'products'),
            where('restaurantId', '==', location.id)
        )),
        getDocs(query(
            collection(db, 'customers'),
            where('restaurantId', '==', location.id)
        )),
        getDocs(query(
            collection(db, 'expenses'),
            where('restaurantId', '==', location.id)
        )),
    ]);

    const eligibleOrders = documentMap(canonicalOrders, compatibleOrders)
        .map((document) => document.data())
        .filter((order) => {
            const tenantMatches = (!order.orgId || order.orgId === orgId) &&
                (!order.locationId || order.locationId === location.id);
            const status = String(order.status || 'pending').toLowerCase();
            return tenantMatches && !EXCLUDED_ORDER_STATUSES.has(status);
        });
    const tenantExpenses = expenses.docs
        .map((document) => document.data())
        .filter((expense) => !expense.orgId || expense.orgId === orgId);
    const customerCount = customers.docs.filter((document) => {
        const customer = document.data();
        return !customer.orgId || customer.orgId === orgId;
    }).length;
    const defaultCurrency = cleanCurrency(location.currency, 'USD');
    const currencies = new Set<string>([defaultCurrency]);
    eligibleOrders.forEach((order) => {
        currencies.add(cleanCurrency(order.currency, defaultCurrency));
    });
    tenantExpenses.forEach((expense) => {
        currencies.add(cleanCurrency(expense.currency, defaultCurrency));
    });

    return [...currencies].sort().map((currency) => {
        const currencyOrders = eligibleOrders.filter(
            (order) => cleanCurrency(order.currency, defaultCurrency) === currency
        );
        const currencyExpenses = tenantExpenses.filter(
            (expense) => cleanCurrency(expense.currency, defaultCurrency) === currency
        );
        const totalRevenue = currencyOrders.reduce(
            (sum, order) => sum + orderAmount(order, currency),
            0
        );
        const productCount = new Map<string, number>();
        for (const order of currencyOrders) {
            const items = Array.isArray(order.items) ? order.items : [];
            for (const item of items) {
                if (!item || typeof item !== 'object') continue;
                const name = String(item.name || '').trim();
                const quantity = Number(item.quantity || 0);
                if (!name || !Number.isFinite(quantity) || quantity <= 0) continue;
                productCount.set(name, (productCount.get(name) || 0) + quantity);
            }
        }
        const topProduct = [...productCount.entries()]
            .sort((left, right) => right[1] - left[1])[0]?.[0] || '—';

        return {
            id: `${location.id}:${currency}`,
            locationId: location.id,
            name: location.name,
            currency,
            totalOrders: currencyOrders.length,
            totalRevenue,
            avgOrderValue: currencyOrders.length > 0
                ? totalRevenue / currencyOrders.length
                : 0,
            topProduct,
            totalProducts: products.size,
            customerCount,
            expenses: currencyExpenses.reduce(
                (sum, expense) => sum + expenseAmount(expense, currency),
                0
            ),
        };
    });
}

async function loadBenchmarks(orgId: string, locations: Location[]) {
    const benchmarks: LocationBenchmark[] = [];
    for (
        let index = 0;
        index < locations.length;
        index += LOCATION_QUERY_CONCURRENCY
    ) {
        const batch = locations.slice(index, index + LOCATION_QUERY_CONCURRENCY);
        const results = await Promise.all(
            batch.map((location) => loadLocationBenchmark(orgId, location))
        );
        benchmarks.push(...results.flat());
    }
    return benchmarks;
}

export default function ChainBenchmarkingPage() {
    const { t, i18n } = useTranslation();
    const {
        activeOrganization,
        organizations,
    } = useOrganization();
    const [retryRevision, setRetryRevision] = useState(0);
    const [loadState, setLoadState] = useState<BenchmarkLoadState>({
        orgId: '',
        revision: -1,
        benchmarks: [],
        error: '',
    });
    const orgId = activeOrganization?.id || '';
    const permittedLocations = useMemo(
        () => organizations.find(
            (entry) => entry.organization.id === orgId
        )?.locations || [],
        [orgId, organizations]
    );
    const locationScopeKey = permittedLocations
        .map((location) => location.id)
        .sort()
        .join('|');

    useEffect(() => {
        if (!orgId) return;
        let current = true;
        void loadBenchmarks(orgId, permittedLocations)
            .then((benchmarks) => {
                if (!current) return;
                setLoadState({
                    orgId,
                    revision: retryRevision,
                    benchmarks,
                    error: '',
                });
            })
            .catch((error) => {
                if (!current) return;
                setLoadState({
                    orgId,
                    revision: retryRevision,
                    benchmarks: [],
                    error: error instanceof Error
                        ? error.message
                        : 'Location performance could not be loaded.',
                });
            });
        return () => {
            current = false;
        };
    }, [locationScopeKey, orgId, permittedLocations, retryRevision]);

    if (!activeOrganization) return null;

    const loading = loadState.orgId !== orgId ||
        loadState.revision !== retryRevision;
    const benchmarks = loading ? [] : loadState.benchmarks;
    const loadError = loading ? '' : loadState.error;
    const currencyGroups = new Map<string, LocationBenchmark[]>();
    for (const benchmark of benchmarks) {
        const group = currencyGroups.get(benchmark.currency) || [];
        group.push(benchmark);
        currencyGroups.set(benchmark.currency, group);
    }
    const sortedCurrencyGroups = [...currencyGroups.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([currency, entries]) => ({
            currency,
            entries: [...entries].sort((left, right) =>
                left.name.localeCompare(right.name)
            ),
        }));
    const mixedCurrencies = sortedCurrencyGroups.length > 1;

    const formatMoney = (currency: string, value: number) => {
        try {
            return new Intl.NumberFormat(i18n.language, {
                style: 'currency',
                currency,
            }).format(value);
        } catch {
            return `${currency} ${value.toFixed(2)}`;
        }
    };

    return (
        <div className="space-y-6">
            <header>
                <p className="text-sm font-semibold text-[color:var(--accent-color)]">
                    {activeOrganization.name}
                </p>
                <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold text-[color:var(--text-primary)] sm:text-3xl">
                    <Building2 size={28} aria-hidden="true" />
                    {t('chain.title', 'Chain benchmarking')}
                </h1>
                <p className="mt-2 max-w-3xl text-[color:var(--text-secondary)]">
                    {t(
                        'chain.subtitle',
                        'Compare the locations you are permitted to view. Cancelled and rejected orders are excluded.'
                    )}
                </p>
            </header>

            {mixedCurrencies && (
                <div
                    role="note"
                    className="flex items-start gap-3 rounded-xl border border-[color:var(--warning-color)] bg-[color:var(--warning-light)] p-4 text-sm text-[color:var(--text-primary)]"
                >
                    <AlertTriangle
                        className="mt-0.5 shrink-0 text-[color:var(--warning-color)]"
                        size={19}
                    />
                    <p>
                        {t(
                            'chain.currency_separation',
                            'Currencies are shown and analyzed separately. OrdenAI does not calculate a cross-currency total or assume an exchange rate.'
                        )}
                    </p>
                </div>
            )}

            {loadError && (
                <div
                    role="alert"
                    className="flex flex-col gap-3 rounded-xl border border-[color:var(--error-color)] bg-[color:var(--error-light)] p-4 text-sm text-[color:var(--error-color)] sm:flex-row sm:items-center sm:justify-between"
                >
                    <span>{loadError}</span>
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="min-h-11"
                        onClick={() => {
                            setLoadState({
                                orgId: '',
                                revision: -1,
                                benchmarks: [],
                                error: '',
                            });
                            setRetryRevision((current) => current + 1);
                        }}
                    >
                        {t('common.retry', 'Try again')}
                    </Button>
                </div>
            )}

            {loading ? (
                <div
                    className="grid min-h-72 place-items-center text-[color:var(--accent-color)]"
                    role="status"
                    aria-live="polite"
                >
                    <Loader2 className="animate-spin" size={32} />
                    <span className="sr-only">
                        {t('chain.loading', 'Loading location performance')}
                    </span>
                </div>
            ) : permittedLocations.length === 0 ? (
                <EmptyState
                    icon={<Building2 size={28} />}
                    title={t('chain.no_locations', 'No permitted locations')}
                    description={t(
                        'chain.no_locations_description',
                        'Ask an organization owner to grant you access to at least one location.'
                    )}
                />
            ) : (
                <div className="space-y-8">
                    {sortedCurrencyGroups.map(({ currency, entries }) => (
                        <section
                            key={currency}
                            aria-labelledby={`currency-${currency}`}
                            className="space-y-4"
                        >
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                                <div>
                                    <h2
                                        id={`currency-${currency}`}
                                        className="text-xl font-bold text-[color:var(--text-primary)]"
                                    >
                                        {t('chain.currency_group', '{{currency}} locations', {
                                            currency,
                                        })}
                                    </h2>
                                    <p className="text-sm text-[color:var(--text-secondary)]">
                                        {t(
                                            'chain.currency_group_help',
                                            'All monetary metrics below use {{currency}} only.',
                                            { currency }
                                        )}
                                    </p>
                                </div>
                                <Badge variant="outline" size="lg">
                                    {currency} · {entries.length}
                                </Badge>
                            </div>

                            <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                                {entries.map((location) => (
                                    <article
                                        key={location.id}
                                        className="rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-4 sm:p-5"
                                    >
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0">
                                                <h3 className="truncate text-base font-bold text-[color:var(--text-primary)]">
                                                    {location.name}
                                                </h3>
                                                <p className="mt-1 font-mono text-xs text-[color:var(--text-muted)]">
                                                    {currency}
                                                </p>
                                            </div>
                                            <Badge variant="accent">
                                                {location.totalOrders}
                                                {' '}
                                                {t('chain.orders_short', 'orders')}
                                            </Badge>
                                        </div>

                                        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                                            <div className="rounded-xl bg-[color:var(--bg-secondary)] p-3">
                                                <dt className="flex items-center gap-1.5 text-xs text-[color:var(--text-muted)]">
                                                    <ShoppingBag size={14} />
                                                    {t('chain.revenue', 'Revenue')}
                                                </dt>
                                                <dd className="mt-1 font-bold text-[color:var(--text-primary)]">
                                                    {formatMoney(currency, location.totalRevenue)}
                                                </dd>
                                            </div>
                                            <div className="rounded-xl bg-[color:var(--bg-secondary)] p-3">
                                                <dt className="text-xs text-[color:var(--text-muted)]">
                                                    {t('chain.average_order', 'Average order')}
                                                </dt>
                                                <dd className="mt-1 font-bold text-[color:var(--text-primary)]">
                                                    {formatMoney(currency, location.avgOrderValue)}
                                                </dd>
                                            </div>
                                            <div className="rounded-xl bg-[color:var(--bg-secondary)] p-3">
                                                <dt className="flex items-center gap-1.5 text-xs text-[color:var(--text-muted)]">
                                                    <ReceiptText size={14} />
                                                    {t('chain.expenses', 'Expenses')}
                                                </dt>
                                                <dd className="mt-1 font-bold text-[color:var(--text-primary)]">
                                                    {formatMoney(currency, location.expenses)}
                                                </dd>
                                            </div>
                                            <div className="rounded-xl bg-[color:var(--bg-secondary)] p-3">
                                                <dt className="flex items-center gap-1.5 text-xs text-[color:var(--text-muted)]">
                                                    <Package size={14} />
                                                    {t('chain.products', 'Products')}
                                                </dt>
                                                <dd className="mt-1 font-bold text-[color:var(--text-primary)]">
                                                    {location.totalProducts}
                                                </dd>
                                            </div>
                                        </dl>

                                        <div className="mt-3 flex flex-col gap-2 rounded-xl bg-[color:var(--bg-secondary)] p-3 text-sm text-[color:var(--text-secondary)] sm:flex-row sm:justify-between">
                                            <span className="flex items-center gap-1.5">
                                                <Users size={14} />
                                                {t('chain.customers', '{{count}} customers', {
                                                    count: location.customerCount,
                                                })}
                                            </span>
                                            <span className="truncate">
                                                {t('chain.top_product', 'Top: {{product}}', {
                                                    product: location.topProduct,
                                                })}
                                            </span>
                                        </div>
                                    </article>
                                ))}
                            </div>

                            {entries.length >= 2 ? (
                                <ChainBenchmarking
                                    locations={entries}
                                    period={t(
                                        'chain.period_currency',
                                        'All time · {{currency}}',
                                        { currency }
                                    )}
                                />
                            ) : (
                                <div className="rounded-xl border border-dashed border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4 text-sm text-[color:var(--text-secondary)]">
                                    {t(
                                        'chain.same_currency_required',
                                        'Add access to another {{currency}} location to run a fair same-currency comparison.',
                                        { currency }
                                    )}
                                </div>
                            )}
                        </section>
                    ))}
                </div>
            )}
        </div>
    );
}
