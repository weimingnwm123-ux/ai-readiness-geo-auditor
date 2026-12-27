const AI_BOTS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'PerplexityBot',
  'Google-Extended',
  'Applebot-Extended',
];

const USER_AGENT = 'AIReadinessAuditor/1.0 (+https://headermock.dev/tools/)';

export function normalizeTarget(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) throw new Error('Empty URL');
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withProto);
  return {
    input: trimmed,
    targetUrl: parsed.toString(),
    origin: parsed.origin,
    domain: parsed.hostname.replace(/^www\./i, ''),
  };
}

async function readCappedText(res, maxBytes) {
  if (!res.body) return { text: '', totalBytes: 0, truncated: false };
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        if (received + value.byteLength > maxBytes) {
          const remain = maxBytes - received;
          if (remain > 0) chunks.push(value.subarray(0, remain));
          received += remain;
          truncated = true;
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(value);
        received += value.byteLength;
      }
    }
  } finally {
    reader.releaseLock?.();
  }
  const merged = Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
  return { text: merged.toString('utf8'), totalBytes: received, truncated };
}

async function safeFetch(url, timeoutMs, maxBytes = 512 * 1024) {
  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,text/plain,application/xml,text/markdown;q=0.9,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const contentLengthHeader = Number(res.headers.get('content-length') || 0);
    const { text, totalBytes, truncated } = await readCappedText(res, maxBytes);
    return {
      ok: res.ok,
      status: res.status,
      finalUrl: res.url,
      contentType: (res.headers.get('content-type') || '').toLowerCase(),
      contentLength: contentLengthHeader > 0 ? contentLengthHeader : totalBytes,
      truncated,
      ttfbMs: Date.now() - start,
      text,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      finalUrl: url,
      contentType: '',
      contentLength: 0,
      truncated: false,
      ttfbMs: Date.now() - start,
      text: '',
      error: err?.name === 'TimeoutError' ? `Timeout after ${timeoutMs}ms` : String(err?.message || err),
    };
  }
}

export function parseRobotsTxt(rawText) {
  const groups = [];
  const sitemaps = [];
  let currentAgents = [];
  let currentRules = [];

  const flush = () => {
    if (currentAgents.length > 0) {
      groups.push({ agents: currentAgents, rules: currentRules });
    }
    currentAgents = [];
    currentRules = [];
  };

  for (const rawLine of String(rawText || '').split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();

    if (key === 'user-agent') {
      if (currentRules.length > 0) flush();
      currentAgents.push(val.toLowerCase());
    } else if (key === 'allow' || key === 'disallow') {
      if (currentAgents.length > 0) {
        currentRules.push({ type: key, path: val });
      }
    } else if (key === 'sitemap' && val) {
      sitemaps.push(val);
    }
  }
  flush();

  function evaluateBot(botName) {
    const lc = botName.toLowerCase();
    const exact = groups.filter((g) => g.agents.includes(lc));
    const wildcard = groups.filter((g) => g.agents.includes('*'));
    const applicable = exact.length > 0 ? exact : wildcard;
    if (applicable.length === 0) return 'allowed';

    const rules = applicable.flatMap((g) => g.rules);
    const hasRootAllow = rules.some((r) => r.type === 'allow' && (r.path === '/' || r.path === '/*'));
    const hasRootDisallow = rules.some((r) => r.type === 'disallow' && (r.path === '/' || r.path === '/*'));
    const hasPartialDisallow = rules.some((r) => r.type === 'disallow' && r.path.length > 1);

    if (hasRootDisallow && !hasRootAllow) return 'blocked';
    if (hasPartialDisallow) return 'partial';
    return 'allowed';
  }

  const botAccess = {};
  for (const bot of AI_BOTS) {
    botAccess[bot] = evaluateBot(bot);
  }
  return { botAccess, sitemaps: [...new Set(sitemaps)] };
}

function isLikelyPlainTextOrMarkdown(res) {
  if (!res.ok || !res.text.trim()) return false;
  if (res.contentType.includes('text/html')) return false;
  const head = res.text.trim().slice(0, 200).toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) return false;
  return true;
}

