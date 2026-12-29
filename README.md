# OpenAgent Labs — 5 Production Remote MCP Servers & Public Data APIs

Production-ready, lightweight, **100% public-data** remote **Model Context Protocol (MCP)** servers and batch REST APIs hosted on Apify Cloud (`Streamable HTTP` at `/mcp`). Works natively with **Claude Desktop, Cursor, VS Code, Windsurf, ChatGPT, Antigravity, n8n, Make, and Zapier**.

- **Live Docs & Interactive Config Generator:** https://257545834-rgb.github.io/openagent-labs-mcp-servers/
- **AI Agent Discovery (`llms.txt`):** https://257545834-rgb.github.io/openagent-labs-mcp-servers/llms.txt
- **Apify Publisher Profile:** https://apify.com/openagent_labs

Zero local Docker setup required — plug in your Apify token and start calling tools immediately.

---

## Available MCP Servers & APIs

| Server | Data Source | Tools | Apify Store | Remote MCP Endpoint | Pricing |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Apple App Store Reviews & Charts** | Official Apple iTunes Search/Lookup/RSS JSON APIs | `search_app_store`, `get_app_details`, `get_app_reviews`, `get_top_charts` | [Open in Store](https://apify.com/openagent_labs/appstore-reviews-mcp) | `https://openagent-labs--appstore-reviews-mcp.apify.actor/mcp` | `$0.002/record` · `$0.01/MCP call` |
| **SEC EDGAR Filings & XBRL Financials** | Official US SEC EDGAR JSON & XBRL APIs | `lookup_company_cik`, `get_sec_filings`, `get_company_financials` | [Open in Store](https://apify.com/openagent_labs/sec-edgar-mcp) | `https://openagent-labs--sec-edgar-mcp.apify.actor/mcp` | `$0.005/filing` · `$0.02/summary` · `$0.01/MCP call` |
| **ClinicalTrials.gov Intelligence** | Official NIH / NLM ClinicalTrials.gov REST API v2 | `search_clinical_trials`, `get_trial_details`, `summarize_trial_landscape` | [Open in Store](https://apify.com/openagent_labs/clinical-trials-mcp) | `https://openagent-labs--clinical-trials-mcp.apify.actor/mcp` | `$0.005/study` · `$0.01/MCP call` |
| **SEO, GEO/AEO & `llms.txt` Auditor** | Live HTTP + HTML + `robots.txt` + `llms.txt` analysis (SSRF-safe) | `audit_website_seo_geo`, `check_ai_crawler_readiness` | [Open in Store](https://apify.com/openagent_labs/seo-geo-audit-mcp) | `https://openagent-labs--seo-geo-audit-mcp.apify.actor/mcp` | `$0.02/audit` · `$0.02/MCP call` |
| **PDF to Markdown & RAG Chunker** | Pure-JS PDF extraction + SSRF-safe downloader | `extract_pdf_to_markdown`, `chunk_pdf_for_rag` | [Open in Store](https://apify.com/openagent_labs/pdf-to-markdown-mcp) | `https://openagent-labs--pdf-to-markdown-mcp.apify.actor/mcp` | `$0.02/PDF` · `$0.02/MCP call` |

> **Fair Billing**: Empty, failed, or SSRF-blocked calls are **never charged**. Apify Free Plan accounts receive `$5/month` in complimentary credits to test any server.

---

## Quick Start

Use the [Interactive Config Generator](https://257545834-rgb.github.io/openagent-labs-mcp-servers/#quickstart) or copy directly below. Get your free Apify API token at [console.apify.com/settings/integrations](https://console.apify.com/settings/integrations).

### Claude Desktop / Cursor / Windsurf (`mcp.json`)

See [mcp-config.json](mcp-config.json) for the standalone file:

```json
{
  "mcpServers": {
    "appstore-reviews": {
      "url": "https://openagent-labs--appstore-reviews-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_API_TOKEN"
      }
    },
    "sec-edgar": {
      "url": "https://openagent-labs--sec-edgar-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_API_TOKEN"
      }
    },
    "clinical-trials": {
      "url": "https://openagent-labs--clinical-trials-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_API_TOKEN"
      }
    },
    "seo-geo-audit": {
      "url": "https://openagent-labs--seo-geo-audit-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_API_TOKEN"
      }
    },
    "pdf-to-markdown": {
      "url": "https://openagent-labs--pdf-to-markdown-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_API_TOKEN"
      }
    }
  }
}
```

### VS Code (`.vscode/mcp.json`)

```json
{
  "inputs": [
    {
      "id": "apify_api_token",
      "type": "promptString",
      "description": "Apify API Token",
      "password": true
    }
  ],
  "servers": {
    "seo-geo-audit": {
      "type": "http",
      "url": "https://openagent-labs--seo-geo-audit-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer ${input:apify_api_token}"
      }
    }
  }
}
```

### REST API Examples (`curl`)

See [examples/rest-api.sh](examples/rest-api.sh) for ready-to-run batch calls for every server.

```bash
# Audit SEO + AI Search readiness (llms.txt, GPTBot, ClaudeBot, PerplexityBot, Tech Stack)
curl -X POST "https://api.apify.com/v2/acts/openagent_labs~seo-geo-audit-mcp/run-sync-get-dataset-items?token=YOUR_APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"urls":["https://apify.com"],"checkSubfiles":true}'

# Pull Apple Inc. SEC 10-K/10-Q/8-K filings + multi-year XBRL US-GAAP financials
curl -X POST "https://api.apify.com/v2/acts/openagent_labs~sec-edgar-mcp/run-sync-get-dataset-items?token=YOUR_APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"tickers":["AAPL"],"mode":"both","forms":["10-K","10-Q","8-K"],"maxFilingsPerCompany":5,"years":3}'

# Extract recent US App Store reviews for Notion (trackId: 1232780281)
curl -X POST "https://api.apify.com/v2/acts/openagent_labs~appstore-reviews-mcp/run-sync-get-dataset-items?token=YOUR_APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"mode":"reviews","appIds":["1232780281"],"country":"us","maxReviews":50}'
```

---

## Official MCP Registry Manifests

Pre-validated `server.json` manifests (conforming to `2025-12-11/server.schema.json`) are stored in [`registry/`](registry/):

- `io.github.257545834-rgb/appstore-reviews-mcp` — [`registry/appstore-reviews-mcp.json`](registry/appstore-reviews-mcp.json)
- `io.github.257545834-rgb/sec-edgar-mcp` — [`registry/sec-edgar-mcp.json`](registry/sec-edgar-mcp.json)
- `io.github.257545834-rgb/clinical-trials-mcp` — [`registry/clinical-trials-mcp.json`](registry/clinical-trials-mcp.json)
- `io.github.257545834-rgb/seo-geo-audit-mcp` — [`registry/seo-geo-audit-mcp.json`](registry/seo-geo-audit-mcp.json)
- `io.github.257545834-rgb/pdf-to-markdown-mcp` — [`registry/pdf-to-markdown-mcp.json`](registry/pdf-to-markdown-mcp.json)

## Self-Hosting / Local Development

Full TypeScript source code for all 5 servers is included under [`servers/`](servers/) under the **MIT License** ([LICENSE](LICENSE)).

Requirements: Node.js `>= 20.0.0`.

```bash
cd servers/sec-edgar-mcp   # or any server under servers/
npm install
npm run build
MCP_MODE=true ACTOR_WEB_SERVER_PORT=3000 npm start
# Endpoint: http://127.0.0.1:3000/mcp (Streamable HTTP)
```

- [servers/appstore-reviews-mcp](servers/appstore-reviews-mcp) — Apple App Store Reviews, Search & Charts MCP
- [servers/sec-edgar-mcp](servers/sec-edgar-mcp) — SEC EDGAR Filings & XBRL US-GAAP Financials MCP
- [servers/clinical-trials-mcp](servers/clinical-trials-mcp) — ClinicalTrials.gov v2 Intelligence MCP
- [servers/seo-geo-audit-mcp](servers/seo-geo-audit-mcp) — SEO, GEO/AEO, Tech Stack & `llms.txt` Auditor MCP
- [servers/pdf-to-markdown-mcp](servers/pdf-to-markdown-mcp) — PDF to Markdown & RAG Chunker MCP

> Local runs skip Apify Pay-Per-Event billing automatically; hosted Apify Cloud endpoints handle scaling, TLS, uptime, and authentication out of the box.

## Machine-Readable Registry
- [mcp-registry.json](mcp-registry.json) lists all 5 servers, endpoints, tool names, pricing events, and Store links.

## License
[MIT](LICENSE) — © 2026 OpenAgent Labs.

## Publisher
Maintained by **OpenAgent Labs** — [apify.com/openagent_labs](https://apify.com/openagent_labs).
