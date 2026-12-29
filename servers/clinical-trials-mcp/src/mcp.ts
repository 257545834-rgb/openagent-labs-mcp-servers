import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { safeCharge } from './charge.js';
import { getTrialDetails, searchClinicalTrials, summarizeTrialLandscape } from './service.js';

export function createMcpServer(): McpServer {
    const server = new McpServer({
        name: 'clinical-trials-mcp',
        version: '1.0.0',
    });

    server.tool(
        'search_clinical_trials',
        'Search ClinicalTrials.gov v2 database by medical condition, drug/intervention, sponsor, recruitment status, phase, or country. Returns normalized trial metadata with NCT IDs, enrollment, outcomes, sponsors, and direct links.',
        {
            condition: z.string().optional().describe('Medical condition or disease (e.g., "obesity", "glioblastoma")'),
            intervention: z.string().optional().describe('Drug, therapy, or intervention (e.g., "semaglutide")'),
            sponsor: z.string().optional().describe('Lead sponsor or organization (e.g., "Pfizer")'),
            queryTerm: z.string().optional().describe('Free-text query across trial metadata'),
            status: z.array(z.string()).optional().describe('Recruitment status filter, e.g., ["RECRUITING", "COMPLETED"]'),
            phase: z.array(z.string()).optional().describe('Phase filter, e.g., ["PHASE2", "PHASE3"]'),
            country: z.string().optional().describe('Country filter (e.g., "United States", "China")'),
            maxResults: z.number().int().min(1).max(100).default(10).describe('Maximum trials to return (1-100)'),
        },
        async (args) => {
            const { studies, totalCount } = await searchClinicalTrials(args);
            if (studies.length > 0) {
                await safeCharge('mcp-tool-call', 1);
            }
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: JSON.stringify({ totalCount, returnedCount: studies.length, studies }, null, 2),
                    },
                ],
            };
        },
    );

    server.tool(
        'get_trial_details',
        'Fetch full structured details for a specific ClinicalTrials.gov study by NCT ID, including complete eligibility criteria, arm groups, primary/secondary outcomes, contacts, and site locations.',
        {
            nctId: z.string().regex(/^NCT\d{8}$/i, 'Must match NCT followed by 8 digits').describe('NCT identifier, e.g., "NCT04280705"'),
        },
        async ({ nctId }) => {
            const detail = await getTrialDetails(nctId);
            await safeCharge('mcp-tool-call', 1);
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: JSON.stringify(detail, null, 2),
                    },
                ],
            };
        },
    );

    server.tool(
        'summarize_trial_landscape',
        'Analyze up to 100 ClinicalTrials.gov studies matching a condition, drug, or sponsor and return aggregated analytics: status breakdown, phase distribution, sponsor class mix, top sponsors, top interventions, top countries, and total target enrollment.',
        {
            condition: z.string().optional().describe('Medical condition or disease'),
            intervention: z.string().optional().describe('Drug, therapy, or intervention'),
            sponsor: z.string().optional().describe('Lead sponsor or organization'),
            queryTerm: z.string().optional().describe('Free-text query term'),
            status: z.array(z.string()).optional().describe('Recruitment status filter'),
            phase: z.array(z.string()).optional().describe('Phase filter'),
            country: z.string().optional().describe('Country filter'),
            maxResults: z.number().int().min(10).max(100).default(100).describe('Sample size to analyze (10-100)'),
        },
        async (args) => {
            const summary = await summarizeTrialLandscape(args);
            if (summary.studiesAnalyzed > 0) {
                await safeCharge('mcp-tool-call', 1);
            }
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: JSON.stringify(summary, null, 2),
                    },
                ],
            };
        },
    );

    return server;
}
