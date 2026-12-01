import { useAuth } from './useAuth';
import { useOrganization } from './useOrganization';

export function useRestaurantScope() {
    const { user } = useAuth();
    const organization = useOrganization();
    return {
        ...organization,
        orgId: organization.activeOrganization?.id || user?.uid || '',
        restaurantId: organization.activeLocation?.id || user?.uid || '',
        locationId: organization.activeLocation?.id || user?.uid || '',
        legacyOwnerId: user?.uid || '',
    };
}
