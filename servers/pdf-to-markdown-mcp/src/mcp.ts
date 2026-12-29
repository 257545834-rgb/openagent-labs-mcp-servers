import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { safeCharge } from './charge.js';
import { chunkPdfForRag, extractPdfToMarkdown } from './service.js';

export function createMcpServer(): McpServer {
    const server = new McpServer({
        name: 'pdf-to-markdown-mcp',
        version: '1.0.0',
    });

    server.tool(
        'extract_pdf_to_markdown',
        'Download a public PDF URL and convert it into clean LLM-ready Markdown with metadata, page-by-page text, word count, and estimated token count.',
        {
            url: z.string().url().describe('Public HTTP/HTTPS URL of the PDF document'),
            maxPages: z.number().int().min(1).max(200).default(50).describe('Maximum pages to extract (1-200)'),
            includePages: z.boolean().default(false).describe('Whether to also include raw per-page text array'),
        },
        async (args) => {
            const result = await extractPdfToMarkdown(args);
            await safeCharge('mcp-tool-call', 1);
            return {
                content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
            };
        },
    );

    server.tool(
        'chunk_pdf_for_rag',
        'Download a public PDF URL, extract text, and split it into clean overlapping RAG-ready chunks with page hints and estimated token counts.',
        {
            url: z.string().url().describe('Public HTTP/HTTPS URL of the PDF document'),
            chunkSize: z.number().int().min(200).max(10000).default(1500).describe('Target chunk size in characters'),
            chunkOverlap: z.number().int().min(0).max(2000).default(200).describe('Overlap between adjacent chunks in characters'),
            maxPages: z.number().int().min(1).max(200).default(50).describe('Maximum pages to extract (1-200)'),
        },
        async (args) => {
            const result = await chunkPdfForRag(args);
            await safeCharge('mcp-tool-call', 1);
            return {
                content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
            };
        },
    );

    return server;
}
