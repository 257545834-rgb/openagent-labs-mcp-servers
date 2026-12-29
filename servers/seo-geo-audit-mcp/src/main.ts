import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Actor, log } from 'apify';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { safeCharge } from './charge.js';
import { createMcpServer } from './mcp.js';
import { auditWebsite } from './service.js';

const inputSchema = z.object({
    urls: z.array(z.string().min(1)).min(1).default(['https://apify.com']),
    checkSubfiles: z.boolean().default(true),
});

async function runStandbyServer(): Promise<void> {
    const port = Number(process.env.ACTOR_WEB_SERVER_PORT || process.env.APIFY_CONTAINER_PORT || 3000);
    const app = express();
    app.use(express.json({ limit: '1mb' }));

    app.get('/', (req: Request, res: Response) => {
        if (req.headers['x-apify-container-server-readiness-probe']) {
            res.status(200).send('OK');
            return;
        }
        res.status(200).json({
            name: 'seo-geo-audit-mcp',
            status: 'ok',
            mcpEndpoint: '/mcp',
            tools: ['audit_website_seo_geo', 'check_ai_crawler_readiness'],
        });
    });

    app.get('/health', (_req: Request, res: Response) => {
        res.status(200).json({ status: 'ok' });
    });

    app.post('/mcp', async (req: Request, res: Response) => {
        const server = createMcpServer();
        const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: undefined,
        });

        res.on('close', () => {
            transport.close().catch(() => {});
            server.close().catch(() => {});
        });

        try {
            await server.connect(transport);
            await transport.handleRequest(req, res, req.body);
        } catch (error) {
            log.error('Error handling MCP request', { error: (error as Error).message });
            if (!res.headersSent) {
                res.status(500).json({
                    jsonrpc: '2.0',
                    error: { code: -32603, message: 'Internal server error' },
                    id: req.body?.id ?? null,
                });
            }
        }
    });

    const methodNotAllowed = (_req: Request, res: Response) => {
        res.status(405).json({
            jsonrpc: '2.0',
            error: { code: -32000, message: 'Method not allowed on stateless MCP endpoint. Use POST /mcp.' },
            id: null,
        });
    };
    app.get('/mcp', methodNotAllowed);
    app.delete('/mcp', methodNotAllowed);

    app.listen(port, '0.0.0.0', () => {
        log.info(`SEO/GEO Audit MCP Standby server listening on port ${port}`);
    });
}

async function runStandardActor(): Promise<void> {
    const rawInput = (await Actor.getInput()) ?? {};
    const input = inputSchema.parse(rawInput);

    let audited = 0;
    for (const url of input.urls) {
        try {
            const report = await auditWebsite(url, input.checkSubfiles);
            await Actor.pushData(report);
            audited += 1;
            const { limitReached } = await safeCharge('page-audit', 1);
            if (limitReached) break;
        } catch (error) {
            log.warning(`Failed to audit "${url}": ${(error as Error).message}`);
            await Actor.pushData({
                url,
                error: (error as Error).message,
            });
            // Never charge for failed audits.
        }
    }

    log.info(`Completed SEO/GEO audit for ${audited}/${input.urls.length} URL(s).`);
    await Actor.exit();
}

async function main(): Promise<void> {
    await Actor.init();
    const isStandby = process.env.APIFY_META_ORIGIN === 'STANDBY' || process.env.MCP_MODE === 'true';

    if (isStandby) {
        await runStandbyServer();
    } else {
        await runStandardActor();
    }
}

main().catch(async (error) => {
    log.exception(error as Error, 'Fatal error in seo-geo-audit-mcp');
    process.exitCode = 1;
});
