import dns from 'node:dns/promises';
import net from 'node:net';
import * as cheerio from 'cheerio';

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_REDIRECTS = 5;
const USER_AGENT = 'Mozilla/5.0 (compatible; SeoGeoAuditBot/1.0; +https://apify.com)';

const AI_CRAWLERS = [
    'GPTBot',
    'OAI-SearchBot',
    'ChatGPT-User',
    'ClaudeBot',
    'PerplexityBot',
    'Google-Extended',
    'CCBot',
    'Bytespider',
] as const;

export interface Recommendation {
    severity: 'high' | 'medium' | 'low';
    category: 'seo' | 'geo' | 'security';
    message: string;
}

export interface CrawlerStatus {
    bot: string;
    status: 'allowed' | 'blocked' | 'unspecified';
    matchedRule: string | null;
}

export interface AiCrawlerReadinessResult {
    url: string;
    origin: string;
    robotsTxtFound: boolean;
    robotsTxtUrl: string;
    sitemapUrls: string[];
    llmsTxt: { found: boolean; url: string; bytes: number; hasMarkdownLinks: boolean; preview: string | null };
    llmsFullTxt: { found: boolean; url: string; bytes: number };
    aiCrawlers: CrawlerStatus[];
    schemaTypes: string[];
    geoAiScore: number;
    recommendations: Recommendation[];
}

export interface FullWebsiteAuditResult {
    url: string;
    finalUrl: string;
    statusCode: number;
    responseTimeMs: number;
    contentType: string | null;
    htmlBytes: number;
    scores: {
        overallScore: number;
        seoScore: number;
        geoAiScore: number;
        securityScore: number;
    };
    seo: {
        title: string | null;
        titleLength: number;
        metaDescription: string | null;
        metaDescriptionLength: number;
        canonical: string | null;
        robotsMeta: string | null;
        viewport: string | null;
        lang: string | null;
        openGraph: Record<string, string>;
        twitterCard: Record<string, string>;
        headings: {
            h1Count: number;
            h1Texts: string[];
            h2Count: number;
            h3Count: number;
        };
        images: {
            total: number;
            missingAlt: number;
        };
        links: {
            internal: number;
            external: number;
        };
        wordCount: number;
    };
    geo: {
        llmsTxt: { found: boolean; url: string; bytes: number; hasMarkdownLinks: boolean; preview: string | null };
        llmsFullTxt: { found: boolean; url: string; bytes: number };
        robotsTxtFound: boolean;
        sitemapFound: boolean;
        sitemapUrls: string[];
        aiCrawlers: CrawlerStatus[];
        schemaTypes: string[];
        jsonLdCount: number;
    };
    techStack: string[];
    securityHeaders: {
        strictTransportSecurity: string | null;
        contentSecurityPolicy: string | null;
        xFrameOptions: string | null;
        xContentTypeOptions: string | null;
        referrerPolicy: string | null;
    };
    recommendations: Recommendation[];
}

function isPrivateIpv4(ip: string): boolean {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
}

function isPrivateIp(ip: string): boolean {
    const normalized = ip.toLowerCase().trim();
    const version = net.isIP(normalized);
    if (version === 4) {
        return isPrivateIpv4(normalized);
    }
    if (version === 6) {
        if (normalized === '::1' || normalized === '::') return true;
        if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
        if (normalized.startsWith('::ffff:')) {
            const embedded = normalized.slice(7);
            if (net.isIP(embedded) === 4) return isPrivateIpv4(embedded);
        }
        return false;
    }
    return true;
}

