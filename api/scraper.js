// ─── Allowed Origins ─────────────────────────────────────────────────────────
import { acquireDistributedConcurrency } from './_aiSecurity.js';
import {
    EnterpriseApiError,
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
    verifyPublicAppCheck,
} from './_enterpriseApi.js';
import { getAdminDb } from './_firebaseAdmin.js';
import { fetchPublicHtml } from './_safeScraper.js';

const MAX_REQUEST_BODY_BYTES = 8 * 1024;
const SCRAPER_ROLES = ['org_owner', 'org_admin', 'location_manager'];

export default async function handler(request, response) {
    const prepared = prepareEnterpriseRequest(request, response, {
        methods: ['POST'],
    });
    if (!prepared.ok) return;

    let release = async () => {};
    try {
        const body = await readJsonBody(request, {
            maxBytes: MAX_REQUEST_BODY_BYTES,
        });
        if (!/^Bearer\s+\S+$/i.test(String(
            request.headers?.authorization || ''
        ))) {
            throw new EnterpriseApiError(
                401,
                'auth_required',
                'Authentication is required'
            );
        }
        const db = getAdminDb();
        const actor = await requireEnterpriseActor(request, {
            db,
            orgId: body.orgId,
            locationId: body.locationId,
            roles: SCRAPER_ROLES,
        });
        await verifyPublicAppCheck(request);
        const locationId = String(body.locationId || '').trim();
        const orgId = String(body.orgId || '').trim();
        if (!locationId || !orgId) {
            throw new EnterpriseApiError(
                400,
                'invalid_scope',
                'Organization and location are required'
            );
        }
        const locationSnapshot = await db.collection('locations')
            .doc(locationId)
            .get();
        if (
            !locationSnapshot.exists ||
            String(locationSnapshot.data()?.orgId || '') !== orgId
        ) {
            throw new EnterpriseApiError(
                403,
                'location_access_denied',
                'Location access denied'
            );
        }
        await enforceRateLimit({
            db,
            scope: 'owner_menu_scrape',
            subject: `${actor.uid}:${orgId}`,
            limit: 10,
            windowMs: 60_000,
        });
        release = await acquireDistributedConcurrency({
            db,
            keys: [{
                scope: 'owner_menu_scrape',
                subject: orgId,
                limit: 2,
            }],
            leaseMs: 30_000,
        });
        const scraped = await fetchPublicHtml(body.url);
        const targetUrl = scraped.url;
        const html = scraped.html;

        // Import cheerio dynamically
        const cheerio = await import('cheerio');
        const $ = cheerio.load(html);

        console.log('Parsing HTML for menu items and restaurant info...');

        // Extract restaurant information
        const restaurantInfo = {
            restaurantName: '',
            description: '',
            address: '',
            phone: '',
            email: '',
            hours: ''
        };

        // Try to get restaurant name from various sources
        const nameSelectors = [
            'h1.restaurant-name',
            'h1.business-name',
            '.site-title',
            'meta[property="og:site_name"]',
            'title'
        ];
        
        for (const selector of nameSelectors) {
            if (selector.startsWith('meta')) {
                const metaContent = $(selector).attr('content');
                if (metaContent && metaContent.length > 0) {
                    restaurantInfo.restaurantName = metaContent.split('|')[0].trim();
                    break;
                }
            } else if (selector === 'title') {
                const titleText = $(selector).text();
                if (titleText) {
                    restaurantInfo.restaurantName = titleText.split('|')[0].split('-')[0].trim();
                }
            } else {
                const text = $(selector).first().text().trim();
                if (text && text.length > 0 && text.length < 100) {
                    restaurantInfo.restaurantName = text;
                    break;
                }
            }
        }

        // Extract description
        const descriptionSelectors = [
            'meta[name="description"]',
            'meta[property="og:description"]',
            '.description',
            '.about',
            'p.lead'
        ];
        
        for (const selector of descriptionSelectors) {
            if (selector.startsWith('meta')) {
                const content = $(selector).attr('content');
                if (content && content.length > 20) {
                    restaurantInfo.description = content;
                    break;
                }
            } else {
                const text = $(selector).first().text().trim();
                if (text && text.length > 20) {
                    restaurantInfo.description = text;
                    break;
                }
            }
        }

        // Extract contact information using regex patterns
        const bodyText = $('body').text();
        
        // Phone number patterns
        const phonePatterns = [
            /\+?(\d{1,3})?[\s.-]?\(?(\d{3})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})/g,
            /tel:([+\d\s-()]+)/gi
        ];
        
        for (const pattern of phonePatterns) {
            const match = bodyText.match(pattern);
            if (match && match[0]) {
                restaurantInfo.phone = match[0].replace(/tel:/gi, '').trim();
                break;
            }
        }

        // Email pattern
        const emailPattern = /[\w.-]+@[\w.-]+\.\w+/g;
        const emailMatch = bodyText.match(emailPattern);
        if (emailMatch && emailMatch[0]) {
            restaurantInfo.email = emailMatch[0];
        }

        // Address - look for common patterns
        const addressSelectors = [
            '[class*="address"]',
            '[class*="location"]',
            'address',
            '[itemprop="address"]'
        ];
        
        for (const selector of addressSelectors) {
            const text = $(selector).first().text().trim();
            if (text && text.length > 10 && text.length < 200) {
                restaurantInfo.address = text;
                break;
            }
        }

        // Hours
        const hoursSelectors = [
            '[class*="hours"]',
            '[class*="schedule"]',
            '[class*="opening"]',
            '[itemprop="openingHours"]'
        ];
        
        for (const selector of hoursSelectors) {
            const text = $(selector).first().text().trim();
            if (text && text.length > 5) {
                restaurantInfo.hours = text;
                break;
            }
        }

        const menuItems = [];

        // Strategy 1: Look for common menu-related elements
        const menuSelectors = [
            '.menu-item',
            '.menu_item',
            '[class*="menu-item"]',
            '[class*="product"]',
            '[class*="dish"]',
            '[class*="food-item"]',
            '[data-product]',
            'article',
            '.item'
        ];

        menuSelectors.forEach(selector => {
            $(selector).each((i, elem) => {
                if (menuItems.length >= 100) return; // Increased limit to 100 items

                const $elem = $(elem);
                const name = $elem.find('h1, h2, h3, h4, h5, .name, .title, [class*="name"], [class*="title"], [data-name]').first().text().trim();
                const priceText = $elem.find('[class*="price"], .price, [class*="cost"], [data-price]').first().text().trim();
                const description = $elem.find('p, .description, [class*="desc"], [data-description]').first().text().trim();
                const category = $elem.find('[class*="category"], [data-category]').first().text().trim();

                // Extract price number - improved regex
                const priceMatch = priceText.match(/[\$€£]?\s*(\d{1,4}[,.]?\d{0,2})/);
                const price = priceMatch ? parseFloat(priceMatch[1].replace(',', '.')) : 0;

                // Validate item before adding
                if (name && name.length > 2 && name.length < 150 && !name.match(/^(menu|section|category)$/i)) {
                    const item = {
                        name,
                        price: price || 0,
                        description: description.substring(0, 300) || '', // Limit description length
                        category: category || ''
                    };
                    
                    // Avoid duplicates by checking if item with same name already exists
                    const isDuplicate = menuItems.some(existing => 
                        existing.name.toLowerCase() === item.name.toLowerCase()
                    );
                    
                    if (!isDuplicate) {
                        menuItems.push(item);
                    }
                }
            });
        });

        // Strategy 2: Look for table-based menus
        if (menuItems.length < 5) {
            console.log('Trying table-based extraction...');
            $('table tr').each((i, row) => {
                if (menuItems.length >= 100) return;

                const $row = $(row);
                const cells = $row.find('td, th');

                if (cells.length >= 2) {
                    const name = $(cells[0]).text().trim();
                    const priceText = $(cells[cells.length - 1]).text().trim();
                    const description = cells.length > 2 ? $(cells[1]).text().trim() : '';

                    const priceMatch = priceText.match(/[\$€£]?\s*(\d{1,4}[,.]?\d{0,2})/);
                    const price = priceMatch ? parseFloat(priceMatch[1].replace(',', '.')) : 0;

                    if (name && name.length > 2 && name.length < 150 && !name.match(/^(item|price|description)$/i)) {
                        const isDuplicate = menuItems.some(existing => 
                            existing.name.toLowerCase() === name.toLowerCase()
                        );
                        
                        if (!isDuplicate) {
                            menuItems.push({
                                name,
                                price: price || 0,
                                description: description.substring(0, 300) || '',
                                category: ''
                            });
                        }
                    }
                }
            });
        }

        // Strategy 3: Look for list-based menus
        if (menuItems.length < 5) {
            console.log('Trying list-based extraction...');
            $('ul li, ol li').each((i, item) => {
                if (menuItems.length >= 100) return;

                const $item = $(item);
                const text = $item.text().trim();

                if (text.length > 5 && text.length < 250) {
                    const priceMatch = text.match(/[\$€£]?\s*(\d{1,4}[,.]?\d{0,2})/);
                    const price = priceMatch ? parseFloat(priceMatch[1]?.replace(',', '.') || '0') : 0;

                    // Remove price from name
                    let name = text.replace(/[\$€£]?\s*\d{1,4}[,.]?\d{0,2}/, '').trim();
                    name = name.replace(/[-–—]\s*$/, '').trim(); // Remove trailing dashes

                    if (name.length > 2 && name.length < 150) {
                        const isDuplicate = menuItems.some(existing => 
                            existing.name.toLowerCase() === name.toLowerCase()
                        );
                        
                        if (!isDuplicate) {
                            menuItems.push({
                                name,
                                price: price || 0,
                                description: '',
                                category: ''
                            });
                        }
                    }
                }
            });
        }

        console.log('Scraping complete, found items:', menuItems.length);

        // Extract additional text content for training
        const textContent = [];
        $('p, li, div').each((i, elem) => {
            if (textContent.length >= 20) return;
            const text = $(elem).text().trim();
            if (text.length > 50 && text.length < 500 && !text.match(/cookie|privacy|terms/i)) {
                textContent.push(text);
            }
        });

        if (menuItems.length === 0 && !restaurantInfo.restaurantName) {
            return sendJson(response, 200, {
                ok: true,
                products: [],
                restaurantName: '',
                textContent: [],
                message: 'No menu items or restaurant information found. This website may not have a standard structure.',
                suggestion: 'Try using the AI generator instead, or provide the menu manually.',
                requestId: prepared.requestId,
            });
        }

        // Remove duplicates (already done in loop, but double check)
        const uniqueItems = [];
        const seen = new Set();

        for (const item of menuItems) {
            const key = item.name.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                uniqueItems.push(item);
            }
        }

        console.log('Returning', uniqueItems.length, 'unique items and restaurant info');

        return sendJson(response, 200, {
            ok: true,
            products: uniqueItems,
            restaurantName: restaurantInfo.restaurantName,
            description: restaurantInfo.description,
            address: restaurantInfo.address,
            phone: restaurantInfo.phone,
            email: restaurantInfo.email,
            hours: restaurantInfo.hours,
            textContent: textContent,
            source: targetUrl.hostname,
            requestId: prepared.requestId,
        });

    } catch (error) {
        const normalized = error?.statusCode
            ? new EnterpriseApiError(
                error.statusCode,
                error.code || 'scrape_failed',
                error.message
            )
            : error;
        return handleEnterpriseError(response, normalized, prepared.requestId);
    } finally {
        try {
            await release();
        } catch {
            // The leased semaphore self-expires; request completion must not fail
            // if best-effort release encounters a transient storage error.
        }
    }
}
