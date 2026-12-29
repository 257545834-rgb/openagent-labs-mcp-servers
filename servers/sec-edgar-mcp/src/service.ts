const USER_AGENT = 'SecEdgarMcpActor/1.0 (Apify Public Research Tool; contact@sec-edgar-mcp.local)';
const TICKERS_URL = 'https://www.sec.gov/files/company_tickers.json';
const REQUEST_TIMEOUT_MS = 20_000;
const MIN_REQUEST_INTERVAL_MS = 150;

let lastRequestAt = 0;
let tickerCache: CompanyTickerRecord[] | null = null;
let tickerCacheLoadedAt = 0;
const TICKER_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export interface CompanyTickerRecord {
    ticker: string;
    cik: number;
    cikPadded: string;
    title: string;
}

export interface SecFilingRecord {
    recordType: 'filing';
    ticker: string | null;
    companyName: string;
    cikPadded: string;
    form: string;
    filingDate: string;
    reportDate: string | null;
    accessionNumber: string;
    primaryDocument: string;
    primaryDocDescription: string | null;
    isXBRL: boolean;
    documentUrl: string;
    filingIndexUrl: string;
}

export interface FinancialDataPoint {
    fiscalYear: number | null;
    fiscalPeriod: string | null;
    form: string;
    filed: string;
    periodStart: string | null;
    periodEnd: string;
    value: number;
    unit: string;
    gaapTag: string;
}

export interface CompanyFinancialSummary {
    recordType: 'financial_summary';
    ticker: string | null;
    companyName: string;
    cikPadded: string;
    yearsRequested: number;
    annualMetrics: Record<string, FinancialDataPoint[]>;
    recentQuarterlyMetrics: Record<string, FinancialDataPoint[]>;
    sourceUrl: string;
}

async function throttledFetchJson<T>(url: string): Promise<T> {
    const now = Date.now();
    const waitMs = MIN_REQUEST_INTERVAL_MS - (now - lastRequestAt);
    if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastRequestAt = Date.now();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        const res = await fetch(url, {
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'application/json',
            },
            signal: controller.signal,
        });
        if (!res.ok) {
            const text = await res.text().catch(() => '');
            throw new Error(`SEC EDGAR returned HTTP ${res.status} for ${url}: ${text.slice(0, 200)}`);
        }
        return (await res.json()) as T;
    } finally {
        clearTimeout(timer);
    }
}

function padCik(cik: string | number): string {
    const digits = String(cik).replace(/\D/g, '');
    if (!digits) {
        throw new Error(`Invalid CIK value: "${cik}"`);
    }
    return digits.padStart(10, '0');
}

async function loadTickerDirectory(): Promise<CompanyTickerRecord[]> {
    const now = Date.now();
    if (tickerCache && now - tickerCacheLoadedAt < TICKER_CACHE_TTL_MS) {
        return tickerCache;
    }

    const raw = await throttledFetchJson<Record<string, { cik_str: number; ticker: string; title: string }>>(TICKERS_URL);
    const records: CompanyTickerRecord[] = Object.values(raw).map((entry) => ({
        ticker: String(entry.ticker).toUpperCase(),
        cik: Number(entry.cik_str),
        cikPadded: padCik(entry.cik_str),
        title: String(entry.title),
    }));

    tickerCache = records;
    tickerCacheLoadedAt = now;
    return records;
}

export async function lookupCompany(query: string, limit = 10): Promise<CompanyTickerRecord[]> {
    const q = query.trim();
    if (!q) return [];
    const upper = q.toUpperCase();
    const lower = q.toLowerCase();
    const records = await loadTickerDirectory();

    const isNumericCik = /^\d+$/.test(q);
    if (isNumericCik) {
        const padded = padCik(q);
        return records.filter((r) => r.cikPadded === padded).slice(0, limit);
    }

    const exactTicker: CompanyTickerRecord[] = [];
    const prefixTicker: CompanyTickerRecord[] = [];
    const nameMatches: CompanyTickerRecord[] = [];

    for (const r of records) {
        if (r.ticker === upper) {
            exactTicker.push(r);
        } else if (r.ticker.startsWith(upper)) {
            prefixTicker.push(r);
        } else if (r.title.toLowerCase().includes(lower)) {
            nameMatches.push(r);
        }
    }

    return [...exactTicker, ...prefixTicker, ...nameMatches].slice(0, limit);
}