async function assertPublicUrl(rawUrl: string): Promise<URL> {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl.includes('://') ? rawUrl : `https://${rawUrl}`);
    } catch {
        throw new Error(`Invalid URL: "${rawUrl}"`);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`Unsupported protocol "${parsed.protocol}". Only http and https are allowed.`);
    }

    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
        !host ||
        host === 'localhost' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host.endsWith('.localhost')
    ) {
        throw new Error(`Blocked private/local hostname: "${host}"`);
    }

    if (net.isIP(host)) {
        if (isPrivateIp(host)) {
            throw new Error(`Blocked private/reserved IP address: "${host}"`);
        }
        return parsed;
    }

    const addresses = await dns.lookup(host, { all: true });
    if (addresses.length === 0) {
        throw new Error(`DNS lookup returned no addresses for "${host}"`);
    }
    for (const addr of addresses) {
        if (isPrivateIp(addr.address)) {
            throw new Error(`Blocked hostname "${host}" resolving to private/reserved IP "${addr.address}"`);
        }
    }

    return parsed;
}

interface SafeFetchResult {
    finalUrl: string;
    status: number;
    headers: Headers;
    body: string;
    bytes: number;
    responseTimeMs: number;
}

async function readBodyWithLimit(res: Response, maxBytes: number): Promise<{ body: string; bytes: number }> {
    const contentLength = res.headers.get('content-length');
    if (contentLength && Number(contentLength) > maxBytes) {
        throw new Error(`Response body exceeds maximum allowed size (${maxBytes} bytes).`);
    }
    if (!res.body) {
        return { body: '', bytes: 0 };
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            total += value.byteLength;
            if (total > maxBytes) {
                chunks.push(value.subarray(0, maxBytes - (total - value.byteLength)));
                await reader.cancel();
                break;
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }

    const merged = new Uint8Array(Math.min(total, maxBytes));
    let offset = 0;
    for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
    }
    return {
        body: new TextDecoder('utf-8', { fatal: false }).decode(merged),
        bytes: merged.byteLength,
    };
}

async function safeFetch(rawUrl: string): Promise<SafeFetchResult> {
    let currentUrl = await assertPublicUrl(rawUrl);
    const start = Date.now();

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        let res: Response;
        try {
            res = await fetch(currentUrl.toString(), {
                headers: {
                    'User-Agent': USER_AGENT,
                    Accept: 'text/html,application/xhtml+xml,text/plain,application/xml;q=0.9,*/*;q=0.8',
                },
                redirect: 'manual',
                signal: controller.signal,
            });
        } finally {
            clearTimeout(timer);
        }

        if (res.status >= 300 && res.status < 400) {
            const location = res.headers.get('location');
            if (!location) break;
            if (hop === MAX_REDIRECTS) {
                throw new Error(`Exceeded maximum redirects (${MAX_REDIRECTS}) fetching "${rawUrl}"`);
            }
            const nextUrl = new URL(location, currentUrl).toString();
            currentUrl = await assertPublicUrl(nextUrl);
            continue;
        }

        const { body, bytes } = await readBodyWithLimit(res, MAX_BODY_BYTES);
        return {
            finalUrl: currentUrl.toString(),
            status: res.status,
            headers: res.headers,
            body,
            bytes,
            responseTimeMs: Date.now() - start,
        };
    }

    throw new Error(`Failed to fetch "${rawUrl}"`);
}

async function tryFetchText(url: string): Promise<{ ok: boolean; status: number; body: string; bytes: number }> {
    try {
        const res = await safeFetch(url);
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        const looksLikeHtml404 = ct.includes('text/html') && res.body.toLowerCase().includes('<html');
        if (res.status >= 200 && res.status < 300 && !looksLikeHtml404) {
            return { ok: true, status: res.status, body: res.body, bytes: res.bytes };
        }
        return { ok: false, status: res.status, body: '', bytes: 0 };
    } catch {
        return { ok: false, status: 0, body: '', bytes: 0 };
    }
}

async function checkUrlExists(url: string): Promise<boolean> {
    try {
        const res = await safeFetch(url);
        return res.status >= 200 && res.status < 300;
    } catch {
        return false;
    }
}

