const BASE_URL = 'https://clinicaltrials.gov/api/v2/studies';
const REQUEST_TIMEOUT_MS = 15_000;
const USER_AGENT = 'ClinicalTrialsMcpActor/1.0 (+https://apify.com)';

export interface TrialSearchParams {
    condition?: string;
    intervention?: string;
    sponsor?: string;
    queryTerm?: string;
    status?: string[];
    phase?: string[];
    country?: string;
    maxResults?: number;
}

export interface NormalizedTrialSummary {
    nctId: string;
    briefTitle: string;
    officialTitle: string | null;
    overallStatus: string;
    phases: string[];
    studyType: string | null;
    enrollment: number | null;
    enrollmentType: string | null;
    startDate: string | null;
    primaryCompletionDate: string | null;
    completionDate: string | null;
    lastUpdatePostDate: string | null;
    leadSponsor: string | null;
    sponsorClass: string | null;
    conditions: string[];
    interventions: { type: string | null; name: string }[];
    primaryOutcomes: { measure: string; timeFrame: string | null }[];
    eligibility: {
        sex: string | null;
        minAge: string | null;
        maxAge: string | null;
        healthyVolunteers: boolean | null;
    };
    locationsCount: number;
    countries: string[];
    url: string;
}

export interface NormalizedTrialDetail extends NormalizedTrialSummary {
    briefSummary: string | null;
    detailedDescription: string | null;
    eligibilityCriteria: string | null;
    allocation: string | null;
    interventionModel: string | null;
    primaryPurpose: string | null;
    masking: string | null;
    collaborators: { name: string; class: string | null }[];
    armGroups: { label: string; type: string | null; description: string | null; interventionNames: string[] }[];
    secondaryOutcomes: { measure: string; timeFrame: string | null }[];
    centralContacts: { name: string | null; role: string | null; phone: string | null; email: string | null }[];
    locations: { facility: string | null; city: string | null; state: string | null; country: string | null; status: string | null }[];
}

export interface LandscapeSummary {
    query: Omit<TrialSearchParams, 'maxResults'>;
    studiesAnalyzed: number;
    totalCountEstimate: number | null;
    totalTargetEnrollment: number;
    statusCounts: Record<string, number>;
    phaseCounts: Record<string, number>;
    sponsorClassCounts: Record<string, number>;
    topSponsors: { name: string; count: number }[];
    topInterventions: { name: string; count: number }[];
    topCountries: { name: string; count: number }[];
    sampleNctIds: string[];
}

async function fetchJson(url: string): Promise<Record<string, unknown>> {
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
            const body = await res.text().catch(() => '');
            throw new Error(`ClinicalTrials.gov API returned HTTP ${res.status}: ${body.slice(0, 200)}`);
        }
        return (await res.json()) as Record<string, unknown>;
    } finally {
        clearTimeout(timer);
    }
}

function asObj(val: unknown): Record<string, unknown> {
    return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : {};
}

function asArr<T = Record<string, unknown>>(val: unknown): T[] {
    return Array.isArray(val) ? (val as T[]) : [];
}

function asStr(val: unknown): string | null {
    return typeof val === 'string' && val.trim().length > 0 ? val : null;
}

