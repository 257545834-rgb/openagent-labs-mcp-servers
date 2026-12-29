# ClinicalTrials.gov Intelligence API & MCP Server

Search, inspect, and analyze global clinical trials directly from the official **NIH / National Library of Medicine ClinicalTrials.gov REST API v2**. Works both as a **batch Apify Actor** (JSON/CSV export, API, n8n, Make, Zapier) and as a **remote Standby MCP Server** for Claude, Cursor, ChatGPT, and custom AI agents.

## Why Use This Actor?
- **Official Public Government Data**: Queries `https://clinicaltrials.gov/api/v2/studies` directly — no scraping breakage, no anti-bot failures, 100% legal.
- **Fast & Lightweight**: Pure HTTP/JSON (no headless browser, 256–512MB RAM).
- **MCP-Ready Out of the Box**: Connect AI agents directly to `https://<your-username>--clinical-trials-mcp.apify.actor/mcp`.
- **Clean Normalized Output**: Flat, analytics-ready JSON with NCT IDs, titles, statuses, phases, sponsors, interventions, primary outcomes, eligibility summary, enrollment counts, and countries.

## Available Modes (Standard Actor)
1. **`search`** (default) — Filter studies by `condition`, `intervention`, `sponsor`, `queryTerm`, `status`, `phase`, and `country`.
2. **`details`** — Fetch complete study records (eligibility criteria, arm groups, secondary outcomes, contacts, site locations) for specific `nctIds`.
3. **`landscape`** — Analyze up to 100 matching studies and output aggregated counts by status, phase, sponsor class, top 10 sponsors, top 10 interventions, top 10 countries, and total target enrollment.

### Example Input
```json
{
  "mode": "search",
  "condition": "obesity",
  "intervention": "semaglutide",
  "status": ["RECRUITING"],
  "phase": ["PHASE3"],
  "maxResults": 20
}
```

## Remote MCP Tools
When running in Standby mode at `/mcp`, this Actor exposes 3 stateless Streamable HTTP MCP tools:
- `search_clinical_trials` — Search trials with structured filters.
- `get_trial_details` — Full protocol, eligibility criteria, outcomes, and site locations for any `NCT########` ID.
- `summarize_trial_landscape` — Instant competitive landscape analytics across up to 100 matching trials.

### Claude Desktop / Cursor MCP Configuration
```json
{
  "mcpServers": {
    "clinical-trials": {
      "url": "https://<your-username>--clinical-trials-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_API_TOKEN"
      }
    }
  }
}
```

## Pricing & Free-Tier Notice
This Actor uses **Pay-Per-Event (PPE)** billing:
- **`study-result`**: `$0.005` per valid clinical trial record or landscape summary returned.
- **`mcp-tool-call`**: `$0.01` per successful remote MCP tool invocation returning data.
- Empty/failed lookups are **never charged**.
- Runs respect your Apify spending limit and stop gracefully if your event charge limit is reached.
- Users on the Apify Free Plan can test this Actor within Apify's free platform allowance (up to `maxResults: 200` per batch run / `100` per MCP call). No artificial crashes or hidden paywalls.

## Use Cases
- Biotech & pharma competitive intelligence
- Clinical research recruitment monitoring
- Investment due diligence on drug pipelines
- AI agent healthcare research workflows (MCP)