function parseRobotsTxt(robotsBody: string): { sitemaps: string[]; crawlers: CrawlerStatus[] } {
    const sitemaps: string[] = [];
    const groups: { agents: string[]; rules: { type: 'allow' | 'disallow'; path: string }[] }[] = [];
    let currentGroup: { agents: string[]; rules: { type: 'allow' | 'disallow'; path: string }[] } | null = null;

    for (const rawLine of robotsBody.split(/\r?\n/)) {
        const line = rawLine.split('#')[0].trim();
        if (!line) continue;
        const idx = line.indexOf(':');
        if (idx === -1) continue;
        const key = line.slice(0, idx).trim().toLowerCase();
        const val = line.slice(idx + 1).trim();

        if (key === 'sitemap' && val) {
            sitemaps.push(val);
            continue;
        }
        if (key === 'user-agent') {
            if (!currentGroup || currentGroup.rules.length > 0) {
                currentGroup = { agents: [val.toLowerCase()], rules: [] };
                groups.push(currentGroup);
            } else {
                currentGroup.agents.push(val.toLowerCase());
            }
            continue;
        }
        if ((key === 'disallow' || key === 'allow') && currentGroup) {
            currentGroup.rules.push({ type: key, path: val });
        }
    }

    const crawlers: CrawlerStatus[] = AI_CRAWLERS.map((bot) => {
        const botLower = bot.toLowerCase();
        const specificGroups = groups.filter((g) => g.agents.includes(botLower));
        const targetGroups = specificGroups.length > 0 ? specificGroups : groups.filter((g) => g.agents.includes('*'));

        if (targetGroups.length === 0) {
            return { bot, status: 'unspecified', matchedRule: null };
        }

        const rules = targetGroups.flatMap((g) => g.rules);
        // Check root '/' rules (most restrictive match wins by longest prefix; Disallow: / blocks site)
        const allowRoot = rules.find((r) => r.type === 'allow' && (r.path === '/' || r.path === '/*'));
        const disallowRoot = rules.find((r) => r.type === 'disallow' && (r.path === '/' || r.path === '/*'));

        if (disallowRoot && !allowRoot) {
            return {
                bot,
                status: 'blocked',
                matchedRule: `${specificGroups.length > 0 ? bot : '*'}: Disallow: ${disallowRoot.path}`,
            };
        }
        if (allowRoot) {
            return {
                bot,
                status: 'allowed',
                matchedRule: `${specificGroups.length > 0 ? bot : '*'}: Allow: ${allowRoot.path}`,
            };
        }
        return {
            bot,
            status: 'allowed',
            matchedRule: specificGroups.length > 0 ? `${bot}: (no root disallow)` : '*: (no root disallow)',
        };
    });

    return { sitemaps, crawlers };
}

function extractSchemaTypes($: cheerio.CheerioAPI): { types: string[]; count: number } {
    const typeSet = new Set<string>();
    const scripts = $('script[type="application/ld+json"]');
    scripts.each((_i, el) => {
        const raw = $(el).html();
        if (!raw) return;
        try {
            const parsed = JSON.parse(raw);
            const visit = (node: unknown): void => {
                if (!node || typeof node !== 'object') return;
                if (Array.isArray(node)) {
                    for (const item of node) visit(item);
                    return;
                }
                const obj = node as Record<string, unknown>;
                const t = obj['@type'];
                if (typeof t === 'string') typeSet.add(t);
                else if (Array.isArray(t)) t.forEach((x) => typeof x === 'string' && typeSet.add(x));
                if (Array.isArray(obj['@graph'])) visit(obj['@graph']);
            };
            visit(parsed);
        } catch {
            // Ignore malformed JSON-LD
        }
    });
    return { types: Array.from(typeSet).sort(), count: scripts.length };
}

