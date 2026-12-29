# Apple App Store Reviews, Search & Charts API (MCP)

Extract **Apple App Store** customer reviews (up to 500 per app), app metadata, keyword search results, and top free/paid charts directly from official Apple public JSON feeds. Works as both a **batch Apify Actor** and a **remote Standby MCP Server**.

## Why Use This Actor?
- **Official Apple Public Endpoints**: Uses `itunes.apple.com` and `rss.marketingtools.apple.com` — no brittle HTML scraping, no headless browser, 100% public data.
- **Fast & Low Cost**: Runs in `256–512MB` RAM in seconds.
- **MCP-Ready Out of the Box**: Connect Claude, Cursor, ChatGPT, or any MCP client directly to `/mcp`.

## Modes (Standard Actor)
- **`reviews`** (default) — Fetch up to 500 recent or most helpful customer reviews per `appId` across any country storefront (`us`, `gb`, `jp`, `de`, `cn`, etc.).
- **`search`** — Search apps by keyword (`searchTerm`).
- **`details`** — Fetch complete app metadata (`appIds`).
- **`charts`** — Fetch official `top-free` or `top-paid` rankings.

### Example Input
```json
{
  "mode": "reviews",
  "appIds": ["1232780281"],
  "country": "us",
  "sortBy": "mostrecent",
  "maxReviews": 50
}
```

## Remote MCP Tools (`/mcp`)
- `search_app_store` — Keyword search on the App Store.
- `get_app_details` — Full metadata lookup by numeric App Store ID.
- `get_app_reviews` — Reviews + star rating distribution summary.
- `get_top_charts` — Official top-free / top-paid rankings.

### Claude Desktop / Cursor MCP Config
```json
{
  "mcpServers": {
    "appstore-reviews": {
      "url": "https://openagent-labs--appstore-reviews-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_API_TOKEN"
      }
    }
  }
}
```

## Pricing & Free-Tier Notice
Uses **Pay-Per-Event (PPE)** billing:
- **`app-review`**: `$0.002` per valid review, app record, search result, or chart entry returned (`$2.00 / 1,000`).
- **`mcp-tool-call`**: `$0.01` per successful remote MCP tool call returning data.
- Empty/failed lookups are **never charged**.