function analyzeLlmsTxt(res, includeRawSnippets) {
  const exists = isLikelyPlainTextOrMarkdown(res);
  if (!exists) {
    return {
      exists: false,
      httpStatus: res.status,
      bytes: 0,
      estimatedTokens: 0,
      hasH1Title: false,
      hasSummaryBlockquote: false,
      linkCount: 0,
      specCompliant: false,
      ...(includeRawSnippets ? { snippet: null } : {}),
    };
  }
  const text = res.text.trim();
  const hasH1Title = /^#\s+\S+/m.test(text);
  const hasSummaryBlockquote = /^>\s+\S+/m.test(text);
  const links = text.match(/\[[^\]]+\]\(https?:\/\/[^)]+\)/g) || [];
  const bytes = res.contentLength > 0 ? res.contentLength : Buffer.byteLength(text, 'utf8');
  const estimatedTokens = Math.ceil(bytes / 4);
  return {
    exists: true,
    httpStatus: res.status,
    bytes,
    truncatedSample: Boolean(res.truncated),
    estimatedTokens,
    hasH1Title,
    hasSummaryBlockquote,
    linkCount: links.length,
    specCompliant: hasH1Title && links.length > 0,
    ...(includeRawSnippets ? { snippet: text.slice(0, 500) } : {}),
  };
}

function extractHtmlSignals(html) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';

  const metaVal = (attr, name) => {
    const re = new RegExp(`<meta[^>]*${attr}=["']${name}["'][^>]*content=["']([^"']*)["']|<meta[^>]*content=["']([^"']*)["'][^>]*${attr}=["']${name}["']`, 'i');
    const m = html.match(re);
    return (m && (m[1] || m[2]) || '').trim();
  };

  const description = metaVal('name', 'description');
  const ogTitle = metaVal('property', 'og:title');
  const ogDescription = metaVal('property', 'og:description');
  const ogImage = metaVal('property', 'og:image');
  const twitterCard = metaVal('name', 'twitter:card');

  const canonicalMatch = html.match(/<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']|<link[^>]*href=["']([^"']+)["'][^>]*rel=["']canonical["']/i);
  const canonical = (canonicalMatch && (canonicalMatch[1] || canonicalMatch[2]) || '').trim();

  const langMatch = html.match(/<html[^>]*\blang=["']([^"']+)["']/i);
  const lang = langMatch ? langMatch[1].trim() : '';

  const h1Matches = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)]
    .map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  // Extract JSON-LD blocks
  const jsonLdBlocks = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const schemaTypes = new Set();
  let jsonLdErrors = 0;

  const collectTypes = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(collectTypes); return; }
    if (typeof node['@type'] === 'string') schemaTypes.add(node['@type']);
    else if (Array.isArray(node['@type'])) node['@type'].forEach((t) => typeof t === 'string' && schemaTypes.add(t));
    if (Array.isArray(node['@graph'])) collectTypes(node['@graph']);
  };

  for (const m of jsonLdBlocks) {
    try {
      const parsed = JSON.parse(m[1].trim());
      collectTypes(parsed);
    } catch {
      jsonLdErrors++;
    }
  }

  // Visible text extraction (SSR readability check for non-JS AI crawlers)
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const wordCount = stripped ? stripped.split(/\s+/).length : 0;
  const htmlBytes = Buffer.byteLength(html, 'utf8');
  const textBytes = Buffer.byteLength(stripped, 'utf8');
  const textToHtmlRatio = htmlBytes > 0 ? Number((textBytes / htmlBytes).toFixed(4)) : 0;
  const likelyJsOnlyShell = wordCount < 45 && /id=["'](root|app|__next|__nuxt)["']/i.test(html);

  return {
    title,
    description,
    canonical,
    lang,
    h1Count: h1Matches.length,
    firstH1: h1Matches[0] || '',
    hasOpenGraph: Boolean(ogTitle && ogDescription),
    hasOgImage: Boolean(ogImage),
    hasTwitterCard: Boolean(twitterCard),
    jsonLdCount: jsonLdBlocks.length,
    jsonLdErrors,
    schemaTypes: [...schemaTypes],
    wordCount,
    estimatedPageTokens: Math.ceil(stripped.length / 4),
    htmlBytes,
    textToHtmlRatio,
    likelyJsOnlyShell,
  };
}

function analyzeSitemap(res) {
  if (!res.ok || !res.text) {
    return { exists: false, httpStatus: res.status, isXml: false, urlCount: 0, isIndex: false };
  }
  const t = res.text;
  const isIndex = /<sitemapindex\b/i.test(t);
  const isUrlset = /<urlset\b/i.test(t);
  const urlCount = isIndex
    ? (t.match(/<sitemap\b/gi) || []).length
    : (t.match(/<url\b/gi) || []).length;
  return {
    exists: isIndex || isUrlset,
    httpStatus: res.status,
    isXml: isIndex || isUrlset,
    isIndex,
    urlCount,
  };
}