async function resolveCompany(tickerOrCik: string): Promise<{ cik: number; cikPadded: string; ticker: string | null; title: string | null }> {
    const trimmed = tickerOrCik.trim();
    if (!trimmed) {
        throw new Error('tickerOrCik cannot be empty.');
    }

    if (/^\d{1,10}$/.test(trimmed)) {
        const cikPadded = padCik(trimmed);
        const cik = Number(cikPadded);
        try {
            const matches = await lookupCompany(cikPadded, 1);
            if (matches.length > 0) {
                return { cik, cikPadded, ticker: matches[0].ticker, title: matches[0].title };
            }
        } catch {
            // Fall through with raw CIK
        }
        return { cik, cikPadded, ticker: null, title: null };
    }

    const matches = await lookupCompany(trimmed, 5);
    const exact = matches.find((m) => m.ticker === trimmed.toUpperCase()) ?? matches[0];
    if (!exact) {
        throw new Error(`Could not resolve ticker or company "${tickerOrCik}" in SEC EDGAR directory.`);
    }
    return { cik: exact.cik, cikPadded: exact.cikPadded, ticker: exact.ticker, title: exact.title };
}

interface SecSubmissionsResponse {
    cik?: string;
    name?: string;
    tickers?: string[];
    filings?: {
        recent?: {
            accessionNumber?: string[];
            filingDate?: string[];
            reportDate?: string[];
            form?: string[];
            primaryDocument?: string[];
            primaryDocDescription?: string[];
            isXBRL?: number[];
        };
    };
}

export async function getSecFilings(params: {
    tickerOrCik: string;
    forms?: string[];
    maxResults?: number;
}): Promise<SecFilingRecord[]> {
    const resolved = await resolveCompany(params.tickerOrCik);
    const url = `https://data.sec.gov/submissions/CIK${resolved.cikPadded}.json`;
    const data = await throttledFetchJson<SecSubmissionsResponse>(url);

    const recent = data.filings?.recent;
    if (!recent?.accessionNumber?.length) {
        return [];
    }

    const allowedForms =
        params.forms && params.forms.length > 0
            ? new Set(params.forms.map((f) => f.trim().toUpperCase()).filter(Boolean))
            : new Set(['10-K', '10-Q', '8-K']);

    const maxResults = Math.min(Math.max(params.maxResults ?? 15, 1), 100);
    const companyName = data.name ?? resolved.title ?? resolved.cikPadded;
    const ticker = data.tickers?.[0] ?? resolved.ticker;

    const results: SecFilingRecord[] = [];
    const total = recent.accessionNumber.length;

    for (let i = 0; i < total && results.length < maxResults; i += 1) {
        const form = (recent.form?.[i] ?? '').toUpperCase();
        if (allowedForms.size > 0 && !allowedForms.has(form)) {
            continue;
        }
        const accessionNumber = recent.accessionNumber[i];
        const accNoDash = accessionNumber.replace(/-/g, '');
        const primaryDocument = recent.primaryDocument?.[i] ?? '';
        const intCik = String(Number(resolved.cikPadded));

        results.push({
            recordType: 'filing',
            ticker,
            companyName,
            cikPadded: resolved.cikPadded,
            form,
            filingDate: recent.filingDate?.[i] ?? '',
            reportDate: recent.reportDate?.[i] || null,
            accessionNumber,
            primaryDocument,
            primaryDocDescription: recent.primaryDocDescription?.[i] || null,
            isXBRL: recent.isXBRL?.[i] === 1,
            documentUrl: primaryDocument
                ? `https://www.sec.gov/Archives/edgar/data/${intCik}/${accNoDash}/${primaryDocument}`
                : `https://www.sec.gov/Archives/edgar/data/${intCik}/${accNoDash}/${accessionNumber}-index.htm`,
            filingIndexUrl: `https://www.sec.gov/Archives/edgar/data/${intCik}/${accNoDash}/${accessionNumber}-index.htm`,
        });
    }

    return results;
}

interface XbrlUnitFact {
    start?: string;
    end: string;
    val: number;
    accn?: string;
    fy?: number;
    fp?: string;
    form: string;
    filed: string;
    frame?: string;
}

interface CompanyFactsResponse {
    cik?: number;
    entityName?: string;
    facts?: {
        'us-gaap'?: Record<
            string,
            {
                units?: Record<string, XbrlUnitFact[]>;
            }
        >;
    };
}