function normalizeStudySummary(raw: Record<string, unknown>): NormalizedTrialSummary {
    const proto = asObj(raw.protocolSection);
    const idMod = asObj(proto.identificationModule);
    const statusMod = asObj(proto.statusModule);
    const sponsorMod = asObj(proto.sponsorCollaboratorsModule);
    const designMod = asObj(proto.designModule);
    const condMod = asObj(proto.conditionsModule);
    const armsMod = asObj(proto.armsInterventionsModule);
    const outcomesMod = asObj(proto.outcomesModule);
    const eligMod = asObj(proto.eligibilityModule);
    const contactsLocMod = asObj(proto.contactsLocationsModule);

    const nctId = asStr(idMod.nctId) ?? '';
    const enrollmentInfo = asObj(designMod.enrollmentInfo);
    const leadSponsorObj = asObj(sponsorMod.leadSponsor);
    const locations = asArr(contactsLocMod.locations);

    const countrySet = new Set<string>();
    for (const loc of locations) {
        const c = asStr(asObj(loc).country);
        if (c) countrySet.add(c);
    }

    return {
        nctId,
        briefTitle: asStr(idMod.briefTitle) ?? asStr(idMod.officialTitle) ?? nctId,
        officialTitle: asStr(idMod.officialTitle),
        overallStatus: asStr(statusMod.overallStatus) ?? 'UNKNOWN',
        phases: asArr<string>(designMod.phases),
        studyType: asStr(designMod.studyType),
        enrollment: typeof enrollmentInfo.count === 'number' ? enrollmentInfo.count : null,
        enrollmentType: asStr(enrollmentInfo.type),
        startDate: asStr(asObj(statusMod.startDateStruct).date),
        primaryCompletionDate: asStr(asObj(statusMod.primaryCompletionDateStruct).date),
        completionDate: asStr(asObj(statusMod.completionDateStruct).date),
        lastUpdatePostDate: asStr(asObj(statusMod.lastUpdatePostDateStruct).date),
        leadSponsor: asStr(leadSponsorObj.name),
        sponsorClass: asStr(leadSponsorObj.class),
        conditions: asArr<string>(condMod.conditions),
        interventions: asArr(armsMod.interventions).map((i) => {
            const obj = asObj(i);
            return {
                type: asStr(obj.type),
                name: asStr(obj.name) ?? 'Unknown',
            };
        }),
        primaryOutcomes: asArr(outcomesMod.primaryOutcomes).map((o) => {
            const obj = asObj(o);
            return {
                measure: asStr(obj.measure) ?? '',
                timeFrame: asStr(obj.timeFrame),
            };
        }),
        eligibility: {
            sex: asStr(eligMod.sex),
            minAge: asStr(eligMod.minimumAge),
            maxAge: asStr(eligMod.maximumAge),
            healthyVolunteers: typeof eligMod.healthyVolunteers === 'boolean' ? eligMod.healthyVolunteers : null,
        },
        locationsCount: locations.length,
        countries: Array.from(countrySet).sort(),
        url: `https://clinicaltrials.gov/study/${nctId}`,
    };
}

function normalizeStudyDetail(raw: Record<string, unknown>): NormalizedTrialDetail {
    const base = normalizeStudySummary(raw);
    const proto = asObj(raw.protocolSection);
    const descMod = asObj(proto.descriptionModule);
    const sponsorMod = asObj(proto.sponsorCollaboratorsModule);
    const designMod = asObj(proto.designModule);
    const designInfo = asObj(designMod.designInfo);
    const armsMod = asObj(proto.armsInterventionsModule);
    const outcomesMod = asObj(proto.outcomesModule);
    const eligMod = asObj(proto.eligibilityModule);
    const contactsLocMod = asObj(proto.contactsLocationsModule);

    return {
        ...base,
        briefSummary: asStr(descMod.briefSummary),
        detailedDescription: asStr(descMod.detailedDescription),
        eligibilityCriteria: asStr(eligMod.eligibilityCriteria),
        allocation: asStr(designInfo.allocation),
        interventionModel: asStr(designInfo.interventionModel),
        primaryPurpose: asStr(designInfo.primaryPurpose),
        masking: asStr(asObj(designInfo.maskingInfo).masking),
        collaborators: asArr(sponsorMod.collaborators).map((c) => ({
            name: asStr(asObj(c).name) ?? 'Unknown',
            class: asStr(asObj(c).class),
        })),
        armGroups: asArr(armsMod.armGroups).map((g) => {
            const obj = asObj(g);
            return {
                label: asStr(obj.label) ?? '',
                type: asStr(obj.type),
                description: asStr(obj.description),
                interventionNames: asArr<string>(obj.interventionNames),
            };
        }),
        secondaryOutcomes: asArr(outcomesMod.secondaryOutcomes).map((o) => {
            const obj = asObj(o);
            return {
                measure: asStr(obj.measure) ?? '',
                timeFrame: asStr(obj.timeFrame),
            };
        }),
        centralContacts: asArr(contactsLocMod.centralContacts).map((c) => {
            const obj = asObj(c);
            return {
                name: asStr(obj.name),
                role: asStr(obj.role),
                phone: asStr(obj.phone),
                email: asStr(obj.email),
            };
        }),
        locations: asArr(contactsLocMod.locations).slice(0, 50).map((loc) => {
            const obj = asObj(loc);
            return {
                facility: asStr(obj.facility),
                city: asStr(obj.city),
                state: asStr(obj.state),
                country: asStr(obj.country),
                status: asStr(obj.status),
            };
        }),
    };
}