function detectTechStack(html: string, headers: Headers): string[] {
    const stack = new Set<string>();
    const lowerHtml = html.toLowerCase();
    const server = (headers.get('server') ?? '').toLowerCase();
    const poweredBy = (headers.get('x-powered-by') ?? '').toLowerCase();

    if (headers.get('cf-ray') || server.includes('cloudflare')) stack.add('Cloudflare');
    if (headers.get('x-vercel-id') || server.includes('vercel')) stack.add('Vercel');
    if (headers.get('x-nf-request-id') || server.includes('netlify')) stack.add('Netlify');
    if (headers.get('x-amz-cf-id') || server.includes('cloudfront')) stack.add('AWS CloudFront');
    if (server.includes('nginx')) stack.add('Nginx');
    if (poweredBy.includes('next.js') || lowerHtml.includes('__next_data__') || lowerHtml.includes('/_next/')) stack.add('Next.js');
    if (lowerHtml.includes('__nuxt__') || lowerHtml.includes('/_nuxt/')) stack.add('Nuxt');
    if (lowerHtml.includes('data-reactroot') || lowerHtml.includes('__react')) stack.add('React');
    if (lowerHtml.includes('wp-content/') || lowerHtml.includes('wp-includes/')) stack.add('WordPress');
    if (lowerHtml.includes('cdn.shopify.com') || headers.get('x-shopid')) stack.add('Shopify');
    if (lowerHtml.includes('website-files.com') || lowerHtml.includes('webflow')) stack.add('Webflow');
    if (lowerHtml.includes('googletagmanager.com') || lowerHtml.includes('gtag(')) stack.add('Google Analytics / GTM');
    if (lowerHtml.includes('js.stripe.com')) stack.add('Stripe');
    if (lowerHtml.includes('widget.intercom.io') || lowerHtml.includes('intercomsettings')) stack.add('Intercom');
    if (lowerHtml.includes('plausible.io')) stack.add('Plausible Analytics');
    if (lowerHtml.includes('cdn.jsdelivr.net')) stack.add('jsDelivr CDN');
    if (lowerHtml.includes('tailwindcss') || /class="[^"]*\b(?:flex|grid|px-\d|py-\d|text-slate-|bg-white)\b/.test(html)) {
        stack.add('Tailwind CSS');
    }

    return Array.from(stack).sort();
}

function clamp(n: number): number {
    return Math.max(0, Math.min(100, Math.round(n)));
}

