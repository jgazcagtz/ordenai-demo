import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { httpError } from './_ownerAuth.js';

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const FETCH_DEADLINE_MS = 12_000;
const ALLOWED_CONTENT_TYPES = [
    'text/html',
    'application/xhtml+xml',
    'text/plain',
];

function normalizeIpLiteral(value) {
    return String(value || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
}

function isPublicIpv4(address) {
    const octets = address.split('.').map(Number);
    if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
        return false;
    }

    const [a, b, c] = octets;
    return !(
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 0 && c === 0) ||
        (a === 192 && b === 0 && c === 2) ||
        (a === 192 && b === 168) ||
        (a === 198 && (b === 18 || b === 19)) ||
        (a === 198 && b === 51 && c === 100) ||
        (a === 203 && b === 0 && c === 113) ||
        a >= 224
    );
}

function ipv6Words(address) {
    let normalized = String(address || '').split('%')[0].toLowerCase();
    if (normalized.includes('.')) {
        const separator = normalized.lastIndexOf(':');
        const ipv4 = normalized.slice(separator + 1);
        const octets = ipv4.split('.').map(Number);
        if (
            octets.length !== 4 ||
            octets.some((value) =>
                !Number.isInteger(value) || value < 0 || value > 255
            )
        ) {
            return null;
        }
        normalized = `${normalized.slice(0, separator)}:${
            ((octets[0] << 8) | octets[1]).toString(16)
        }:${((octets[2] << 8) | octets[3]).toString(16)}`;
    }
    const halves = normalized.split('::');
    if (halves.length > 2) return null;
    const left = halves[0]
        ? halves[0].split(':').filter(Boolean)
        : [];
    const right = halves.length === 2 && halves[1]
        ? halves[1].split(':').filter(Boolean)
        : [];
    const missing = 8 - left.length - right.length;
    if (
        (halves.length === 1 && missing !== 0) ||
        (halves.length === 2 && missing < 1)
    ) {
        return null;
    }
    const groups = [
        ...left,
        ...Array(Math.max(0, missing)).fill('0'),
        ...right,
    ];
    if (
        groups.length !== 8 ||
        groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))
    ) {
        return null;
    }
    return groups.map((group) => Number.parseInt(group, 16));
}

export function isPublicIpAddress(value) {
    const address = normalizeIpLiteral(value);
    const family = net.isIP(address);
    if (family === 4) return isPublicIpv4(address);
    if (family !== 6) return false;
    const words = ipv6Words(address);
    if (!words) return false;

    // Permit only globally routable 2000::/3 space, then remove transition,
    // documentation, benchmarking, and identifier-only ranges that can embed
    // non-public IPv4 destinations or have non-global forwarding semantics.
    const inGlobalUnicast = words[0] >= 0x2000 && words[0] <= 0x3fff;
    if (!inGlobalUnicast) return false;
    if (words[0] === 0x2002) return false; // 6to4 embeds IPv4 in 2002::/16.
    if (words[0] === 0x2001) {
        if (words[1] === 0x0000) return false; // Teredo.
        if (words[1] === 0x0002) return false; // Benchmarking.
        if (words[1] === 0x0db8) return false; // Documentation.
        if ((words[1] & 0xfff0) === 0x0010) return false; // ORCHIDv1.
        if ((words[1] & 0xfff0) === 0x0020) return false; // ORCHIDv2.
    }
    return words[0] !== 0x3ffe; // Retired 6bone space.
}

export function validateScrapeUrl(value) {
    if (typeof value !== 'string' || !value.trim() || value.length > 2048) {
        throw httpError(400, 'A valid website URL is required', 'invalid_url');
    }

    let target;
    try {
        target = new URL(value.trim());
    } catch {
        throw httpError(400, 'A valid website URL is required', 'invalid_url');
    }

    if (!['http:', 'https:'].includes(target.protocol)) {
        throw httpError(400, 'Only HTTP and HTTPS URLs are allowed', 'invalid_url_protocol');
    }
    if (target.username || target.password) {
        throw httpError(400, 'URLs containing credentials are not allowed', 'url_credentials_forbidden');
    }
    if (target.port && !['80', '443'].includes(target.port)) {
        throw httpError(400, 'Only standard web ports are allowed', 'url_port_forbidden');
    }

    const hostname = normalizeIpLiteral(target.hostname);
    if (
        !hostname ||
        hostname === 'localhost' ||
        hostname.endsWith('.localhost') ||
        hostname.endsWith('.local') ||
        hostname.endsWith('.internal') ||
        hostname === 'metadata.google.internal'
    ) {
        throw httpError(400, 'This URL is not allowed', 'url_host_forbidden');
    }
    if (net.isIP(hostname) && !isPublicIpAddress(hostname)) {
        throw httpError(400, 'This URL is not allowed', 'url_address_forbidden');
    }
    return target;
}

