const REQUEST_TIMEOUT_MS = 15_000;
const USER_AGENT = 'AppStoreReviewsMcpActor/1.0 (+https://apify.com)';

export interface AppRecord {
    recordType: 'app';
    appId: string;
    bundleId: string | null;
    name: string;
    sellerName: string | null;
    primaryGenre: string | null;
    genres: string[];
    price: number | null;
    currency: string | null;
    formattedPrice: string | null;
    averageRating: number | null;
    ratingCount: number | null;
    currentVersionRating: number | null;
    currentVersionRatingCount: number | null;
    version: string | null;
    releaseDate: string | null;
    currentVersionReleaseDate: string | null;
    minimumOsVersion: string | null;
    fileSizeBytes: string | null;
    contentAdvisoryRating: string | null;
    description: string | null;
    releaseNotes: string | null;
    iconUrl: string | null;
    storeUrl: string | null;
    country: string;
}

export interface AppReviewRecord {
    recordType: 'review';
    appId: string;
    reviewId: string;
    country: string;
    sortBy: 'mostrecent' | 'mosthelpful';
    rating: number;
    title: string;
    content: string;
    author: string;
    version: string | null;
    updatedAt: string | null;
    voteSum: number;
    voteCount: number;
    reviewUrl: string | null;
}

export interface AppChartRecord {
    recordType: 'chart_entry';
    rank: number;
    appId: string;
    country: string;
    chart: 'top-free' | 'top-paid';
    name: string;
    artistName: string | null;
    genres: string[];
    releaseDate: string | null;
    iconUrl: string | null;
    storeUrl: string | null;
}

export interface ReviewSummary {
    appId: string;
    country: string;
    sortBy: 'mostrecent' | 'mosthelpful';
    reviewsReturned: number;
    averageRatingInSample: number | null;
    ratingDistribution: Record<string, number>;
    reviews: AppReviewRecord[];
}

function normalizeCountry(country?: string): string {
    const cleaned = (country ?? 'us').trim().toLowerCase();
    if (!/^[a-z]{2}$/.test(cleaned)) {
        throw new Error(`Invalid country code "${country}". Expected a 2-letter ISO code like "us", "gb", "jp".`);
    }
    return cleaned;
}

function normalizeAppId(appId: string): string {
    const cleaned = appId.replace(/^id/i, '').trim();
    if (!/^\d{5,15}$/.test(cleaned)) {
        throw new Error(`Invalid App Store ID "${appId}". Expected numeric track ID like "1232780281".`);
    }
    return cleaned;
}

async function fetchJson<T>(url: string): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        const res = await fetch(url, {
            headers: {
                Accept: 'application/json',
                'User-Agent': USER_AGENT,
            },
            signal: controller.signal,
        });
        if (!res.ok) {
            const text = await res.text().catch(() => '');
            throw new Error(`Apple API returned HTTP ${res.status} for ${url}: ${text.slice(0, 200)}`);
        }
        return (await res.json()) as T;
    } finally {
        clearTimeout(timer);
    }
}

interface ItunesAppRaw {
    trackId?: number;
    bundleId?: string;
    trackName?: string;
    sellerName?: string;
    primaryGenreName?: string;
    genres?: string[];
    price?: number;
    currency?: string;
    formattedPrice?: string;
    averageUserRating?: number;
    userRatingCount?: number;
    averageUserRatingForCurrentVersion?: number;
    userRatingCountForCurrentVersion?: number;
    version?: string;
    releaseDate?: string;
    currentVersionReleaseDate?: string;
    minimumOsVersion?: string;
    fileSizeBytes?: string;
    contentAdvisoryRating?: string;
    description?: string;
    releaseNotes?: string;
    artworkUrl512?: string;
    artworkUrl100?: string;
    trackViewUrl?: string;
}

function normalizeApp(raw: ItunesAppRaw, country: string): AppRecord {
    return {
        recordType: 'app',
        appId: String(raw.trackId ?? ''),
        bundleId: raw.bundleId ?? null,
        name: raw.trackName ?? '',
        sellerName: raw.sellerName ?? null,
        primaryGenre: raw.primaryGenreName ?? null,
        genres: Array.isArray(raw.genres) ? raw.genres : [],
        price: typeof raw.price === 'number' ? raw.price : null,
        currency: raw.currency ?? null,
        formattedPrice: raw.formattedPrice ?? null,
        averageRating: typeof raw.averageUserRating === 'number' ? Number(raw.averageUserRating.toFixed(4)) : null,
        ratingCount: typeof raw.userRatingCount === 'number' ? raw.userRatingCount : null,
        currentVersionRating:
            typeof raw.averageUserRatingForCurrentVersion === 'number'
                ? Number(raw.averageUserRatingForCurrentVersion.toFixed(4))
                : null,
        currentVersionRatingCount:
            typeof raw.userRatingCountForCurrentVersion === 'number' ? raw.userRatingCountForCurrentVersion : null,
        version: raw.version ?? null,
        releaseDate: raw.releaseDate ?? null,
        currentVersionReleaseDate: raw.currentVersionReleaseDate ?? null,
        minimumOsVersion: raw.minimumOsVersion ?? null,
        fileSizeBytes: raw.fileSizeBytes ?? null,
        contentAdvisoryRating: raw.contentAdvisoryRating ?? null,
        description: raw.description ?? null,
        releaseNotes: raw.releaseNotes ?? null,
        iconUrl: raw.artworkUrl512 ?? raw.artworkUrl100 ?? null,
        storeUrl: raw.trackViewUrl ?? null,
        country,
    };
}

