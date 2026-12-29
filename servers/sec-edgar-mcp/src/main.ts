import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Actor, log } from 'apify';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { safeCharge } from './charge.js';
import { createMcpServer } from './mcp.js';
import { getCompanyFinancials, getSecFilings } from './service.js';

const inputSchema = z.object({
    tickers: z.array(z.string().min(1)).min(1).default(['AAPL']),
    mode: z.enum(['filings', 'financials', 'both']).default('both'),
    forms: z.array(z.string()).default(['10-K', '10-Q', '8-K']),
    maxFilingsPerCompany: z.number().int().min(1).max(100).default(15),
    years: z.number().int().min(1).max(10).default(5),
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
            name: 'sec-edgar-mcp',
            status: 'ok',
            mcpEndpoint: '/mcp',
            tools: ['lookup_company_cik', 'get_sec_filings', 'get_company_financials'],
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
        log.info(`SEC EDGAR MCP Standby server listening on port ${port}`);
    });
}

async function runStandardActor(): Promise<void> {
    const rawInput = (await Actor.getInput()) ?? {};
    const input = inputSchema.parse(rawInput);

    let stop = false;
    for (const ticker of input.tickers) {
        if (stop) break;

        if (input.mode === 'filings' || input.mode === 'both') {
            try {
                const filings = await getSecFilings({
                    tickerOrCik: ticker,
                    forms: input.forms,
                    maxResults: input.maxFilingsPerCompany,
                });
                log.info(`Fetched ${filings.length} filing(s) for ${ticker}.`);
                for (const filing of filings) {
                    await Actor.pushData(filing);
                    const { limitReached } = await safeCharge('filing-record', 1);
                    if (limitReached) {
                        stop = true;
                        break;
                    }
                }
            } catch (error) {
                log.warning(`Failed to fetch filings for ${ticker}: ${(error as Error).message}`);
            }
        }

        if (stop) break;

        if (input.mode === 'financials' || input.mode === 'both') {
            try {
                const summary = await getCompanyFinancials({
                    tickerOrCik: ticker,
                    years: input.years,
                });
                const hasData =
                    Object.keys(summary.annualMetrics).length > 0 ||
                    Object.keys(summary.recentQuarterlyMetrics).length > 0;
                if (hasData) {
                    await Actor.pushData(summary);
                    const { limitReached } = await safeCharge('financial-summary', 1);
                    if (limitReached) {
                        stop = true;
                    }
                } else {
                    log.warning(`No XBRL US-GAAP metrics found for ${ticker}. No charge applied.`);
                }
            } catch (error) {
                log.warning(`Failed to fetch financials for ${ticker}: ${(error as Error).message}`);
            }
        }
    }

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
    log.exception(error as Error, 'Fatal error in sec-edgar-mcp');
    process.exitCode = 1;
});
