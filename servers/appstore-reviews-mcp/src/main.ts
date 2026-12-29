import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Actor, log } from 'apify';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { safeCharge } from './charge.js';
import { createMcpServer } from './mcp.js';
import { getAppDetails, getAppReviews, getTopCharts, searchApps } from './service.js';

const inputSchema = z.object({
    mode: z.enum(['reviews', 'search', 'details', 'charts']).default('reviews'),
    appIds: z.array(z.string().min(1)).default(['1232780281']),
    searchTerm: z.string().optional(),
    country: z.string().default('us'),
    sortBy: z.enum(['mostrecent', 'mosthelpful']).default('mostrecent'),
    chart: z.enum(['top-free', 'top-paid']).default('top-free'),
    maxReviews: z.number().int().min(1).max(500).default(50),
    limit: z.number().int().min(1).max(100).default(20),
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
            name: 'appstore-reviews-mcp',
            status: 'ok',
            mcpEndpoint: '/mcp',
            tools: ['search_app_store', 'get_app_details', 'get_app_reviews', 'get_top_charts'],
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
        log.info(`App Store Reviews MCP Standby server listening on port ${port}`);
    });
}

async function runStandardActor(): Promise<void> {
    const rawInput = (await Actor.getInput()) ?? {};
    const input = inputSchema.parse(rawInput);

    if (input.mode === 'search') {
        if (!input.searchTerm?.trim()) {
            log.warning('Search mode requires "searchTerm".');
            await Actor.exit('Missing searchTerm.');
            return;
        }
        const apps = await searchApps({ term: input.searchTerm, country: input.country, limit: input.limit });
        for (const app of apps) {
            await Actor.pushData(app);
            const { limitReached } = await safeCharge('app-review', 1);
            if (limitReached) break;
        }
        log.info(`Search complete: pushed ${apps.length} app(s).`);
        await Actor.exit();
        return;
    }

    if (input.mode === 'details') {
        let pushed = 0;
        for (const appId of input.appIds) {
            try {
                const detail = await getAppDetails({ appId, country: input.country });
                if (detail) {
                    await Actor.pushData(detail);
                    pushed += 1;
                    const { limitReached } = await safeCharge('app-review', 1);
                    if (limitReached) break;
                }
            } catch (error) {
                log.warning(`Failed to fetch app ${appId}: ${(error as Error).message}`);
            }
        }
        log.info(`Details complete: pushed ${pushed} app(s).`);
        await Actor.exit();
        return;
    }

    if (input.mode === 'charts') {
        const entries = await getTopCharts({ country: input.country, chart: input.chart, limit: input.limit });
        for (const entry of entries) {
            await Actor.pushData(entry);
            const { limitReached } = await safeCharge('app-review', 1);
            if (limitReached) break;
        }
        log.info(`Charts complete: pushed ${entries.length} app(s).`);
        await Actor.exit();
        return;
    }

    // Default: reviews mode
    let totalReviews = 0;
    let stop = false;
    for (const appId of input.appIds) {
        if (stop) break;
        try {
            const summary = await getAppReviews({
                appId,
                country: input.country,
                sortBy: input.sortBy,
                maxReviews: input.maxReviews,
            });
            log.info(`Fetched ${summary.reviewsReturned} review(s) for app ${appId} (${input.country}).`);
            for (const review of summary.reviews) {
                await Actor.pushData(review);
                totalReviews += 1;
                const { limitReached } = await safeCharge('app-review', 1);
                if (limitReached) {
                    stop = true;
                    break;
                }
            }
        } catch (error) {
            log.warning(`Failed to fetch reviews for app ${appId}: ${(error as Error).message}`);
        }
    }
    log.info(`Reviews complete: pushed ${totalReviews} review(s).`);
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
    log.exception(error as Error, 'Fatal error in appstore-reviews-mcp');
    process.exitCode = 1;
});
