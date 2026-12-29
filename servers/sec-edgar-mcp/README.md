# SEC EDGAR Filings, XBRL Financials & Company Intelligence (MCP)

Fetch official US **SEC EDGAR** company CIKs, regulatory filings (`10-K`, `10-Q`, `8-K`, `4`, `S-1`, `DEF 14A`, `13F-HR`), and normalized multi-year **XBRL US-GAAP financial summaries** directly from `data.sec.gov` and `www.sec.gov`. Works as both a **batch Apify Actor** and a **remote Standby MCP Server**.

## Why Use This Actor?
- **Official SEC Data**: Uses SEC EDGAR's public JSON APIs with compliant User-Agent headers and polite rate throttling (150ms minimum spacing).
- **Direct Clickable Filing Links**: Every filing record includes both the direct primary HTML document URL and the SEC filing index URL.
- **Clean Multi-Year Financials**: Automatically handles common US-GAAP tag variations (`Revenues` / `RevenueFromContractWithCustomerExcludingAssessedTax` / `SalesRevenueNet`, etc.) and returns deduplicated annual (`10-K`) and recent quarterly (`10-Q`) series for:
  - Revenue
  - Net Income
  - Diluted EPS
  - Operating Cash Flow
  - Total Assets
  - Total Liabilities
  - Cash & Equivalents
  - Stockholders' Equity
- **Zero Browser Overhead**: Pure HTTP/JSON (256–512MB RAM).

### Example Input
```json
{
  "tickers": ["AAPL", "MSFT"],
  "mode": "both",
  "forms": ["10-K", "10-Q", "8-K"],
  "maxFilingsPerCompany": 10,
  "years": 5
}
```

## Remote MCP Tools
When running in Standby mode at `/mcp`, this Actor exposes 3 stateless Streamable HTTP MCP tools:
- `lookup_company_cik` — Resolve ticker, company name, or CIK to official SEC metadata.
- `get_sec_filings` — Retrieve filtered recent filings with direct SEC document links.
- `get_company_financials` — Pull clean XBRL US-GAAP annual & quarterly time series.

### Claude Desktop / Cursor MCP Configuration
```json
{
  "mcpServers": {
    "sec-edgar": {
      "url": "https://<your-username>--sec-edgar-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_API_TOKEN"
      }
    }
  }
}
```

## Pricing & Free-Tier Notice
This Actor uses **Pay-Per-Event (PPE)** billing:
- **`filing-record`**: `$0.005` per SEC filing record returned.
- **`financial-summary`**: `$0.02` per company XBRL US-GAAP financial summary returned.
- **`mcp-tool-call`**: `$0.01` per successful remote MCP tool invocation returning data.
- Empty/failed lookups are **never charged**.
- Runs respect your Apify spending limit and exit gracefully if your charge limit is reached.
- Apify Free Plan users can test this Actor within Apify's free platform allowance.
