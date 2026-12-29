import dns from 'node:dns/promises';
import net from 'node:net';
import { extractText, getDocumentProxy, getMeta } from 'unpdf';

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_PDF_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_REDIRECTS = 5;
const USER_AGENT = 'PdfToMarkdownMcpActor/1.0 (+https://apify.com)';

export interface PdfMetadata {
    title: string | null;
    author: string | null;
    subject: string | null;
    creator: string | null;
    producer: string | null;
}

export interface PdfMarkdownResult {
    recordType: 'pdf_markdown';
    url: string;
    finalUrl: string;
    bytes: number;
    totalPages: number;
    pagesExtracted: number;
    metadata: PdfMetadata;
    wordCount: number;
    charCount: number;
    estimatedTokens: number;
    markdown: string;
    pages: { page: number; text: string }[];
}

export interface PdfRagChunk {
    chunkIndex: number;
    pageHint: number;
    charCount: number;
    estTokens: number;
    text: string;
}

export interface PdfChunksResult {
    recordType: 'pdf_chunks';
    url: string;
    finalUrl: string;
    bytes: number;
    totalPages: number;
    pagesExtracted: number;
    metadata: PdfMetadata;
    chunkSize: number;
    chunkOverlap: number;
    totalChunks: number;
    chunks: PdfRagChunk[];
}

function isPrivateIpv4(ip: string): boolean {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
}

function isPrivateIp(ip: string): boolean {
    const normalized = ip.toLowerCase().trim();
    const version = net.isIP(normalized);
    if (version === 4) return isPrivateIpv4(normalized);
    if (version === 6) {
        if (normalized === '::1' || normalized === '::') return true;
        if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
        if (normalized.startsWith('::ffff:')) {
            const embedded = normalized.slice(7);
            if (net.isIP(embedded) === 4) return isPrivateIpv4(embedded);
        }
        return false;
    }
    return true;
}

async function assertPublicUrl(rawUrl: string): Promise<URL> {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl.trim());
    } catch {
        throw new Error(`Invalid URL: "${rawUrl}"`);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`Unsupported protocol "${parsed.protocol}". Only http and https are allowed.`);
    }

    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
        !host ||
        host === 'localhost' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host.endsWith('.localhost')
    ) {
        throw new Error(`Blocked private/local hostname: "${host}"`);
    }

    if (net.isIP(host)) {
        if (isPrivateIp(host)) {
            throw new Error(`Blocked private/reserved IP address: "${host}"`);
        }
        return parsed;
    }

    const addresses = await dns.lookup(host, { all: true });
    if (addresses.length === 0) {
        throw new Error(`DNS lookup returned no addresses for "${host}"`);
    }
    for (const addr of addresses) {
        if (isPrivateIp(addr.address)) {
            throw new Error(`Blocked hostname "${host}" resolving to private/reserved IP "${addr.address}"`);
        }
    }

    return parsed;
}

async function fetchPdfBytes(rawUrl: string): Promise<{ finalUrl: string; bytes: Uint8Array }> {
    let currentUrl = await assertPublicUrl(rawUrl);

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        let res: Response;
        try {
            res = await fetch(currentUrl.toString(), {
                headers: {
                    'User-Agent': USER_AGENT,
                    Accept: 'application/pdf,*/*;q=0.8',
                },
                redirect: 'manual',
                signal: controller.signal,
            });
        } finally {
            clearTimeout(timer);
        }

        if (res.status >= 300 && res.status < 400) {
            const location = res.headers.get('location');
            if (!location) break;
            if (hop === MAX_REDIRECTS) {
                throw new Error(`Exceeded maximum redirects (${MAX_REDIRECTS}) fetching "${rawUrl}"`);
            }
            currentUrl = await assertPublicUrl(new URL(location, currentUrl).toString());
            continue;
        }

        if (!res.ok) {
            throw new Error(`Failed to download PDF: HTTP ${res.status} from ${currentUrl.toString()}`);
        }

        const contentLength = res.headers.get('content-length');
        if (contentLength && Number(contentLength) > MAX_PDF_BYTES) {
            throw new Error(`PDF exceeds maximum allowed size (${MAX_PDF_BYTES} bytes).`);
        }

        if (!res.body) {
            throw new Error('Empty response body received for PDF.');
        }

        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (!value) continue;
                total += value.byteLength;
                if (total > MAX_PDF_BYTES) {
                    await reader.cancel();
                    throw new Error(`PDF exceeds maximum allowed size (${MAX_PDF_BYTES} bytes).`);
                }
                chunks.push(value);
            }
        } finally {
            reader.releaseLock();
        }

        const merged = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
            merged.set(c, offset);
            offset += c.byteLength;
        }

        // Basic PDF magic bytes check (%PDF-)
        const header = new TextDecoder('ascii').decode(merged.subarray(0, 8));
        if (!header.includes('%PDF-')) {
            throw new Error(`Target URL did not return a valid PDF document (missing %PDF- header).`);
        }

        return { finalUrl: currentUrl.toString(), bytes: merged };
    }

    throw new Error(`Failed to download PDF from "${rawUrl}"`);
}

