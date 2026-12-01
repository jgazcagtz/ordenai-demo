import { useEffect, useMemo, useState } from 'react';
import { EyeOff, Globe2, RefreshCw, Save } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useOrganization } from '../../hooks/useOrganization';
import { useToast } from '../../hooks/useToast';
import {
    getCatalogWorkspace,
    publishCatalog,
    saveCatalogOverride,
    unpublishCatalog,
} from '../../services/enterpriseApi';
import type {
    CatalogModifierOverride,
    CatalogScheduleWindow,
    CatalogWorkspace,
    CatalogWorkspaceItem,
} from '../../types/enterprise';
import { Button } from '../ui/Button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '../ui/Card';
import { Input, Select } from '../ui/Input';
import {
    currencyInputStep,
    majorToMinor,
    minorToDecimalString,
} from '../../utils/currency';

type Availability = 'inherit' | 'available' | 'unavailable';
type ScheduleMode = 'inherit' | 'always' | 'daily' | 'weekdays' | 'weekends';

interface ModifierDraft {
    id: string;
    name: string;
    price: string;
    availability: Availability;
}

interface Draft {
    price: string;
    availability: Availability;
    schedule: ScheduleMode;
    start: string;
    end: string;
    modifiers: ModifierDraft[];
}

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS = [1, 2, 3, 4, 5];
const WEEKENDS = [0, 6];

function sameDays(left: number[], right: number[]) {
    const sorted = [...left].sort((a, b) => a - b);
    return sorted.length === right.length &&
        sorted.every((day, index) => day === right[index]);
}

function availability(value: boolean | undefined): Availability {
    return value === undefined
        ? 'inherit'
        : value
            ? 'available'
            : 'unavailable';
}

function scheduleMode(
    schedule: CatalogScheduleWindow[] | null | undefined
): ScheduleMode {
    if (schedule === null || schedule === undefined) return 'inherit';
    if (!schedule.length) return 'always';
    if (sameDays(schedule[0].days, WEEKDAYS)) return 'weekdays';
    if (sameDays(schedule[0].days, WEEKENDS)) return 'weekends';
    return 'daily';
}

function displayPrice(value: number | undefined, currency: string) {
    return value === undefined ? '' : minorToDecimalString(value, currency);
}

function draftFromItem(item: CatalogWorkspaceItem, currency: string): Draft {
    const override = item.override;
    const schedule = override && Object.hasOwn(override, 'schedule')
        ? override.schedule
        : null;
    const firstWindow = Array.isArray(schedule) ? schedule[0] : null;
    const modifiers = new Map(
        (override?.modifiers || []).map((entry) => [entry.id, entry])
    );
    return {
        price: displayPrice(override?.priceMinor, currency),
        availability: availability(override?.available),
        schedule: scheduleMode(schedule),
        start: firstWindow?.start || '09:00',
        end: firstWindow?.end || '17:00',
        modifiers: item.modifiers.map((modifier) => {
            const entry = modifiers.get(modifier.id);
            return {
                id: modifier.id,
                name: modifier.name,
                price: displayPrice(entry?.priceMinor, currency),
                availability: availability(entry?.available),
            };
        }),
    };
}

function toMinorUnits(value: string, currency: string) {
    if (!value.trim()) return undefined;
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) {
        throw new Error('invalid_price');
    }
    try {
        return majorToMinor(value, currency);
    } catch {
        throw new Error('invalid_price');
    }
}

function toSchedule(draft: Draft): CatalogScheduleWindow[] | null {
    if (draft.schedule === 'inherit') return null;
    if (draft.schedule === 'always') return [];
    const days = draft.schedule === 'weekdays'
        ? WEEKDAYS
        : draft.schedule === 'weekends'
            ? WEEKENDS
            : ALL_DAYS;
    return [{ days, start: draft.start, end: draft.end }];
}