export async function auditWebsite(rawUrl: string, checkSubfiles = true): Promise<FullWebsiteAuditResult> {
    const target = await assertPublicUrl(rawUrl);
    const origin = target.origin;

    const mainRes = await safeFetch(target.toString());
    const finalOrigin = new URL(mainRes.finalUrl).origin;
    const $ = cheerio.load(mainRes.body);

    const [robotsRes, llmsRes, llmsFullRes] = checkSubfiles
        ? await Promise.all([
              tryFetchText(`${finalOrigin}/robots.txt`),
              tryFetchText(`${finalOrigin}/llms.txt`),
              tryFetchText(`${finalOrigin}/llms-full.txt`),
          ])
        : [
              { ok: false, status: 0, body: '', bytes: 0 },
              { ok: false, status: 0, body: '', bytes: 0 },
              { ok: false, status: 0, body: '', bytes: 0 },
          ];

    const robotsParsed = robotsRes.ok
        ? parseRobotsTxt(robotsRes.body)
        : { sitemaps: [] as string[], crawlers: AI_CRAWLERS.map((bot) => ({ bot, status: 'unspecified' as const, matchedRule: null })) };

    let sitemapUrls = robotsParsed.sitemaps;
    let sitemapFound = sitemapUrls.length > 0;
    if (checkSubfiles && !sitemapFound) {
        const defaultSitemap = `${finalOrigin}/sitemap.xml`;
        if (await checkUrlExists(defaultSitemap)) {
            sitemapFound = true;
            sitemapUrls = [defaultSitemap];
        }
    }

    // Technical SEO extraction
    const title = $('title').first().text().trim() || null;
    const metaDescription = $('meta[name="description"]').attr('content')?.trim() || null;
    const canonical = $('link[rel="canonical"]').attr('href')?.trim() || null;
    const robotsMeta = $('meta[name="robots"]').attr('content')?.trim() || null;
    const viewport = $('meta[name="viewport"]').attr('content')?.trim() || null;
    const lang = $('html').attr('lang')?.trim() || null;

    const openGraph: Record<string, string> = {};
    $('meta[property^="og:"]').each((_i, el) => {
        const prop = $(el).attr('property');
        const content = $(el).attr('content');
        if (prop && content) openGraph[prop] = content.trim();
    });

    const twitterCard: Record<string, string> = {};
    $('meta[name^="twitter:"]').each((_i, el) => {
        const name = $(el).attr('name');
        const content = $(el).attr('content');
        if (name && content) twitterCard[name] = content.trim();
    });

    const h1Texts = $('h1')
        .map((_i, el) => $(el).text().trim().replace(/\s+/g, ' '))
        .get()
        .filter(Boolean)
        .slice(0, 10);
    const h2Count = $('h2').length;
    const h3Count = $('h3').length;

    const imgs = $('img');
    let missingAlt = 0;
    imgs.each((_i, el) => {
        const alt = $(el).attr('alt');
        if (alt === undefined || alt.trim() === '') missingAlt += 1;
    });

    let internalLinks = 0;
    let externalLinks = 0;
    $('a[href]').each((_i, el) => {
        const href = $(el).attr('href')?.trim() ?? '';
        if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) {
            return;
        }
        try {
            const resolved = new URL(href, mainRes.finalUrl);
            if (resolved.origin === finalOrigin) internalLinks += 1;
            else externalLinks += 1;
        } catch {
            // ignore malformed href
        }
    });

    const bodyClone = $('body').clone();
    bodyClone.find('script, style, noscript').remove();
    const visibleText = bodyClone.text().replace(/\s+/g, ' ').trim();
    const wordCount = visibleText ? visibleText.split(' ').length : 0;

    // Schema & Tech Stack
    const schema = extractSchemaTypes($);
    const techStack = detectTechStack(mainRes.body, mainRes.headers);

    // Security headers
    const securityHeaders = {
        strictTransportSecurity: mainRes.headers.get('strict-transport-security'),
        contentSecurityPolicy: mainRes.headers.get('content-security-policy'),
        xFrameOptions: mainRes.headers.get('x-frame-options'),
        xContentTypeOptions: mainRes.headers.get('x-content-type-options'),
        referrerPolicy: mainRes.headers.get('referrer-policy'),
    };

    // Deterministic scoring & recommendations
    const recommendations: Recommendation[] = [];
    let seoScore = 0;

    if (title) {
        seoScore += title.length >= 20 && title.length <= 65 ? 20 : 12;
        if (title.length < 20 || title.length > 65) {
            recommendations.push({
                severity: 'low',
                category: 'seo',
                message: `Title length is ${title.length} chars; ideal range is 20-65 characters.`,
            });
        }
    } else {
        recommendations.push({ severity: 'high', category: 'seo', message: 'Missing <title> tag.' });
    }

    if (metaDescription) {
        seoScore += metaDescription.length >= 70 && metaDescription.length <= 165 ? 15 : 9;
    } else {
        recommendations.push({ severity: 'high', category: 'seo', message: 'Missing meta description.' });
    }

    if (canonical) seoScore += 10;
    else recommendations.push({ severity: 'medium', category: 'seo', message: 'Add a <link rel="canonical"> tag.' });

    if (viewport) seoScore += 10;
    else recommendations.push({ severity: 'high', category: 'seo', message: 'Missing mobile viewport meta tag.' });

    if (lang) seoScore += 5;
    else recommendations.push({ severity: 'low', category: 'seo', message: 'Add a lang attribute to <html>.' });

    if (h1Texts.length === 1) seoScore += 15;
    else if (h1Texts.length > 1) {
        seoScore += 8;
        recommendations.push({ severity: 'low', category: 'seo', message: `Found ${h1Texts.length} H1 tags; prefer a single primary H1.` });
    } else {
        recommendations.push({ severity: 'high', category: 'seo', message: 'Missing <h1> heading.' });
    }

    if (Object.keys(openGraph).length >= 2) seoScore += 10;
    else recommendations.push({ severity: 'low', category: 'seo', message: 'Add OpenGraph tags (og:title, og:description, og:image) for better social sharing.' });

    if (imgs.length === 0 || missingAlt / Math.max(imgs.length, 1) < 0.2) seoScore += 5;
    else recommendations.push({ severity: 'medium', category: 'seo', message: `${missingAlt} of ${imgs.length} images are missing alt text.` });

    if (sitemapFound) seoScore += 10;
    else if (checkSubfiles) recommendations.push({ severity: 'medium', category: 'seo', message: 'No sitemap.xml detected in robots.txt or origin root.' });

    // GEO / AI Search score
    let geoAiScore = 0;
    if (llmsRes.ok) {
        geoAiScore += 30;
    } else if (checkSubfiles) {
        recommendations.push({
            severity: 'medium',
            category: 'geo',
            message: 'Publish /llms.txt to help LLMs and AI agents understand your site structure.',
        });
    }
    if (llmsFullRes.ok) geoAiScore += 10;
    if (schema.types.length > 0) geoAiScore += 20;
    else recommendations.push({ severity: 'medium', category: 'geo', message: 'Add JSON-LD Schema.org structured data for AI search citations.' });

    if (robotsRes.ok) geoAiScore += 10;
    const blockedCount = robotsParsed.crawlers.filter((c) => c.status === 'blocked').length;
    const crawlerPts = Math.round(((AI_CRAWLERS.length - blockedCount) / AI_CRAWLERS.length) * 30);
    geoAiScore += crawlerPts;
    if (blockedCount > 0) {
        const blockedBots = robotsParsed.crawlers.filter((c) => c.status === 'blocked').map((c) => c.bot).join(', ');
        recommendations.push({
            severity: 'medium',
            category: 'geo',
            message: `AI crawlers blocked in robots.txt: ${blockedBots}. Verify this is intentional.`,
        });
    }

    // Security score
    let securityScore = mainRes.finalUrl.startsWith('https://') ? 25 : 0;
    if (securityHeaders.strictTransportSecurity) securityScore += 20;
    else recommendations.push({ severity: 'medium', category: 'security', message: 'Add Strict-Transport-Security (HSTS) header.' });
    if (securityHeaders.contentSecurityPolicy) securityScore += 20;
    else recommendations.push({ severity: 'low', category: 'security', message: 'Consider adding a Content-Security-Policy (CSP) header.' });
    if (securityHeaders.xFrameOptions) securityScore += 15;
    if (securityHeaders.xContentTypeOptions) securityScore += 10;
    if (securityHeaders.referrerPolicy) securityScore += 10;

    seoScore = clamp(seoScore);
    geoAiScore = clamp(geoAiScore);
    securityScore = clamp(securityScore);
    const overallScore = clamp(seoScore * 0.45 + geoAiScore * 0.35 + securityScore * 0.2);

    return {
        url: rawUrl,
        finalUrl: mainRes.finalUrl,
        statusCode: mainRes.status,
        responseTimeMs: mainRes.responseTimeMs,
        contentType: mainRes.headers.get('content-type'),
        htmlBytes: mainRes.bytes,
        scores: {
            overallScore,
            seoScore,
            geoAiScore,
            securityScore,
        },
        seo: {
            title,
            titleLength: title?.length ?? 0,
            metaDescription,
            metaDescriptionLength: metaDescription?.length ?? 0,
            canonical,
            robotsMeta,
            viewport,
            lang,
            openGraph,
            twitterCard,
            headings: {
                h1Count: h1Texts.length,
                h1Texts,
                h2Count,
                h3Count,
            },
            images: {
                total: imgs.length,
                missingAlt,
            },
            links: {
                internal: internalLinks,
                external: externalLinks,
            },
            wordCount,
        },
        geo: {
            llmsTxt: {
                found: llmsRes.ok,
                url: `${finalOrigin}/llms.txt`,
                bytes: llmsRes.bytes,
                hasMarkdownLinks: llmsRes.ok && /\[[^\]]+\]\(https?:\/\//.test(llmsRes.body),
                preview: llmsRes.ok ? llmsRes.body.slice(0, 400) : null,
            },
            llmsFullTxt: {
                found: llmsFullRes.ok,
                url: `${finalOrigin}/llms-full.txt`,
                bytes: llmsFullRes.bytes,
            },
            robotsTxtFound: robotsRes.ok,
            sitemapFound,
            sitemapUrls,
            aiCrawlers: robotsParsed.crawlers,
            schemaTypes: schema.types,
            jsonLdCount: schema.count,
        },
        techStack,
        securityHeaders,
        recommendations,
    };
}

