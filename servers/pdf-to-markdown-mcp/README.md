# PDF to Markdown & RAG Chunker API (MCP)

Convert any public PDF URL into **clean, LLM-ready Markdown**, page-by-page text, metadata, or **overlapping RAG chunks** with estimated token counts. Works as both a **batch Apify Actor** and a **remote Standby MCP Server**.

## Why Use This Actor?
- **Pure Serverless JavaScript (`unpdf`)**: Zero external API rate limits, zero anti-bot failures, runs fast in `256–512MB` RAM.
- **Built for AI & RAG Pipelines**: Generates clean `## Page N` Markdown or sentence-aware overlapping chunks with page hints and token estimates.
- **Strict SSRF Protection**: Blocks private/loopback/link-local IPs, invalid redirects, non-PDF files, and enforces a `15 MB` safety cap.

### Example Input
```json
{
  "urls": [
    "https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf"
  ],
  "mode": "markdown",
  "maxPages": 50
}
```

## Remote MCP Tools (`/mcp`)
- `extract_pdf_to_markdown` — Full Markdown, metadata, word count, and token estimate.
- `chunk_pdf_for_rag` — Split any public PDF URL into overlapping RAG chunks.

### Claude Desktop / Cursor MCP Config
```json
{
  "mcpServers": {
    "pdf-to-markdown": {
      "url": "https://openagent-labs--pdf-to-markdown-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_API_TOKEN"
      }
    }
  }
}
```

## Pricing & Free-Tier Notice
Uses **Pay-Per-Event (PPE)** billing:
- **`pdf-extracted`**: `$0.02` per PDF document successfully extracted.
- **`mcp-tool-call`**: `$0.02` per successful remote MCP tool invocation.
- Failed or blocked URLs are **never charged**.
