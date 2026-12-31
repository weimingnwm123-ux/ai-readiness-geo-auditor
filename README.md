# AI Readiness, `llms.txt` & GEO Technical Auditor

Fast, pure-HTTP batch auditor that scores any list of websites (1 to 10,000+ domains) for **AI Search & Generative Engine Optimization (GEO)** readiness — built for SEO agencies, growth teams, n8n/Make workflows, and AI Agents via **Apify MCP**.

Zero headless browsers. Zero proxy bloat. Runs at ~200–600ms per domain with ultra-low compute overhead.

---

## What It Audits Per Domain

1. **AI Crawler Access Matrix (`/robots.txt`)**: Evaluates exact `allowed` / `blocked` / `partial` rules for all 7 major AI crawlers:
   - `GPTBot`, `OAI-SearchBot`, `ChatGPT-User`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, `Applebot-Extended`
2. **`/llms.txt` & `/llms-full.txt` Spec Validation**: Verifies HTTP 200 (filtering out soft-404 HTML fallbacks), checks H1 title, summary blockquote, Markdown links, byte size, and estimated LLM token count.
3. **Structured Data (`JSON-LD`)**: Extracts all `<script type="application/ld+json">` `@type` schemas (`Organization`, `SoftwareApplication`, `Product`, `FAQPage`, `Article`, etc.) and flags JSON syntax errors.
4. **SSR Readability for Non-JS AI Bots**: Computes server-rendered word count, estimated page tokens, HTML-to-text signal ratio, and flags client-side JS-only shells (`<div id="root">`) that non-JS AI crawlers miss.
5. **Technical Discovery**: Checks `/sitemap.xml` validity & URL count, `<link rel="canonical">`, OpenGraph tags, HTTPS enforcement, and TTFB latency.
6. **0–100 `aiReadinessScore`, Grade (`A+`–`F`), and Prioritized `recommendations[]`**: Ready to drop directly into client SEO/GEO audit reports or automated outreach pipelines.

---

## Example Input

```json
{
  "urls": [
    "https://stripe.com",
    "https://docs.anthropic.com",
    "https://headermock.dev"
  ],
  "concurrency": 8,
  "timeoutMs": 10000,
  "checkLlmsFull": true
}
```

## Example Output (Abbreviated)

```json
{
  "domain": "stripe.com",
  "httpStatus": 200,
  "ttfbMs": 284,
  "aiReadinessScore": 88,
  "grade": "A",
  "scoreBreakdown": {
    "crawlers": 25,
    "llmsTxt": 18,
    "structuredData": 20,
    "contentSignal": 17,
    "technicalSeo": 8
  },
  "aiBotsAllowedCount": 7,
  "blockedAiBots": [],
  "llmsTxtExists": true,
  "schemaTypes": ["Organization", "WebSite"],
  "topIssues": ["Missing /llms-full.txt"],
  "recommendations": [
    "Publish a concise /llms.txt at the domain root listing your product summary, pricing, docs, and key pages in clean Markdown."
  ]
}
```

## Pricing (Pay-Per-Event)

- **Pay only per audited domain (`domain-audited`)** — zero monthly subscription.
- Built on pure native HTTP (`fetch`), so platform compute usage stays tiny even on 1,000+ domain agency batches.

## Ideal Use Cases

- **SEO / GEO Agencies**: Batch-audit 500 prospect domains in under 2 minutes to generate instant AI Readiness scorecards for outreach.
- **n8n / Make / Zapier Automations**: Enrich incoming CRM leads with their AI Search Readiness grade and missing `llms.txt` / schema gaps.
- **Claude / Cursor / ChatGPT MCP Agents**: Connect via Apify MCP Server so your AI assistant can audit any competitor or client domain on demand.

---

## Live 50-SaaS Benchmark & Companion Apify Actors

- **Hosted Cloud Runner (Apify Store):** [SEO & AI Readiness: `llms.txt`, AI Crawler & GEO/AEO Checker](https://apify.com/wei-devtools/ai-readiness-geo-auditor)
- **Live 50-SaaS Interactive Benchmark:** [2026 Top 50 SaaS & AI Websites `llms.txt` & GEO Readiness Study](https://headermock.dev/research/top-50-saas-llms-txt/)
- **Companion ATS Salary Benchmark (51 Companies, 10,718 Jobs):** [2026 AI & SaaS Hiring Benchmark](https://headermock.dev/research/ai-saas-salaries-2026/)
- **Free Client-Side DevTools Hub:** [HAR Sanitizer, Screenshot Redactor, cURL Parser, HeaderMock & ReelDock](https://headermock.dev/tools/)

### Companion Pure-HTTP Apify Store Actors (`wei-devtools`)

- **[Greenhouse, Lever & Ashby Jobs Scraper — Salaries & Remote](https://apify.com/wei-devtools/ats-jobs-api-scraper)** (`from $1.05 / 1,000 jobs`)
- **[Email, Social & Tech Stack Enricher: Website Contact Finder](https://apify.com/wei-devtools/website-contact-tech-enricher)** (`from $2.10 / 1,000 domains`)
- **[Bulk Email Verifier & Validator: MX, SPF, DMARC & Provider](https://apify.com/wei-devtools/bulk-email-verifier-mx)** (`from $0.70 / 1,000 emails`)
- **[Bulk URL Status, Redirect Chain & Broken Link Checker API](https://apify.com/wei-devtools/bulk-url-status-ssl-checker)** (`from $0.35 / 1,000 URLs`)