export async function checkAiCrawlerReadiness(rawUrl: string): Promise<AiCrawlerReadinessResult> {
    const target = await assertPublicUrl(rawUrl);
    const origin = target.origin;

    const [pageRes, robotsRes, llmsRes, llmsFullRes] = await Promise.all([
        safeFetch(target.toString()).catch(() => null),
        tryFetchText(`${origin}/robots.txt`),
        tryFetchText(`${origin}/llms.txt`),
        tryFetchText(`${origin}/llms-full.txt`),
    ]);

    const robotsParsed = robotsRes.ok
        ? parseRobotsTxt(robotsRes.body)
        : { sitemaps: [] as string[], crawlers: AI_CRAWLERS.map((bot) => ({ bot, status: 'unspecified' as const, matchedRule: null })) };

    let schemaTypes: string[] = [];
    if (pageRes?.body) {
        const $ = cheerio.load(pageRes.body);
        schemaTypes = extractSchemaTypes($).types;
    }

    const recommendations: Recommendation[] = [];
    let geoAiScore = 0;

    if (llmsRes.ok) geoAiScore += 30;
    else recommendations.push({ severity: 'medium', category: 'geo', message: 'Add /llms.txt to improve LLM discoverability.' });
    if (llmsFullRes.ok) geoAiScore += 10;
    if (schemaTypes.length > 0) geoAiScore += 20;
    else recommendations.push({ severity: 'medium', category: 'geo', message: 'Add JSON-LD Schema.org markup.' });
    if (robotsRes.ok) geoAiScore += 10;

    const blockedCount = robotsParsed.crawlers.filter((c) => c.status === 'blocked').length;
    geoAiScore += Math.round(((AI_CRAWLERS.length - blockedCount) / AI_CRAWLERS.length) * 30);
    if (blockedCount > 0) {
        const blockedBots = robotsParsed.crawlers.filter((c) => c.status === 'blocked').map((c) => c.bot).join(', ');
        recommendations.push({ severity: 'medium', category: 'geo', message: `AI crawlers blocked: ${blockedBots}.` });
    }

    return {
        url: rawUrl,
        origin,
        robotsTxtFound: robotsRes.ok,
        robotsTxtUrl: `${origin}/robots.txt`,
        sitemapUrls: robotsParsed.sitemaps,
        llmsTxt: {
            found: llmsRes.ok,
            url: `${origin}/llms.txt`,
            bytes: llmsRes.bytes,
            hasMarkdownLinks: llmsRes.ok && /\[[^\]]+\]\(https?:\/\//.test(llmsRes.body),
            preview: llmsRes.ok ? llmsRes.body.slice(0, 400) : null,
        },
        llmsFullTxt: {
            found: llmsFullRes.ok,
            url: `${origin}/llms-full.txt`,
            bytes: llmsFullRes.bytes,
        },
        aiCrawlers: robotsParsed.crawlers,
        schemaTypes,
        geoAiScore: clamp(geoAiScore),
        recommendations,
    };
}
