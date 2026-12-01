import { getCategories, createDefaultCategories, subscribeToCategories } from '../services/categories';

/**
 * Debug utility to check category status
 */
export async function debugCategories(restaurantId: string) {
    console.log('=== CATEGORY DEBUG START ===');
    console.log('Restaurant ID:', restaurantId);
    
    try {
        // Try to get categories
        console.log('Attempting to fetch categories...');
        const categories = await getCategories(restaurantId);
        console.log('Categories found:', categories.length);
        console.log('Category details:', categories);
        
        if (categories.length === 0) {
            console.log('No categories found! Creating default categories...');
            await createDefaultCategories(restaurantId);
            console.log('Default categories created. Fetching again...');
            
            const newCategories = await getCategories(restaurantId);
            console.log('New categories found:', newCategories.length);
            console.log('New category details:', newCategories);
        } else {
            console.log('Categories exist!');
            categories.forEach(cat => {
                console.log(`  - ${cat.name} (order: ${cat.order})`);
            });
        }
    } catch (error) {
        console.error('Error during category debug:', error);
    }
    
    console.log('=== CATEGORY DEBUG END ===');
}

/**
 * Test real-time subscription
 */
export function testCategorySubscription(restaurantId: string) {
    console.log('=== TESTING CATEGORY SUBSCRIPTION ===');
    console.log('Restaurant ID:', restaurantId);
    
    const unsubscribe = subscribeToCategories(
        restaurantId,
        (categories) => {
            console.log('Category subscription update received!');
            console.log('Categories count:', categories.length);
            console.log('Categories:', categories);
        },
        (error) => {
            console.error('Category subscription error:', error);
        }
    );
    
    console.log('Subscription active. It will log updates in real-time.');
    console.log('Call unsubscribe() to stop listening.');
    
    return unsubscribe;
}

declare global {
    interface Window {
        debugCategories?: typeof debugCategories;
        testCategorySubscription?: typeof testCategorySubscription;
    }
}

// Expose to window for easy debugging in browser console
if (typeof window !== 'undefined') {
    window.debugCategories = debugCategories;
    window.testCategorySubscription = testCategorySubscription;
}