function cleanPageText(text: string): string {
    return text
        .replace(/\r\n/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function asMetaStr(val: unknown): string | null {
    return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
}

async function parsePdf(rawUrl: string, maxPages: number) {
    const { finalUrl, bytes } = await fetchPdfBytes(rawUrl);
    const pdf = await getDocumentProxy(bytes.slice());
    let metadata: PdfMetadata = { title: null, author: null, subject: null, creator: null, producer: null };

    try {
        const meta = await getMeta(pdf);
        const info = (meta?.info ?? {}) as Record<string, unknown>;
        metadata = {
            title: asMetaStr(info.Title),
            author: asMetaStr(info.Author),
            subject: asMetaStr(info.Subject),
            creator: asMetaStr(info.Creator),
            producer: asMetaStr(info.Producer),
        };
    } catch {
        // Metadata extraction is optional
    }

    const extracted = await extractText(pdf, { mergePages: false });
    const rawPages = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text ?? '')];
    const totalPages = extracted.totalPages || rawPages.length;
    const limit = Math.min(Math.max(maxPages, 1), 200);
    const pages = rawPages.slice(0, limit).map((t, idx) => ({
        page: idx + 1,
        text: cleanPageText(t),
    }));

    return {
        finalUrl,
        bytes: bytes.byteLength,
        totalPages,
        pagesExtracted: pages.length,
        metadata,
        pages,
    };
}

export async function extractPdfToMarkdown(params: {
    url: string;
    includePages?: boolean;
    maxPages?: number;
}): Promise<PdfMarkdownResult> {
    const parsed = await parsePdf(params.url, params.maxPages ?? 50);
    const parts: string[] = [];

    if (parsed.metadata.title) {
        parts.push(`# ${parsed.metadata.title}`);
    }
    for (const p of parsed.pages) {
        parts.push(`## Page ${p.page}\n\n${p.text || '_[No extractable text on this page]_'}`);
    }

    const markdown = parts.join('\n\n');
    const plain = parsed.pages.map((p) => p.text).join(' ').replace(/\s+/g, ' ').trim();
    const wordCount = plain ? plain.split(' ').length : 0;
    const charCount = markdown.length;

    return {
        recordType: 'pdf_markdown',
        url: params.url,
        finalUrl: parsed.finalUrl,
        bytes: parsed.bytes,
        totalPages: parsed.totalPages,
        pagesExtracted: parsed.pagesExtracted,
        metadata: parsed.metadata,
        wordCount,
        charCount,
        estimatedTokens: Math.ceil(charCount / 4),
        markdown,
        pages: params.includePages === false ? [] : parsed.pages,
    };
}

export async function chunkPdfForRag(params: {
    url: string;
    chunkSize?: number;
    chunkOverlap?: number;
    maxPages?: number;
}): Promise<PdfChunksResult> {
    const chunkSize = Math.min(Math.max(params.chunkSize ?? 1500, 200), 10_000);
    const chunkOverlap = Math.min(Math.max(params.chunkOverlap ?? 200, 0), Math.floor(chunkSize / 2));
    const parsed = await parsePdf(params.url, params.maxPages ?? 50);

    const chunks: PdfRagChunk[] = [];
    let buffer = '';
    let bufferPageHint = 1;

    const flush = (text: string, pageHint: number) => {
        const trimmed = text.trim();
        if (!trimmed) return;
        chunks.push({
            chunkIndex: chunks.length,
            pageHint,
            charCount: trimmed.length,
            estTokens: Math.ceil(trimmed.length / 4),
            text: trimmed,
        });
    };

    for (const p of parsed.pages) {
        if (!p.text) continue;
        if (!buffer) bufferPageHint = p.page;
        buffer = buffer ? `${buffer}\n\n${p.text}` : p.text;

        while (buffer.length >= chunkSize) {
            // Try to break on paragraph or sentence boundary
            let cut = buffer.lastIndexOf('\n\n', chunkSize);
            if (cut < chunkSize * 0.5) cut = buffer.lastIndexOf('. ', chunkSize);
            if (cut < chunkSize * 0.5) cut = buffer.lastIndexOf(' ', chunkSize);
            if (cut < chunkSize * 0.3) cut = chunkSize;

            const piece = buffer.slice(0, cut);
            flush(piece, bufferPageHint);

            const nextStart = Math.max(cut - chunkOverlap, 1);
            buffer = buffer.slice(nextStart).trimStart();
            bufferPageHint = p.page;
        }
    }

    if (buffer.trim()) {
        flush(buffer, bufferPageHint);
    }

    return {
        recordType: 'pdf_chunks',
        url: params.url,
        finalUrl: parsed.finalUrl,
        bytes: parsed.bytes,
        totalPages: parsed.totalPages,
        pagesExtracted: parsed.pagesExtracted,
        metadata: parsed.metadata,
        chunkSize,
        chunkOverlap,
        totalChunks: chunks.length,
        chunks,
    };
}
