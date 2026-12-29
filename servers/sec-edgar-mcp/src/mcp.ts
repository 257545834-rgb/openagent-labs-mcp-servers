import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { safeCharge } from './charge.js';
import { getCompanyFinancials, getSecFilings, lookupCompany } from './service.js';

export function createMcpServer(): McpServer {
    const server = new McpServer({
        name: 'sec-edgar-mcp',
        version: '1.0.0',
    });

    server.tool(
        'lookup_company_cik',
        'Resolve a stock ticker (e.g., AAPL, NVDA), company name substring (e.g., "Microsoft"), or CIK number to its official SEC EDGAR CIK identifier and exact registered name.',
        {
            query: z.string().min(1).describe('Ticker symbol, company name, or CIK number'),
            limit: z.number().int().min(1).max(25).default(10).describe('Maximum matching companies to return'),
        },
        async ({ query, limit }) => {
            const matches = await lookupCompany(query, limit);
            if (matches.length > 0) {
                await safeCharge('mcp-tool-call', 1);
            }
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: JSON.stringify({ query, count: matches.length, matches }, null, 2),
                    },
                ],
            };
        },
    );

    server.tool(
        'get_sec_filings',
        'Retrieve recent official SEC EDGAR filings (10-K, 10-Q, 8-K, Form 4, S-1, DEF 14A, 13F-HR, etc.) for a US public company with direct clickable SEC document URLs.',
        {
            tickerOrCik: z.string().min(1).describe('Stock ticker (e.g., "AAPL") or CIK number'),
            forms: z.array(z.string()).optional().describe('Form types to include, e.g., ["10-K", "10-Q", "8-K"]'),
            maxResults: z.number().int().min(1).max(50).default(15).describe('Maximum filings to return (1-50)'),
        },
        async (args) => {
            const filings = await getSecFilings(args);
            if (filings.length > 0) {
                await safeCharge('mcp-tool-call', 1);
            }
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: JSON.stringify({ count: filings.length, filings }, null, 2),
                    },
                ],
            };
        },
    );

    server.tool(
        'get_company_financials',
        'Extract clean multi-year annual (10-K) and recent quarterly (10-Q) US-GAAP financial metrics (revenue, net income, diluted EPS, operating cash flow, total assets, total liabilities, cash, equity) directly from SEC EDGAR XBRL companyfacts.',
        {
            tickerOrCik: z.string().min(1).describe('Stock ticker (e.g., "AAPL") or CIK number'),
            years: z.number().int().min(1).max(10).default(5).describe('Number of annual fiscal years to include (1-10)'),
        },
        async (args) => {
            const summary = await getCompanyFinancials(args);
            const hasMetrics = Object.keys(summary.annualMetrics).length > 0 || Object.keys(summary.recentQuarterlyMetrics).length > 0;
            if (hasMetrics) {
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