function buildSearchUrl(params: TrialSearchParams, pageSize: number, pageToken?: string, countTotal = false): string {
    const qs = new URLSearchParams();
    if (params.condition?.trim()) qs.set('query.cond', params.condition.trim());
    if (params.intervention?.trim()) qs.set('query.intr', params.intervention.trim());
    if (params.sponsor?.trim()) qs.set('query.spons', params.sponsor.trim());
    if (params.queryTerm?.trim()) qs.set('query.term', params.queryTerm.trim());
    if (params.country?.trim()) qs.set('query.locn', params.country.trim());
    if (params.status?.length) {
        qs.set('filter.overallStatus', params.status.map((s) => s.trim().toUpperCase()).filter(Boolean).join(','));
    }
    if (params.phase?.length) {
        const phaseExpr = params.phase
            .map((p) => p.trim().toUpperCase())
            .filter(Boolean)
            .map((p) => `AREA[Phase]${p}`)
            .join(' OR ');
        if (phaseExpr) {
            qs.set('filter.advanced', phaseExpr);
        }
    }
    qs.set('pageSize', String(Math.min(Math.max(pageSize, 1), 100)));
    if (countTotal) qs.set('countTotal', 'true');
    if (pageToken) qs.set('pageToken', pageToken);
    return `${BASE_URL}?${qs.toString()}`;
}

export async function searchClinicalTrials(
    params: TrialSearchParams,
): Promise<{ studies: NormalizedTrialSummary[]; totalCount: number | null }> {
    const maxResults = Math.min(Math.max(params.maxResults ?? 20, 1), 200);
    const collected: NormalizedTrialSummary[] = [];
    let pageToken: string | undefined;
    let totalCount: number | null = null;
    let firstPage = true;

    while (collected.length < maxResults) {
        const remaining = maxResults - collected.length;
        const pageSize = Math.min(remaining, 100);
        const url = buildSearchUrl(params, pageSize, pageToken, firstPage);
        firstPage = false;

        const data = await fetchJson(url);
        if (typeof data.totalCount === 'number') {
            totalCount = data.totalCount;
        }

        const studies = asArr(data.studies);
        if (studies.length === 0) break;

        for (const s of studies) {
            collected.push(normalizeStudySummary(s));
            if (collected.length >= maxResults) break;
        }

        pageToken = asStr(data.nextPageToken) ?? undefined;
        if (!pageToken) break;
    }

    return { studies: collected, totalCount };
}

export async function getTrialDetails(nctId: string): Promise<NormalizedTrialDetail> {
    const cleaned = nctId.trim().toUpperCase();
    if (!/^NCT\d{8}$/.test(cleaned)) {
        throw new Error(`Invalid NCT ID "${nctId}". Expected format like NCT04280705.`);
    }
    const raw = await fetchJson(`${BASE_URL}/${cleaned}`);
    return normalizeStudyDetail(raw);
}

function increment(map: Map<string, number>, key: string | null | undefined): void {
    if (!key) return;
    map.set(key, (map.get(key) ?? 0) + 1);
}

function topEntries(map: Map<string, number>, limit = 10): { name: string; count: number }[] {
    return Array.from(map.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([name, count]) => ({ name, count }));
}

export async function summarizeTrialLandscape(params: TrialSearchParams): Promise<LandscapeSummary> {
    const sampleSize = Math.min(Math.max(params.maxResults ?? 100, 10), 100);
    const { studies, totalCount } = await searchClinicalTrials({ ...params, maxResults: sampleSize });

    const statusMap = new Map<string, number>();
    const phaseMap = new Map<string, number>();
    const sponsorClassMap = new Map<string, number>();
    const sponsorMap = new Map<string, number>();
    const interventionMap = new Map<string, number>();
    const countryMap = new Map<string, number>();

    let totalTargetEnrollment = 0;

    for (const s of studies) {
        increment(statusMap, s.overallStatus);
        if (s.phases.length === 0) {
            increment(phaseMap, 'NOT_APPLICABLE');
        } else {
            for (const p of s.phases) increment(phaseMap, p);
        }
        increment(sponsorClassMap, s.sponsorClass ?? 'UNKNOWN');
        increment(sponsorMap, s.leadSponsor);
        for (const iv of s.interventions) increment(interventionMap, iv.name);
        for (const c of s.countries) increment(countryMap, c);
        if (typeof s.enrollment === 'number') totalTargetEnrollment += s.enrollment;
    }

    return {
        query: {
            condition: params.condition,
            intervention: params.intervention,
            sponsor: params.sponsor,
            queryTerm: params.queryTerm,
            status: params.status,
            phase: params.phase,
            country: params.country,
        },
        studiesAnalyzed: studies.length,
        totalCountEstimate: totalCount,
        totalTargetEnrollment,
        statusCounts: Object.fromEntries(statusMap),
        phaseCounts: Object.fromEntries(phaseMap),
        sponsorClassCounts: Object.fromEntries(sponsorClassMap),
        topSponsors: topEntries(sponsorMap, 10),
        topInterventions: topEntries(interventionMap, 10),
        topCountries: topEntries(countryMap, 10),
        sampleNctIds: studies.slice(0, 10).map((s) => s.nctId),
    };
}
