import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Actor, log } from 'apify';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { safeCharge } from './charge.js';
import { createMcpServer } from './mcp.js';
import { getTrialDetails, searchClinicalTrials, summarizeTrialLandscape } from './service.js';

const inputSchema = z.object({
    mode: z.enum(['search', 'details', 'landscape']).default('search'),
    condition: z.string().optional(),
    intervention: z.string().optional(),
    sponsor: z.string().optional(),
    queryTerm: z.string().optional(),
    status: z.array(z.string()).optional(),
    phase: z.array(z.string()).optional(),
    country: z.string().optional(),
    nctIds: z.array(z.string()).optional(),
    maxResults: z.number().int().min(1).max(200).default(20),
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
            name: 'clinical-trials-mcp',
            status: 'ok',
            mcpEndpoint: '/mcp',
            tools: ['search_clinical_trials', 'get_trial_details', 'summarize_trial_landscape'],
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
        log.info(`ClinicalTrials.gov MCP Standby server listening on port ${port}`);
    });
}

async function runStandardActor(): Promise<void> {
    const rawInput = (await Actor.getInput()) ?? {};
    const input = inputSchema.parse(rawInput);

    if (input.mode === 'details') {
        const ids = input.nctIds ?? [];
        if (ids.length === 0) {
            log.warning('Details mode requires at least one NCT ID in "nctIds".');
            await Actor.exit('No NCT IDs provided.');
            return;
        }
        let pushed = 0;
        for (const id of ids) {
            try {
                const detail = await getTrialDetails(id);
                await Actor.pushData(detail);
                pushed += 1;
                const { limitReached } = await safeCharge('study-result', 1);
                if (limitReached) break;
            } catch (error) {
                log.warning(`Failed to fetch trial ${id}: ${(error as Error).message}`);
            }
        }
        log.info(`Completed details mode. Pushed ${pushed} trial(s).`);
        await Actor.exit();
        return;
    }

    if (input.mode === 'landscape') {
        const summary = await summarizeTrialLandscape(input);
        if (summary.studiesAnalyzed > 0) {
            await Actor.pushData(summary);
            await safeCharge('study-result', 1);
        } else {
            log.warning('No studies matched the landscape query. No charge applied.');
        }
        await Actor.exit();
        return;
    }

    // Default: search mode
    const { studies, totalCount } = await searchClinicalTrials(input);
    log.info(`Found ${studies.length} studies (API total estimate: ${totalCount ?? 'unknown'}).`);

    for (const study of studies) {
        await Actor.pushData(study);
        const { limitReached } = await safeCharge('study-result', 1);
        if (limitReached) break;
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
    log.exception(error as Error, 'Fatal error in clinical-trials-mcp');
    process.exitCode = 1;
});