export function CatalogPublishingPanel() {
    const { t } = useTranslation();
    const toast = useToast();
    const { activeOrganization, activeLocation, role } = useOrganization();
    const [workspace, setWorkspace] = useState<CatalogWorkspace | null>(null);
    const [selectedId, setSelectedId] = useState('');
    const [draft, setDraft] = useState<Draft | null>(null);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const canManage = ['org_owner', 'org_admin', 'location_manager'].includes(
        role || ''
    );
    const selected = useMemo(
        () => workspace?.items.find((item) => item.id === selectedId) || null,
        [selectedId, workspace]
    );

    const load = async () => {
        if (!activeOrganization?.id || !activeLocation?.id) {
            setWorkspace(null);
            return;
        }
        setLoading(true);
        try {
            const next = await getCatalogWorkspace({
                orgId: activeOrganization.id,
                locationId: activeLocation.id,
            });
            setWorkspace(next);
            setSelectedId((current) =>
                next.items.some((item) => item.id === current)
                    ? current
                    : next.items[0]?.id || ''
            );
        } catch (error) {
            console.error('Failed to load catalog workspace', error);
            toast.error(t(
                'catalog.load_error',
                'The location catalog could not be loaded.'
            ));
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        void load();
        // Scope changes are the only reason to replace this server state.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeOrganization?.id, activeLocation?.id]);

    useEffect(() => {
        setDraft(
            selected && workspace
                ? draftFromItem(selected, workspace.currency)
                : null
        );
    }, [selected, workspace]);

    const changeModifier = (
        id: string,
        patch: Partial<ModifierDraft>
    ) => {
        setDraft((current) => current ? {
            ...current,
            modifiers: current.modifiers.map((modifier) =>
                modifier.id === id ? { ...modifier, ...patch } : modifier
            ),
        } : null);
    };

    const save = async () => {
        if (
            !draft ||
            !selected ||
            !workspace ||
            !activeOrganization?.id ||
            !activeLocation?.id
        ) return;
        setSaving(true);
        try {
            const modifiers: CatalogModifierOverride[] = draft.modifiers
                .map((modifier) => {
                    const priceMinor = toMinorUnits(
                        modifier.price,
                        workspace.currency
                    );
                    const available = modifier.availability === 'inherit'
                        ? undefined
                        : modifier.availability === 'available';
                    return {
                        id: modifier.id,
                        ...(priceMinor === undefined ? {} : { priceMinor }),
                        ...(available === undefined ? {} : { available }),
                    };
                })
                .filter((modifier) =>
                    modifier.priceMinor !== undefined ||
                    modifier.available !== undefined
                );
            const priceMinor = toMinorUnits(draft.price, workspace.currency);
            const available = draft.availability === 'inherit'
                ? undefined
                : draft.availability === 'available';
            await saveCatalogOverride({
                orgId: activeOrganization.id,
                locationId: activeLocation.id,
                itemId: selected.id,
                ...(priceMinor === undefined ? {} : { priceMinor }),
                ...(available === undefined ? {} : { available }),
                schedule: toSchedule(draft),
                modifiers,
            });
            toast.success(t('catalog.override_saved', 'Location override saved.'));
            await load();
        } catch (error) {
            console.error('Failed to save catalog override', error);
            toast.error(error instanceof Error && error.message === 'invalid_price'
                ? t('catalog.invalid_price', 'Enter a valid non-negative price.')
                : t('catalog.save_error', 'The override could not be saved.'));
        } finally {
            setSaving(false);
        }
    };

    const setPublished = async (publish: boolean) => {
        if (!activeOrganization?.id || !activeLocation?.id) return;
        setSaving(true);
        try {
            const scope = {
                orgId: activeOrganization.id,
                locationId: activeLocation.id,
            };
            if (publish) await publishCatalog(scope);
            else await unpublishCatalog(scope);
            toast.success(publish
                ? t('catalog.published_success', 'A new menu revision is live.')
                : t('catalog.unpublished_success', 'The public menu is now offline.'));
            await load();
        } catch (error) {
            console.error('Failed to change catalog publication', error);
            toast.error(t(
                'catalog.publish_error',
                'The publication state could not be changed.'
            ));
        } finally {
            setSaving(false);
        }
    };

    if (!activeOrganization || !activeLocation) return null;
    const published = workspace?.publishState === 'published';
    const currencyOverridesComplete = workspace?.items.every(
        (item) => item.currencyOverride.complete
    ) ?? true;

    return (
        <Card variant="elevated">
            <CardHeader className="flex-col sm:flex-row">
                <div>
                    <CardTitle className="flex items-center gap-2">
                        <Globe2 aria-hidden="true" size={20} />
                        {t('catalog.location_title', 'Location menu')}
                    </CardTitle>
                    <CardDescription className="mt-1">
                        {t(
                            'catalog.location_description',
                            'Set location prices, hours, and options, then publish an immutable revision.'
                        )}
                    </CardDescription>
                </div>
                <span className={`inline-flex min-h-11 items-center rounded-full px-3 text-sm font-semibold ${
                    published
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-900'
                }`}>
                    {published
                        ? t('catalog.status_published', 'Published')
                        : t('catalog.status_draft', 'Draft')}
                </span>
            </CardHeader>
            <CardContent className="space-y-5">
                <dl className="grid gap-3 sm:grid-cols-3">
                    {[
                        [t('catalog.location_label', 'Location'), activeLocation.name],
                        [t('catalog.items_label', 'Menu items'), workspace?.items.length ?? 0],
                        [t('catalog.revision_label', 'Revision'), workspace?.revision ||
                            t('catalog.revision_none', 'Not published')],
                    ].map(([label, value]) => (
                        <div
                            key={String(label)}
                            className="rounded-xl bg-[color:var(--bg-secondary)] p-3"
                        >
                            <dt className="text-xs font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
                                {label}
                            </dt>
                            <dd className="mt-1 truncate font-semibold text-[color:var(--text-primary)]">
                                {value}
                            </dd>
                        </div>
                    ))}
                </dl>

                {canManage && workspace?.items.length ? (
                    <div className="space-y-4 rounded-2xl border border-[color:var(--border-color)] p-4">
                        <Select
                            label={t('catalog.item_label', 'Menu item')}
                            value={selectedId}
                            onChange={(event) => setSelectedId(event.target.value)}
                            className="min-h-11"
                        >
                            {workspace.items.map((item) => (
                                <option key={item.id} value={item.id}>
                                    {item.name}
                                </option>
                            ))}
                        </Select>
                        {draft && selected ? (
                            <>
                                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                                    <Input
                                        label={t('catalog.override_price', 'Location price')}
                                        type="number"
                                        min="0"
                                        step={currencyInputStep(workspace.currency)}
                                        value={draft.price}
                                        placeholder={selected.currencyOverride.required
                                            ? ''
                                            : displayPrice(
                                                selected.effective.priceMinor,
                                                workspace.currency
                                            )}
                                        onChange={(event) => setDraft({
                                            ...draft,
                                            price: event.target.value,
                                        })}
                                        helperText={selected.currencyOverride.required
                                            ? t(
                                                'catalog.currency_override_price_help',
                                                `Required: the base price uses ${selected.currency}, so enter a ${workspace.currency} price.`
                                            )
                                            : t(
                                                'catalog.override_price_help',
                                                'Leave blank to use the organization price.'
                                            )}
                                    />
                                    <Select
                                        label={t('catalog.override_availability', 'Availability')}
                                        value={draft.availability}
                                        onChange={(event) => setDraft({
                                            ...draft,
                                            availability: event.target.value as Availability,
                                        })}
                                    >
                                        <option value="inherit">{t('catalog.inherit', 'Use organization setting')}</option>
                                        <option value="available">{t('catalog.available', 'Available')}</option>
                                        <option value="unavailable">{t('catalog.unavailable', 'Unavailable')}</option>
                                    </Select>
                                    <Select
                                        label={t('catalog.schedule_label', 'Ordering schedule')}
                                        value={draft.schedule}
                                        onChange={(event) => setDraft({
                                            ...draft,
                                            schedule: event.target.value as ScheduleMode,
                                        })}
                                    >
                                        <option value="inherit">{t('catalog.schedule_inherit', 'Use organization schedule')}</option>
                                        <option value="always">{t('catalog.schedule_always', 'Always available')}</option>
                                        <option value="daily">{t('catalog.schedule_daily', 'Every day')}</option>
                                        <option value="weekdays">{t('catalog.schedule_weekdays', 'Weekdays')}</option>
                                        <option value="weekends">{t('catalog.schedule_weekends', 'Weekends')}</option>
                                    </Select>
                                </div>
                                {!['inherit', 'always'].includes(draft.schedule) ? (
                                    <div className="grid gap-4 sm:grid-cols-2">
                                        <Input
                                            label={t('catalog.schedule_start', 'Starts')}
                                            type="time"
                                            value={draft.start}
                                            onChange={(event) => setDraft({
                                                ...draft,
                                                start: event.target.value,
                                            })}
                                        />
                                        <Input
                                            label={t('catalog.schedule_end', 'Ends')}
                                            type="time"
                                            value={draft.end}
                                            onChange={(event) => setDraft({
                                                ...draft,
                                                end: event.target.value,
                                            })}
                                        />
                                    </div>
                                ) : null}
                                {draft.modifiers.length ? (
                                    <fieldset className="space-y-3">
                                        <legend className="text-sm font-bold text-[color:var(--text-primary)]">
                                            {t('catalog.modifier_overrides', 'Option overrides')}
                                        </legend>
                                        {draft.modifiers.map((modifier) => (
                                            <div
                                                key={modifier.id}
                                                className="grid gap-3 rounded-xl bg-[color:var(--bg-secondary)] p-3 sm:grid-cols-3 sm:items-end"
                                            >
                                                <p className="min-h-11 self-center font-semibold text-[color:var(--text-primary)]">
                                                    {modifier.name}
                                                </p>
                                                <Input
                                                    label={t('catalog.modifier_price', 'Price')}
                                                    type="number"
                                                    min="0"
                                                    step={currencyInputStep(workspace.currency)}
                                                    value={modifier.price}
                                                    placeholder={selected.currencyOverride.required
                                                        ? ''
                                                        : displayPrice(
                                                            selected.modifiers.find(
                                                                (candidate) =>
                                                                    candidate.id === modifier.id
                                                            )?.priceMinor,
                                                            workspace.currency
                                                        )}
                                                    onChange={(event) =>
                                                        changeModifier(modifier.id, {
                                                            price: event.target.value,
                                                        })}
                                                />
                                                <Select
                                                    label={t('catalog.modifier_availability', 'Availability')}
                                                    value={modifier.availability}
                                                    onChange={(event) =>
                                                        changeModifier(modifier.id, {
                                                            availability: event.target.value as Availability,
                                                        })}
                                                >
                                                    <option value="inherit">{t('catalog.inherit_short', 'Inherit')}</option>
                                                    <option value="available">{t('catalog.available', 'Available')}</option>
                                                    <option value="unavailable">{t('catalog.unavailable', 'Unavailable')}</option>
                                                </Select>
                                            </div>
                                        ))}
                                    </fieldset>
                                ) : null}
                                <Button
                                    type="button"
                                    variant="secondary"
                                    loading={saving}
                                    leftIcon={<Save aria-hidden="true" size={18} />}
                                    onClick={() => void save()}
                                >
                                    {t('catalog.save_override', 'Save location override')}
                                </Button>
                            </>
                        ) : null}
                    </div>
                ) : null}

                {!loading && !workspace?.items.length ? (
                    <p className="rounded-xl bg-[color:var(--bg-secondary)] p-4 text-sm text-[color:var(--text-secondary)]">
                        {t('catalog.empty', 'Add an organization menu item before publishing.')}
                    </p>
                ) : null}

                {!currencyOverridesComplete ? (
                    <p
                        role="alert"
                        className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm font-semibold text-amber-900"
                    >
                        {t(
                            'catalog.currency_overrides_required',
                            'This location uses a different currency. Enter a location price for every item and option before publishing.'
                        )}
                    </p>
                ) : null}

                <div className="flex flex-col gap-3 sm:flex-row sm:justify-between">
                    <Button
                        type="button"
                        variant="ghost"
                        loading={loading}
                        leftIcon={<RefreshCw aria-hidden="true" size={18} />}
                        onClick={() => void load()}
                    >
                        {t('catalog.refresh', 'Refresh')}
                    </Button>
                    {canManage ? (
                        <Button
                            type="button"
                            variant={published ? 'danger' : 'primary'}
                            loading={saving}
                            disabled={!published && (
                                !workspace?.items.length ||
                                !currencyOverridesComplete
                            )}
                            leftIcon={published
                                ? <EyeOff aria-hidden="true" size={18} />
                                : <Globe2 aria-hidden="true" size={18} />}
                            onClick={() => void setPublished(!published)}
                        >
                            {published
                                ? t('catalog.unpublish', 'Unpublish menu')
                                : t('catalog.publish', 'Publish revision')}
                        </Button>
                    ) : null}
                </div>
            </CardContent>
        </Card>
    );
}