const METRIC_SPECS: {
    key: string;
    tags: string[];
    preferredUnits: string[];
    minDaysForAnnual: number;
    maxDaysForQuarterly: number;
    instantaneous?: boolean;
}[] = [
    {
        key: 'revenue',
        tags: [
            'RevenueFromContractWithCustomerExcludingAssessedTax',
            'Revenues',
            'SalesRevenueNet',
            'SalesRevenueGoodsNet',
        ],
        preferredUnits: ['USD'],
        minDaysForAnnual: 300,
        maxDaysForQuarterly: 110,
    },
    {
        key: 'netIncome',
        tags: ['NetIncomeLoss', 'ProfitLoss'],
        preferredUnits: ['USD'],
        minDaysForAnnual: 300,
        maxDaysForQuarterly: 110,
    },
    {
        key: 'epsDiluted',
        tags: ['EarningsPerShareDiluted'],
        preferredUnits: ['USD/shares'],
        minDaysForAnnual: 300,
        maxDaysForQuarterly: 110,
    },
    {
        key: 'operatingCashFlow',
        tags: ['NetCashProvidedByUsedInOperatingActivities'],
        preferredUnits: ['USD'],
        minDaysForAnnual: 300,
        maxDaysForQuarterly: 110,
    },
    {
        key: 'totalAssets',
        tags: ['Assets'],
        preferredUnits: ['USD'],
        minDaysForAnnual: 0,
        maxDaysForQuarterly: 0,
        instantaneous: true,
    },
    {
        key: 'totalLiabilities',
        tags: ['Liabilities'],
        preferredUnits: ['USD'],
        minDaysForAnnual: 0,
        maxDaysForQuarterly: 0,
        instantaneous: true,
    },
    {
        key: 'cashAndEquivalents',
        tags: [
            'CashAndCashEquivalentsAtCarryingValue',
            'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents',
        ],
        preferredUnits: ['USD'],
        minDaysForAnnual: 0,
        maxDaysForQuarterly: 0,
        instantaneous: true,
    },
    {
        key: 'stockholdersEquity',
        tags: [
            'StockholdersEquity',
            'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest',
        ],
        preferredUnits: ['USD'],
        minDaysForAnnual: 0,
        maxDaysForQuarterly: 0,
        instantaneous: true,
    },
];

function diffDays(start: string, end: string): number {
    const s = Date.parse(start);
    const e = Date.parse(end);
    if (Number.isNaN(s) || Number.isNaN(e)) return 0;
    return Math.round((e - s) / 86_400_000);
}

function extractSeries(
    usGaap: Record<string, { units?: Record<string, XbrlUnitFact[]> }>,
    spec: (typeof METRIC_SPECS)[number],
    mode: 'annual' | 'quarterly',
    limit: number,
): FinancialDataPoint[] {
    for (const tag of spec.tags) {
        const concept = usGaap[tag];
        if (!concept?.units) continue;

        let chosenUnit: string | undefined;
        let facts: XbrlUnitFact[] | undefined;

        for (const u of spec.preferredUnits) {
            if (concept.units[u]?.length) {
                chosenUnit = u;
                facts = concept.units[u];
                break;
            }
        }
        if (!facts || !chosenUnit) continue;

        const targetForms = mode === 'annual' ? new Set(['10-K', '10-K/A']) : new Set(['10-Q', '10-Q/A']);
        const byPeriodEnd = new Map<string, FinancialDataPoint>();

        for (const f of facts) {
            if (!targetForms.has(f.form)) continue;
            if (typeof f.val !== 'number' || !f.end) continue;

            if (!spec.instantaneous) {
                if (!f.start) continue;
                const days = diffDays(f.start, f.end);
                if (mode === 'annual' && days < spec.minDaysForAnnual) continue;
                if (mode === 'quarterly' && (days < 70 || days > spec.maxDaysForQuarterly)) continue;
            }

            const existing = byPeriodEnd.get(f.end);
            if (!existing || f.filed > existing.filed) {
                byPeriodEnd.set(f.end, {
                    fiscalYear: f.fy ?? null,
                    fiscalPeriod: f.fp ?? null,
                    form: f.form,
                    filed: f.filed,
                    periodStart: f.start ?? null,
                    periodEnd: f.end,
                    value: f.val,
                    unit: chosenUnit,
                    gaapTag: tag,
                });
            }
        }

        if (byPeriodEnd.size > 0) {
            return Array.from(byPeriodEnd.values())
                .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))
                .slice(0, limit);
        }
    }

    return [];
}

export async function getCompanyFinancials(params: {
    tickerOrCik: string;
    years?: number;
}): Promise<CompanyFinancialSummary> {
    const resolved = await resolveCompany(params.tickerOrCik);
    const years = Math.min(Math.max(params.years ?? 5, 1), 10);
    const sourceUrl = `https://data.sec.gov/api/xbrl/companyfacts/CIK${resolved.cikPadded}.json`;
    const data = await throttledFetchJson<CompanyFactsResponse>(sourceUrl);

    const usGaap = data.facts?.['us-gaap'] ?? {};
    const annualMetrics: Record<string, FinancialDataPoint[]> = {};
    const recentQuarterlyMetrics: Record<string, FinancialDataPoint[]> = {};

    for (const spec of METRIC_SPECS) {
        const annual = extractSeries(usGaap, spec, 'annual', years);
        if (annual.length > 0) {
            annualMetrics[spec.key] = annual;
        }
        const quarterly = extractSeries(usGaap, spec, 'quarterly', 4);
        if (quarterly.length > 0) {
            recentQuarterlyMetrics[spec.key] = quarterly;
        }
    }

    return {
        recordType: 'financial_summary',
        ticker: resolved.ticker,
        companyName: data.entityName ?? resolved.title ?? resolved.cikPadded,
        cikPadded: resolved.cikPadded,
        yearsRequested: years,
        annualMetrics,
        recentQuarterlyMetrics,
        sourceUrl,
    };
}