function computeScore({ htmlRes, htmlSignals, robotsFound, botAccess, llmsTxt, llmsFull, sitemap }) {
  const issues = [];
  const recommendations = [];

  // 1. AI Crawler Access (/25)
  const botValues = Object.values(botAccess);
  const allowedCount = botValues.filter((v) => v !== 'blocked').length;
  const crawlersScore = Math.round((allowedCount / AI_BOTS.length) * 25);
  const blockedBots = Object.entries(botAccess).filter(([, v]) => v === 'blocked').map(([k]) => k);
  if (blockedBots.length > 0) {
    issues.push(`Blocked AI crawlers in robots.txt: ${blockedBots.join(', ')}`);
    recommendations.push(`Allow key AI search bots (especially OAI-SearchBot, PerplexityBot, ClaudeBot) in /robots.txt if you want citations in AI answers.`);
  }
  if (!robotsFound) {
    issues.push('No /robots.txt found (crawlers default to allow, but sitemap discovery is weaker)');
  }

  // 2. llms.txt Readiness (/20)
  let llmsScore = 0;
  if (llmsTxt.exists) {
    llmsScore += 12;
    if (llmsTxt.hasH1Title) llmsScore += 3;
    if (llmsTxt.linkCount > 0) llmsScore += 3;
    if (llmsTxt.hasSummaryBlockquote || llmsFull?.exists) llmsScore += 2;
  } else {
    issues.push('Missing /llms.txt file');
    recommendations.push('Publish a concise /llms.txt at the domain root listing your product summary, pricing, docs, and key pages in clean Markdown.');
  }

  // 3. Structured Data / JSON-LD (/20)
  let schemaScore = 0;
  if (htmlSignals.jsonLdCount > 0 && htmlSignals.schemaTypes.length > 0) {
    schemaScore += 14;
    if (htmlSignals.schemaTypes.length >= 2 || htmlSignals.schemaTypes.some((t) => /FAQPage|SoftwareApplication|Product|Organization|Article/i.test(t))) {
      schemaScore += 6;
    }
    if (htmlSignals.jsonLdErrors > 0) {
      schemaScore = Math.max(0, schemaScore - 5);
      issues.push(`${htmlSignals.jsonLdErrors} invalid JSON-LD script block(s) failed JSON.parse`);
    }
  } else {
    issues.push('No valid JSON-LD structured data found');
    recommendations.push('Add JSON-LD Schema.org markup (Organization, Product/SoftwareApplication, FAQPage) so LLMs extract exact facts and pricing.');
  }

  // 4. SSR Content & Readability (/20)
  let contentScore = 0;
  if (htmlRes.ok) {
    if (!htmlSignals.likelyJsOnlyShell) contentScore += 8;
    else {
      issues.push('Page appears to be a client-side JS shell with minimal SSR text (<45 words)');
      recommendations.push('Pre-render or SSR core copy so non-JS AI crawlers (GPTBot, ClaudeBot, PerplexityBot) can read your value proposition.');
    }
    if (htmlSignals.wordCount >= 150) contentScore += 6;
    else if (htmlSignals.wordCount >= 60) contentScore += 3;
    else issues.push(`Very low server-rendered word count (${htmlSignals.wordCount} words)`);

    if (htmlSignals.h1Count === 1) contentScore += 3;
    else if (htmlSignals.h1Count === 0) issues.push('Missing <h1> heading');
    else issues.push(`Multiple <h1> headings (${htmlSignals.h1Count})`);

    if (htmlSignals.title && htmlSignals.description) contentScore += 3;
    else issues.push('Missing <title> or <meta name="description">');
  } else {
    issues.push(`Target URL failed to load (HTTP ${htmlRes.status}${htmlRes.error ? `: ${htmlRes.error}` : ''})`);
  }

  // 5. Technical Discovery & Speed (/15)
  let techScore = 0;
  if (sitemap.exists) techScore += 5;
  else {
    issues.push('Missing or invalid XML /sitemap.xml');
    recommendations.push('Publish a valid /sitemap.xml and reference it in /robots.txt.');
  }
  if (htmlSignals.canonical) techScore += 3;
  else issues.push('Missing <link rel="canonical"> tag');
  if (htmlSignals.hasOpenGraph) techScore += 3;
  else issues.push('Incomplete OpenGraph tags (og:title / og:description)');
  if (htmlRes.finalUrl.startsWith('https://')) techScore += 2;
  if (htmlRes.ok && htmlRes.ttfbMs <= 1500) techScore += 2;
  else if (htmlRes.ok && htmlRes.ttfbMs > 2500) issues.push(`Slow TTFB (${htmlRes.ttfbMs}ms)`);

  const total = Math.max(0, Math.min(100, crawlersScore + llmsScore + schemaScore + contentScore + techScore));
  const grade =
    total >= 90 ? 'A+' :
    total >= 80 ? 'A' :
    total >= 70 ? 'B' :
    total >= 55 ? 'C' :
    total >= 40 ? 'D' : 'F';

  return {
    aiReadinessScore: total,
    grade,
    scoreBreakdown: {
      crawlers: crawlersScore,
      llmsTxt: llmsScore,
      structuredData: schemaScore,
      contentSignal: contentScore,
      technicalSeo: techScore,
    },
    aiBotsAllowedCount: allowedCount,
    blockedAiBots: blockedBots,
    topIssues: issues.slice(0, 5),
    allIssues: issues,
    recommendations,
  };
}

