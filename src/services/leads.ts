const LEAD_ENDPOINT = '/api/v1/public/leads';
const GENERIC_ERROR = 'We could not submit your request. Please try again.';

export interface LeadInput {
    name: string;
    email: string;
    phone?: string;
    restaurantName?: string;
    message?: string;
    locale?: string;
    source?: string;
    website?: string;
}

export class LeadSubmissionError extends Error {
    readonly status: number;
    readonly requestId?: string;

    constructor(status: number, requestId?: string) {
        super(GENERIC_ERROR);
        this.name = 'LeadSubmissionError';
        this.status = status;
        this.requestId = requestId;
    }
}

export const submitLead = async (input: LeadInput): Promise<void> => {
    const email = input.email.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error('Invalid email address');
    }
    if (!input.name.trim()) {
        throw new Error('Name is required');
    }

    const response = await fetch(LEAD_ENDPOINT, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify({
            name: input.name.trim(),
            email,
            phone: input.phone?.trim() || '',
            restaurantName: input.restaurantName?.trim() || '',
            message: input.message?.trim() || '',
            locale: input.locale || (typeof navigator !== 'undefined' ? navigator.language : ''),
            source: input.source || 'landing_contact_form',
            website: input.website?.trim() || '',
        }),
    });

    const payload = await response.json().catch(() => ({})) as {
        ok?: boolean;
        requestId?: string;
    };
    if (!response.ok || payload.ok !== true) {
        throw new LeadSubmissionError(response.status, payload.requestId);
    }
};
