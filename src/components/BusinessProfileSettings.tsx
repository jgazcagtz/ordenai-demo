import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useOrganization } from '../hooks/useOrganization';
import { updateBusinessProfile } from '../services/enterpriseApi';
import { BUSINESS_TYPES, normalizeBusinessProfile, type BusinessType } from '../../shared/businessProfiles.js';

export default function BusinessProfileSettings() {
    const { t } = useTranslation();
    const { activeLocation, activeOrganization, refresh } = useOrganization();
    const current = normalizeBusinessProfile(activeLocation, activeOrganization);
    const [selection, setSelection] = useState<BusinessType | ''>('');
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState('');
    const [failed, setFailed] = useState(false);
    const save = async () => {
        if (!activeOrganization || !activeLocation || !selection) return;
        setSaving(true);
        setNotice('');
        setFailed(false);
        try {
            await updateBusinessProfile(activeOrganization.id, activeLocation.id, selection);
            await refresh();
            setSelection('');
            setNotice(t('business.saved', 'Business type saved. Review and republish your catalog to apply the new experience.'));
        } catch (error) {
            setFailed(true);
            setNotice(error instanceof Error ? error.message : t('business.save_error', 'The business type could not be saved.'));
        } finally {
            setSaving(false);
        }
    };
    return <section className="dashboard-card mb-5" aria-labelledby="business-type-heading">
        <h2 id="business-type-heading" className="text-lg font-bold">{t('business.type_label', 'Business type')}</h2>
        <p className="my-3 text-sm text-[var(--text-secondary)]">{t('business.type_help', 'Choose the tools your business needs. Changing type pauses the public catalog until you review and publish it again.')}</p>
        <label htmlFor="business-type" className="sr-only">{t('business.type_label', 'Business type')}</label>
        <div className="flex flex-wrap gap-3">
            <select id="business-type" className="min-h-11 max-w-full rounded-xl border bg-[var(--bg-primary)] px-3" value={selection || current.businessType} onChange={(event) => setSelection(event.target.value as BusinessType)} disabled={saving}>
                {BUSINESS_TYPES.map((type) => <option key={type} value={type}>{t(`business.${type}`, type.replaceAll('_', ' '))}</option>)}
            </select>
            <button type="button" className="min-h-11 rounded-xl bg-[var(--accent-color)] px-4 font-semibold text-white disabled:opacity-50" disabled={saving || !selection || selection === current.businessType} onClick={() => void save()}>{saving ? t('dashboard.saving', 'Saving…') : t('dashboard.save', 'Save')}</button>
        </div>
        {notice && <p className="mt-3 text-sm" role={failed ? 'alert' : 'status'}>{notice}</p>}
        {notice && !failed && <Link to="/owner/activation" className="inline-flex min-h-11 items-center font-semibold underline">{t('dashboard.nav_activation', 'Activation')}</Link>}
    </section>;
}
