import { auth, getAppCheckToken } from './firebase';

export interface ScrapeMenuScope {
    orgId: string;
    locationId: string;
}

export const scrapeMenu = async (url: string, scope: ScrapeMenuScope) => {
    try {
        const user = auth.currentUser;
        if (!user) throw new Error('Authentication is required');
        if (!scope.orgId || !scope.locationId) {
            throw new Error('An organization and location are required');
        }
        const [token, appCheckToken] = await Promise.all([
            user.getIdToken(),
            getAppCheckToken(),
        ]);
        const response = await fetch('/api/scraper', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
                ...(appCheckToken
                    ? { 'X-Firebase-AppCheck': appCheckToken }
                    : {}),
            },
            body: JSON.stringify({
                url,
                orgId: scope.orgId,
                locationId: scope.locationId,
            }),
        });

        if (!response.ok) {
            let errorMessage = `Failed to scrape website (HTTP ${response.status})`;
            try {
                const errorData = await response.json();
                if (errorData.error) {
                    errorMessage = errorData.error;
                    if (errorData.details) {
                        errorMessage += `: ${errorData.details}`;
                    }
                }
            } catch {
                errorMessage += `: ${response.statusText}`;
            }
            throw new Error(errorMessage);
        }

        const data = await response.json();
        return data;
    } catch (error) {
        console.error('Scraping Service Error:', error);
        throw error;
    }
};
