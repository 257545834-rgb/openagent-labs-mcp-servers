import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { safeCharge } from './charge.js';
import { getAppDetails, getAppReviews, getTopCharts, searchApps } from './service.js';

export function createMcpServer(): McpServer {
    const server = new McpServer({
        name: 'appstore-reviews-mcp',
        version: '1.0.0',
    });

    server.tool(
        'search_app_store',
        'Search Apple App Store apps by keyword using the official iTunes Search API. Returns app IDs, ratings, review counts, developer, price, version, and Store URLs.',
        {
            term: z.string().min(1).describe('Keyword or app name (e.g., "notion", "habit tracker")'),
            country: z.string().default('us').describe('2-letter ISO country code (e.g., "us", "gb", "jp")'),
            limit: z.number().int().min(1).max(50).default(10).describe('Maximum results to return (1-50)'),
        },
        async (args) => {
            const apps = await searchApps(args);
            if (apps.length > 0) {
                await safeCharge('mcp-tool-call', 1);
            }
            return {
                content: [{ type: 'text' as const, text: JSON.stringify({ count: apps.length, apps }, null, 2) }],
            };
        },
    );

    server.tool(
        'get_app_details',
        'Look up complete metadata for an Apple App Store app by its numeric track ID (e.g., "1232780281" for Notion).',
        {
            appId: z.string().min(5).describe('Numeric Apple App Store ID (e.g., "1232780281")'),
            country: z.string().default('us').describe('2-letter ISO country code'),
        },
        async (args) => {
            const app = await getAppDetails(args);
            if (app) {
                await safeCharge('mcp-tool-call', 1);
            }
            return {
                content: [{ type: 'text' as const, text: JSON.stringify(app ?? { found: false, appId: args.appId }, null, 2) }],
            };
        },
    );

    server.tool(
        'get_app_reviews',
        'Extract up to 200 recent or most helpful customer reviews for any Apple App Store app, including star rating distribution, title, review text, author, app version, and timestamp.',
        {
            appId: z.string().min(5).describe('Numeric Apple App Store ID (e.g., "1232780281")'),
            country: z.string().default('us').describe('2-letter ISO country code'),
            sortBy: z.enum(['mostrecent', 'mosthelpful']).default('mostrecent').describe('Sort order'),
            maxReviews: z.number().int().min(1).max(200).default(50).describe('Maximum reviews to return (1-200)'),
        },
        async (args) => {
            const summary = await getAppReviews(args);
            if (summary.reviewsReturned > 0) {
                await safeCharge('mcp-tool-call', 1);
            }
            return {
                content: [{ type: 'text' as const, text: JSON.stringify(summary, null, 2) }],
            };
        },
    );

    server.tool(
        'get_top_charts',
        'Fetch official Apple App Store top-free or top-paid app charts for any country storefront.',
        {
            country: z.string().default('us').describe('2-letter ISO country code (e.g., "us", "gb", "jp")'),
            chart: z.enum(['top-free', 'top-paid']).default('top-free').describe('Chart type'),
            limit: z.number().int().min(1).max(50).default(20).describe('Number of ranked apps to return (1-50)'),
        },
        async (args) => {
            const entries = await getTopCharts(args);
            if (entries.length > 0) {
                await safeCharge('mcp-tool-call', 1);
            }
            return {
                content: [{ type: 'text' as const, text: JSON.stringify({ count: entries.length, entries }, null, 2) }],
            };
        },
    );

    return server;
}