export async function searchApps(params: { term: string; country?: string; limit?: number }): Promise<AppRecord[]> {
    const term = params.term.trim();
    if (!term) {
        throw new Error('Search term cannot be empty.');
    }
    const country = normalizeCountry(params.country);
    const limit = Math.min(Math.max(params.limit ?? 20, 1), 100);
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=${country}&entity=software&limit=${limit}`;
    const data = await fetchJson<{ results?: ItunesAppRaw[] }>(url);
    return (data.results ?? []).map((item) => normalizeApp(item, country));
}

export async function getAppDetails(params: { appId: string; country?: string }): Promise<AppRecord | null> {
    const appId = normalizeAppId(params.appId);
    const country = normalizeCountry(params.country);
    const url = `https://itunes.apple.com/lookup?id=${appId}&country=${country}`;
    const data = await fetchJson<{ results?: ItunesAppRaw[] }>(url);
    const first = data.results?.[0];
    if (!first) return null;
    return normalizeApp(first, country);
}

interface RssFeedEntry {
    id?: { label?: string };
    title?: { label?: string };
    content?: { label?: string };
    author?: { name?: { label?: string } };
    updated?: { label?: string };
    'im:rating'?: { label?: string };
    'im:version'?: { label?: string };
    'im:voteSum'?: { label?: string };
    'im:voteCount'?: { label?: string };
    link?: { attributes?: { href?: string } } | { attributes?: { href?: string } }[];
}

export async function getAppReviews(params: {
    appId: string;
    country?: string;
    sortBy?: 'mostrecent' | 'mosthelpful';
    maxReviews?: number;
}): Promise<ReviewSummary> {
    const appId = normalizeAppId(params.appId);
    const country = normalizeCountry(params.country);
    const sortBy = params.sortBy === 'mosthelpful' ? 'mosthelpful' : 'mostrecent';
    const maxReviews = Math.min(Math.max(params.maxReviews ?? 50, 1), 500);
    const maxPages = Math.min(10, Math.ceil(maxReviews / 50));

    const reviews: AppReviewRecord[] = [];
    const seenIds = new Set<string>();
    const distribution: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
    let ratingSum = 0;

    for (let page = 1; page <= maxPages && reviews.length < maxReviews; page += 1) {
        const url = `https://itunes.apple.com/${country}/rss/customerreviews/page=${page}/id=${appId}/sortby=${sortBy}/json`;
        const data = await fetchJson<{ feed?: { entry?: RssFeedEntry[] | RssFeedEntry } }>(url);
        const rawEntries = data.feed?.entry;
        if (!rawEntries) break;

        const entries = Array.isArray(rawEntries) ? rawEntries : [rawEntries];
        let addedOnPage = 0;

        for (const e of entries) {
            const ratingStr = e['im:rating']?.label;
            const content = e.content?.label;
            // Skip metadata entry if Apple includes one without rating
            if (!ratingStr || content === undefined) continue;

            const reviewId = e.id?.label ?? `${page}-${reviews.length}`;
            if (seenIds.has(reviewId)) continue;
            seenIds.add(reviewId);

            const rating = Number(ratingStr);
            if (Number.isNaN(rating) || rating < 1 || rating > 5) continue;

            const linkObj = Array.isArray(e.link) ? e.link[0] : e.link;
            const reviewUrl = linkObj?.attributes?.href ?? null;

            reviews.push({
                recordType: 'review',
                appId,
                reviewId,
                country,
                sortBy,
                rating,
                title: e.title?.label ?? '',
                content,
                author: e.author?.name?.label ?? 'Anonymous',
                version: e['im:version']?.label ?? null,
                updatedAt: e.updated?.label ?? null,
                voteSum: Number(e['im:voteSum']?.label ?? 0) || 0,
                voteCount: Number(e['im:voteCount']?.label ?? 0) || 0,
                reviewUrl,
            });
            distribution[String(rating)] = (distribution[String(rating)] ?? 0) + 1;
            ratingSum += rating;
            addedOnPage += 1;

            if (reviews.length >= maxReviews) break;
        }

        if (addedOnPage === 0) break;
    }

    return {
        appId,
        country,
        sortBy,
        reviewsReturned: reviews.length,
        averageRatingInSample: reviews.length > 0 ? Number((ratingSum / reviews.length).toFixed(2)) : null,
        ratingDistribution: distribution,
        reviews,
    };
}

interface AppleChartEntry {
    id?: string;
    name?: string;
    artistName?: string;
    genres?: { name?: string }[];
    releaseDate?: string;
    artworkUrl100?: string;
    url?: string;
}

export async function getTopCharts(params: {
    country?: string;
    chart?: 'top-free' | 'top-paid';
    limit?: number;
}): Promise<AppChartRecord[]> {
    const country = normalizeCountry(params.country);
    const chart = params.chart === 'top-paid' ? 'top-paid' : 'top-free';
    const limit = Math.min(Math.max(params.limit ?? 20, 1), 100);
    const url = `https://rss.marketingtools.apple.com/api/v2/${country}/apps/${chart}/${limit}/apps.json`;
    const data = await fetchJson<{ feed?: { results?: AppleChartEntry[] } }>(url);
    const results = data.feed?.results ?? [];

    return results.map((entry, idx) => ({
        recordType: 'chart_entry',
        rank: idx + 1,
        appId: entry.id ?? '',
        country,
        chart,
        name: entry.name ?? '',
        artistName: entry.artistName ?? null,
        genres: (entry.genres ?? []).map((g) => g.name ?? '').filter(Boolean),
        releaseDate: entry.releaseDate ?? null,
        iconUrl: entry.artworkUrl100 ?? null,
        storeUrl: entry.url ?? null,
    }));
}
