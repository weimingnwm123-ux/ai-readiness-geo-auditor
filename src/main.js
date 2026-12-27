import { Actor } from 'apify';
import { auditUrl } from './auditor.js';

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
});
process.on('unhandledRejection', (err) => {
  console.error('Unhandled rejection:', err);
});

await Actor.init();

const input = (await Actor.getInput()) || {};
const rawUrls = Array.isArray(input.urls) ? input.urls : [];
const concurrency = Math.max(1, Math.min(25, Number(input.concurrency) || 8));
const timeoutMs = Math.max(2000, Math.min(30000, Number(input.timeoutMs) || 10000));
const checkLlmsFull = input.checkLlmsFull !== false;
const includeRawSnippets = Boolean(input.includeRawSnippets);

const urls = [...new Set(rawUrls.map((u) => String(u || '').trim()).filter(Boolean))];
if (urls.length === 0) {
  console.log('No URLs provided in input.urls. Exiting cleanly.');
  await Actor.exit();
}

const chargingManager = Actor.getChargingManager?.();
const isPayPerEvent = Boolean(chargingManager?.getPricingInfo?.()?.isPayPerEvent);
console.log(`Starting AI Readiness & GEO audit for ${urls.length} target(s) | concurrency=${concurrency} | PPE=${isPayPerEvent}`);

let cursor = 0;
let budgetReached = false;
let completed = 0;

async function worker() {
  while (!budgetReached) {
    const idx = cursor++;
    if (idx >= urls.length) break;
    const rawUrl = urls[idx];

    try {
      const result = await auditUrl(rawUrl, { timeoutMs, checkLlmsFull, includeRawSnippets });

      if (isPayPerEvent) {
        const chargeRes = await Actor.charge({ eventName: 'domain-audited', count: 1 });
        if (chargeRes?.chargedCount > 0) {
          await Actor.pushData(result);
          completed++;
        }
        if (chargeRes?.eventChargeLimitReached) {
          console.log('User maxTotalChargeUsd budget limit reached. Stopping remaining targets cleanly.');
          budgetReached = true;
          break;
        }
      } else {
        await Actor.pushData(result);
        completed++;
      }

      console.log(`[${completed}/${urls.length}] ${result.domain} -> ${result.aiReadinessScore}/100 (${result.grade}) | llms.txt=${result.llmsTxtExists} | bots=${result.aiBotsAllowedCount}/7`);
    } catch (err) {
      console.error(`Failed auditing "${rawUrl}":`, err?.message || err);
      await Actor.pushData({
        auditedAt: new Date().toISOString(),
        inputUrl: rawUrl,
        domain: rawUrl,
        httpStatus: 0,
        fetchError: String(err?.message || err),
        aiReadinessScore: 0,
        grade: 'F',
        topIssues: [`Invalid URL or audit error: ${err?.message || err}`],
      });
    }
  }
}

await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, () => worker()));

console.log(`Audit complete. Processed ${completed}/${urls.length} target(s).`);
await Actor.exit();
