import assert from 'node:assert/strict';
import { auditUrl, parseRobotsTxt } from '../src/auditor.js';

// 1. Unit test robots.txt AI bot parser
const sampleRobots = `
User-agent: *
Allow: /

User-agent: GPTBot
Disallow: /

User-agent: ClaudeBot
Disallow: /private/

Sitemap: https://example.com/sitemap.xml
`;
const parsed = parseRobotsTxt(sampleRobots);
assert.equal(parsed.botAccess.GPTBot, 'blocked', 'GPTBot should be blocked');
assert.equal(parsed.botAccess.ClaudeBot, 'partial', 'ClaudeBot should be partial');
assert.equal(parsed.botAccess['OAI-SearchBot'], 'allowed', 'OAI-SearchBot should inherit wildcard allow');
assert.deepEqual(parsed.sitemaps, ['https://example.com/sitemap.xml']);
console.log('[PASS] robots.txt AI crawler parser unit test');

// 2. Live E2E audit against real websites
const targets = ['https://headermock.dev/', 'https://headermock.dev/tools/har-sanitizer/', 'https://developers.cloudflare.com/', 'https://docs.anthropic.com/'];
const t0 = Date.now();
const results = await Promise.all(targets.map((u) => auditUrl(u, { timeoutMs: 12000, includeRawSnippets: true })));
const elapsed = Date.now() - t0;

for (const r of results) {
  console.log(
    `[RESULT] ${r.inputUrl} -> HTTP ${r.httpStatus} (err=${r.fetchError || 'none'}) | score=${r.aiReadinessScore}/100 (${r.grade}) | ttfb=${r.ttfbMs}ms | llms.txt=${r.llmsTxtExists} (${r.llmsTxt.estimatedTokens} tok) | bots=${r.aiBotsAllowedCount}/7 | schema=[${r.schemaTypes.join(',')}] | sitemap=${r.sitemap.exists}(${r.sitemap.urlCount}) | issues=${r.topIssues.length}`,
  );
  assert.equal(typeof r.aiReadinessScore, 'number');
  assert.ok(r.aiReadinessScore >= 0 && r.aiReadinessScore <= 100);
}
assert.equal(results[0].httpStatus, 200, 'headermock.dev should return HTTP 200');
assert.equal(results[1].httpStatus, 200, 'har-sanitizer should return HTTP 200');
assert.equal(results[2].httpStatus, 200, 'developers.cloudflare.com should return HTTP 200');
console.log(`\nALL TESTS PASSED in ${elapsed}ms total!`);
