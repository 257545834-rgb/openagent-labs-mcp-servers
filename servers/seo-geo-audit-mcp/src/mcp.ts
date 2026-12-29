import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { safeCharge } from './charge.js';
import { auditWebsite, checkAiCrawlerReadiness } from './service.js';

export function createMcpServer(): McpServer {
    const server = new McpServer({
        name: 'seo-geo-audit-mcp',
        version: '1.0.0',
    });

    server.tool(
        'audit_website_seo_geo',
        'Run a comprehensive Technical SEO, GEO/AEO (AI Search readiness: llms.txt, llms-full.txt, GPTBot/ClaudeBot/PerplexityBot robots.txt rules, JSON-LD), Tech Stack fingerprint, and Security Headers audit on any public website URL. Returns deterministic 0-100 scores and prioritized recommendations.',
        {
            url: z.string().min(1).describe('Public HTTP/HTTPS URL to audit, e.g., "https://apify.com"'),
            checkSubfiles: z.boolean().default(true).describe('Also check /robots.txt, /llms.txt, /llms-full.txt, and sitemap.xml'),
        },
        async ({ url, checkSubfiles }) => {
            const report = await auditWebsite(url, checkSubfiles);
            await safeCharge('mcp-tool-call', 1);
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: JSON.stringify(report, null, 2),
                    },
                ],
            };
        },
    );

    server.tool(
        'check_ai_crawler_readiness',
        'Fast check of AI search & crawler readiness for a public website: inspects /robots.txt rules for GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, PerplexityBot, Google-Extended, CCBot, and Bytespider, plus /llms.txt, /llms-full.txt, and JSON-LD Schema.org types.',
        {
            url: z.string().min(1).describe('Public HTTP/HTTPS URL to check, e.g., "https://apify.com"'),
        },
        async ({ url }) => {
            const result = await checkAiCrawlerReadiness(url);
            await safeCharge('mcp-tool-call', 1);
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: JSON.stringify(result, null, 2),
                    },
                ],
            };
        },
    );

    return server;
}
