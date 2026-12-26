#!/usr/bin/env bash
# Set APIFY_TOKEN in your environment before running:
#   export APIFY_TOKEN="apify_api_..."
set -euo pipefail

: "${APIFY_TOKEN:?Set APIFY_TOKEN first}"

echo "==> 1. SEO & GEO/AEO audit"
curl -sS -X POST "https://api.apify.com/v2/acts/openagent_labs~seo-geo-audit-mcp/run-sync-get-dataset-items?token=${APIFY_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"urls":["https://apify.com"],"checkSubfiles":true}' | head -c 500
echo ""

echo "==> 2. SEC EDGAR filings + XBRL financials"
curl -sS -X POST "https://api.apify.com/v2/acts/openagent_labs~sec-edgar-mcp/run-sync-get-dataset-items?token=${APIFY_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"tickers":["AAPL"],"mode":"both","forms":["10-K","10-Q","8-K"],"maxFilingsPerCompany":3,"years":3}' | head -c 500
echo ""

echo "==> 3. ClinicalTrials.gov search"
curl -sS -X POST "https://api.apify.com/v2/acts/openagent_labs~clinical-trials-mcp/run-sync-get-dataset-items?token=${APIFY_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"mode":"search","condition":"obesity","intervention":"semaglutide","maxResults":5}' | head -c 500
echo ""

echo "==> 4. Apple App Store reviews"
curl -sS -X POST "https://api.apify.com/v2/acts/openagent_labs~appstore-reviews-mcp/run-sync-get-dataset-items?token=${APIFY_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"mode":"reviews","appIds":["1232780281"],"country":"us","maxReviews":10}' | head -c 500
echo ""

echo "==> 5. PDF to Markdown"
curl -sS -X POST "https://api.apify.com/v2/acts/openagent_labs~pdf-to-markdown-mcp/run-sync-get-dataset-items?token=${APIFY_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"urls":["https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf"],"mode":"markdown"}' | head -c 500
echo ""
