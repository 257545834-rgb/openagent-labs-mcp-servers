import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Actor, log } from 'apify';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { safeCharge } from './charge.js';
import { createMcpServer } from './mcp.js';
import { chunkPdfForRag, extractPdfToMarkdown } from './service.js';

const inputSchema = z.object({
    urls: z
        .array(z.string().min(1))
        .min(1)
        .default(['https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf']),
    mode: z.enum(['markdown', 'chunks']).default('markdown'),
    maxPages: z.number().int().min(1).max(200).default(50),
    chunkSize: z.number().int().min(200).max(10000).default(1500),
    chunkOverlap: z.number().int().min(0).max(2000).default(200),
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
            name: 'pdf-to-markdown-mcp',
            status: 'ok',
            mcpEndpoint: '/mcp',
            tools: ['extract_pdf_to_markdown', 'chunk_pdf_for_rag'],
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
        log.info(`PDF to Markdown MCP Standby server listening on port ${port}`);
    });
}

async function runStandardActor(): Promise<void> {
    const rawInput = (await Actor.getInput()) ?? {};
    const input = inputSchema.parse(rawInput);

    let extractedCount = 0;
    for (const url of input.urls) {
        try {
            if (input.mode === 'chunks') {
                const res = await chunkPdfForRag({
                    url,
                    chunkSize: input.chunkSize,
                    chunkOverlap: input.chunkOverlap,
                    maxPages: input.maxPages,
                });
                await Actor.pushData(res);
            } else {
                const res = await extractPdfToMarkdown({
                    url,
                    maxPages: input.maxPages,
                    includePages: true,
                });
                await Actor.pushData(res);
            }
            extractedCount += 1;
            const { limitReached } = await safeCharge('pdf-extracted', 1);
            if (limitReached) break;
        } catch (error) {
            log.warning(`Failed to process PDF "${url}": ${(error as Error).message}`);
            await Actor.pushData({
                url,
                error: (error as Error).message,
            });
            // Never charge for failed PDFs.
        }
    }

    log.info(`Completed PDF processing for ${extractedCount}/${input.urls.length} URL(s).`);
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
    log.exception(error as Error, 'Fatal error in pdf-to-markdown-mcp');
    process.exitCode = 1;
});
