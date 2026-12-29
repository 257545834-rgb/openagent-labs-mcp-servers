# SEO, GEO/AEO, Tech Stack & llms.txt Website Auditor (MCP)

Fast, lightweight website auditor for **Technical SEO**, **AI Search / GEO / AEO readiness** (`llms.txt`, `llms-full.txt`, AI crawler rules in `robots.txt`, JSON-LD Schema.org), **Tech Stack fingerprinting**, and **Security Headers** — with deterministic `0–100` scores and prioritized action recommendations. Works as both a **batch Apify Actor** and a **remote Standby MCP Server**.

## Why Use This Actor?
- **No Headless Browser Required**: Pure HTTP + Cheerio parsing (`256–512MB RAM`), completing most audits in under 1 second.
- **Built for the AI Search Era (GEO/AEO)**: Checks `/llms.txt`, `/llms-full.txt`, and `robots.txt` access rules for `GPTBot`, `OAI-SearchBot`, `ChatGPT-User`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, `CCBot`, and `Bytespider`.
- **Safe by Design**: Strict SSRF protection blocks private/loopback IPs, local hostnames, and unsafe redirects.
- **Actionable 0–100 Scoring**: Returns `seoScore`, `geoAiScore`, `securityScore`, `overallScore`, and severity-ranked recommendations (`high` / `medium` / `low`).

### Example Input
```json
{
  "urls": ["https://apify.com", "https://example.com"],
  "checkSubfiles": true
}
```

## Remote MCP Tools
When running in Standby mode at `/mcp`, this Actor exposes 2 stateless Streamable HTTP MCP tools:
- `audit_website_seo_geo` — Full SEO, GEO/AEO, Tech Stack, Security Headers, scores, and recommendations.
- `check_ai_crawler_readiness` — Fast focused check of `robots.txt` AI crawler permissions, `llms.txt`, `llms-full.txt`, and JSON-LD types.

### Claude Desktop / Cursor MCP Configuration
```json
{
  "mcpServers": {
    "seo-geo-audit": {
      "url": "https://<your-username>--seo-geo-audit-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_API_TOKEN"
      }
    }
  }
}
```

## Pricing & Free-Tier Notice
This Actor uses **Pay-Per-Event (PPE)** billing:
- **`page-audit`**: `$0.02` per website URL successfully audited.
- **`mcp-tool-call`**: `$0.02` per successful remote MCP tool invocation returning audit results.
- Failed or blocked URLs are **never charged**.
- Runs respect your Apify spending limit and stop gracefully if reached.
- Apify Free Plan users can test this Actor within Apify's free platform allowance.