async function resolvePublicAddress(target) {
    const hostname = normalizeIpLiteral(target.hostname);
    if (net.isIP(hostname)) {
        if (!isPublicIpAddress(hostname)) {
            throw httpError(400, 'This URL is not allowed', 'url_address_forbidden');
        }
        return { address: hostname, family: net.isIP(hostname) };
    }

    let addresses;
    try {
        addresses = await dnsLookup(hostname, { all: true, verbatim: true });
    } catch {
        throw httpError(400, 'The website hostname could not be resolved', 'url_dns_failed');
    }
    if (!addresses.length || addresses.some(({ address }) => !isPublicIpAddress(address))) {
        throw httpError(400, 'This URL is not allowed', 'url_address_forbidden');
    }
    return addresses[0];
}

function requestHtmlOnce(target, resolvedAddress, timeoutMs) {
    const client = target.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
        let settled = false;
        let deadlineTimer;
        const finish = (callback, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(deadlineTimer);
            callback(value);
        };
        const succeed = (value) => finish(resolve, value);
        const fail = (error) => finish(reject, error);
        const request = client.request(target, {
            method: 'GET',
            headers: {
                Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8',
                'Accept-Encoding': 'identity',
                'User-Agent': 'OrdenAI-Menu-Importer/1.0',
            },
            lookup(_hostname, options, callback) {
                if (options?.all) {
                    callback(null, [resolvedAddress]);
                    return;
                }
                callback(null, resolvedAddress.address, resolvedAddress.family);
            },
        }, (upstream) => {
            const status = upstream.statusCode || 502;
            const location = upstream.headers.location;
            if ([301, 302, 303, 307, 308].includes(status) && location) {
                upstream.resume();
                succeed({ status, location, contentType: '', html: '' });
                return;
            }

            const contentType = String(upstream.headers['content-type'] || '').toLowerCase();
            if (!ALLOWED_CONTENT_TYPES.some((allowed) => contentType.startsWith(allowed))) {
                upstream.resume();
                fail(httpError(415, 'The URL did not return a supported web page', 'scrape_content_type_unsupported'));
                return;
            }

            const declaredLength = Number(upstream.headers['content-length'] || 0);
            if (declaredLength > MAX_RESPONSE_BYTES) {
                upstream.resume();
                fail(httpError(413, 'The website response is too large', 'scrape_response_too_large'));
                return;
            }

            const chunks = [];
            let totalBytes = 0;
            upstream.on('data', (chunk) => {
                totalBytes += chunk.length;
                if (totalBytes > MAX_RESPONSE_BYTES) {
                    request.destroy(httpError(413, 'The website response is too large', 'scrape_response_too_large'));
                    return;
                }
                chunks.push(chunk);
            });
            upstream.on('end', () => {
                succeed({
                    status,
                    location: '',
                    contentType,
                    html: Buffer.concat(chunks).toString('utf8'),
                });
            });
        });

        request.setTimeout(timeoutMs, () => {
            request.destroy(httpError(504, 'The website took too long to respond', 'scrape_timeout'));
        });
        request.on('error', (error) => {
            fail(error?.statusCode
                ? error
                : httpError(502, 'The website could not be fetched', 'scrape_fetch_failed'));
        });
        deadlineTimer = setTimeout(() => {
            request.destroy(
                httpError(
                    504,
                    'The website took too long to respond',
                    'scrape_timeout'
                )
            );
        }, timeoutMs);
        request.end();
    });
}

function withinDeadline(promise, timeoutMs) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(
            () => reject(
                httpError(
                    504,
                    'The website took too long to respond',
                    'scrape_timeout'
                )
            ),
            Math.max(1, timeoutMs)
        );
        Promise.resolve(promise).then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (error) => {
                clearTimeout(timer);
                reject(error);
            }
        );
    });
}

export async function fetchPublicHtml(value) {
    const deadline = Date.now() + FETCH_DEADLINE_MS;
    let target = validateScrapeUrl(value);
    const visited = new Set();

    for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
        if (visited.has(target.href)) {
            throw httpError(400, 'The website redirect looped', 'scrape_redirect_loop');
        }
        visited.add(target.href);

        const dnsRemainingMs = deadline - Date.now();
        if (dnsRemainingMs <= 0) {
            throw httpError(504, 'The website took too long to respond', 'scrape_timeout');
        }

        const resolvedAddress = await withinDeadline(
            resolvePublicAddress(target),
            dnsRemainingMs
        );
        const requestRemainingMs = deadline - Date.now();
        if (requestRemainingMs <= 0) {
            throw httpError(504, 'The website took too long to respond', 'scrape_timeout');
        }
        const result = await requestHtmlOnce(
            target,
            resolvedAddress,
            requestRemainingMs
        );
        if (result.location) {
            if (redirectCount === MAX_REDIRECTS) {
                throw httpError(400, 'The website redirected too many times', 'scrape_redirect_limit');
            }
            const redirected = validateScrapeUrl(new URL(result.location, target).toString());
            if (target.protocol === 'https:' && redirected.protocol !== 'https:') {
                throw httpError(400, 'Insecure redirects are not allowed', 'scrape_redirect_downgrade');
            }
            target = redirected;
            continue;
        }
        if (result.status < 200 || result.status >= 300) {
            throw httpError(502, 'The website could not be fetched', 'scrape_upstream_failed');
        }
        return { url: target, html: result.html, contentType: result.contentType };
    }

    throw httpError(400, 'The website redirected too many times', 'scrape_redirect_limit');
}