export async function auditUrl(rawUrl, options = {}) {
  const timeoutMs = options.timeoutMs || 10000;
  const checkLlmsFull = options.checkLlmsFull !== false;
  const includeRawSnippets = Boolean(options.includeRawSnippets);
  const target = normalizeTarget(rawUrl);

  const [htmlRes, robotsRes, llmsRes, llmsFullRes] = await Promise.all([
    safeFetch(target.targetUrl, timeoutMs, 512 * 1024),
    safeFetch(`${target.origin}/robots.txt`, timeoutMs, 128 * 1024),
    safeFetch(`${target.origin}/llms.txt`, timeoutMs, 256 * 1024),
    checkLlmsFull ? safeFetch(`${target.origin}/llms-full.txt`, timeoutMs, 64 * 1024) : Promise.resolve(null),
  ]);

  const robotsFound = isLikelyPlainTextOrMarkdown(robotsRes);
  const robots = robotsFound
    ? parseRobotsTxt(robotsRes.text)
    : { botAccess: Object.fromEntries(AI_BOTS.map((b) => [b, 'allowed'])), sitemaps: [] };

  const sitemapTarget = robots.sitemaps[0] || `${target.origin}/sitemap.xml`;
  const sitemapRes = await safeFetch(sitemapTarget, timeoutMs, 512 * 1024);
  const sitemap = analyzeSitemap(sitemapRes);

  const htmlSignals = htmlRes.ok ? extractHtmlSignals(htmlRes.text) : extractHtmlSignals('');
  const llmsTxt = analyzeLlmsTxt(llmsRes, includeRawSnippets);
  const llmsFull = llmsFullRes ? analyzeLlmsTxt(llmsFullRes, false) : null;

  const scoring = computeScore({
    htmlRes,
    htmlSignals,
    robotsFound,
    botAccess: robots.botAccess,
    llmsTxt,
    llmsFull,
    sitemap,
  });

  return {
    auditedAt: new Date().toISOString(),
    inputUrl: target.input,
    finalUrl: htmlRes.finalUrl,
    domain: target.domain,
    httpStatus: htmlRes.status,
    fetchError: htmlRes.error,
    ttfbMs: htmlRes.ttfbMs,
    httpsEnforced: htmlRes.finalUrl.startsWith('https://'),
    aiReadinessScore: scoring.aiReadinessScore,
    grade: scoring.grade,
    scoreBreakdown: scoring.scoreBreakdown,
    aiBotsAllowedCount: scoring.aiBotsAllowedCount,
    blockedAiBots: scoring.blockedAiBots,
    aiCrawlerAccess: robots.botAccess,
    robotsTxtFound: robotsFound,
    llmsTxtExists: llmsTxt.exists,
    llmsTxt,
    ...(llmsFull ? { llmsFullTxt: llmsFull } : {}),
    sitemapUrlChecked: sitemapTarget,
    sitemap,
    schemaTypes: htmlSignals.schemaTypes,
    htmlSignals,
    topIssues: scoring.topIssues,
    allIssues: scoring.allIssues,
    recommendations: scoring.recommendations,
  };
}
