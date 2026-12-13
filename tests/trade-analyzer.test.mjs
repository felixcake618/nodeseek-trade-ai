import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const api = require('../nodeseek-trade-ai.user.js');

const FX = {
  CNY: 1,
  USD: 6.692,
  USDT: 6.692,
  EUR: 7.2189,
  CAD: 4.6556,
};

test('resolveChatCompletionsUrl handles a relay, DeepSeek official, OpenAI /v1, and full URLs', () => {
  assert.equal(api.resolveChatCompletionsUrl('https://relay.example.com/v1'), 'https://relay.example.com/v1/chat/completions');
  assert.equal(api.resolveChatCompletionsUrl('https://api.deepseek.com'), 'https://api.deepseek.com/chat/completions');
  assert.equal(api.resolveChatCompletionsUrl('https://api.openai.com/v1'), 'https://api.openai.com/v1/chat/completions');
  assert.equal(
    api.resolveChatCompletionsUrl('https://relay.example.com/custom/v1/chat/completions'),
    'https://relay.example.com/custom/v1/chat/completions'
  );
});

test('extractCatalogQueries extracts model codes, known vendors, and fallback brand/series tokens', () => {
  assert.deepEqual(
    api.extractCatalogQueries('【出】溢价1399出DMIT LAX.AN4.EB.CORONA（价格战太厉害，降价）'),
    ['LAX.AN4.EB.CORONA', 'DMIT']
  );
  assert.deepEqual(
    api.extractCatalogQueries('(卖家委托)溢价240出vmiss的TRI年付45CAD'),
    ['VMISS', 'TRI']
  );
  assert.deepEqual(
    api.extractCatalogQueries('【出】+1500出 GoMami HKG Pulse 33刀'),
    ['GoMami', 'Pulse']
  );
  assert.deepEqual(
    api.extractCatalogQueries('【收】PPFlight LIFT S3或者S3+', '带价pm'),
    ['PPFlight', 'LIFT']
  );
  assert.deepEqual(
    api.extractCatalogQueries('出vps.town VDS 标准型 HKG-A3 4c12g120G'),
    ['vps.town', 'HKG-A3'].slice(0, 2)
  );
});

test('resolveSearchEndpointUrl derives LiteLLM web-search endpoint cleanly', () => {
  assert.equal(api.resolveSearchEndpointUrl('https://relay.example.com/v1'), 'https://relay.example.com/v1/search/web-search');
  assert.equal(api.resolveSearchEndpointUrl('https://relay.example.com'), 'https://relay.example.com/v1/search/web-search');
  assert.equal(
    api.resolveSearchEndpointUrl('https://relay.example.com/v1/chat/completions'),
    'https://relay.example.com/v1/search/web-search'
  );
  assert.equal(api.cleanSearchQuery('PPFlight LIFT S3 套餐 配置'), 'PPFlight LIFT S3');
  assert.equal(api.cleanSearchQuery('PPFlight LIFT S3+ 套餐 配置 价格'), 'PPFlight LIFT S3+');
  assert.equal(api.cleanSearchQuery('VPS.Town HKG-A3 硬盘 介质 配置'), 'VPS.Town HKG-A3');
  assert.equal(api.cleanSearchQuery('SpartanHost 西雅图 E5 24'), 'SpartanHost 西雅图 E5 24');
});

test('computeEscrowFee applies 5% with ¥3 floor and stays hidden when not mentioned', () => {
  assert.equal(api.computeEscrowFee({ mentioned: false }, 1000), null);
  assert.equal(api.computeEscrowFee(null, 1000), null);

  // ¥1741.39 * 5% = ¥87.07
  const big = api.computeEscrowFee({ mentioned: true, fee_payer: 'buyer' }, 1741.39);
  assert.equal(big.feeCny, 87.07);
  assert.match(big.label, /87\.07.*买家付/);

  // ¥40 * 5% = ¥2 -> floored to ¥3 minimum
  const small = api.computeEscrowFee({ mentioned: true, fee_payer: 'unknown' }, 40);
  assert.equal(small.feeCny, 3);
  assert.match(small.label, /¥3/);

  // Seller pays escrow
  const sellerPays = api.computeEscrowFee({ mentioned: true, fee_payer: 'seller' }, 200);
  assert.equal(sellerPays.feeCny, 10);
  assert.match(sellerPays.label, /包中介/);
});

test('buildChatPayload uses disabled thinking by default and protects token budget in thinking mode', () => {
  const fastPayload = api.buildChatPayload({
    config: { ...api.DEFAULT_CONFIG },
    systemPrompt: 'sys',
    userText: 'hello',
    images: [{ url: 'data:image/webp;base64,AAAA' }],
  });
  assert.equal(fastPayload.model, 'deepseek-flash');
  assert.deepEqual(fastPayload.thinking, { type: 'disabled' });
  assert.equal(fastPayload.temperature, 0.1);
  assert.equal(Array.isArray(fastPayload.messages[1].content), true);

  const thinkPayload = api.buildChatPayload({
    config: { ...api.DEFAULT_CONFIG, thinkingMode: 'low', maxTokens: 4096 },
    systemPrompt: 'sys',
    userText: 'hello',
    images: [],
  });
  assert.deepEqual(thinkPayload.thinking, { type: 'enabled' });
  assert.equal(thinkPayload.reasoning_effort, 'low');
  assert.equal(thinkPayload.max_tokens >= 12288, true);
});

test('evaluateTradeAnalysis computes DMIT CORONA with escrow, annual RMB renewal, and hides missing fields', () => {
  const extracted = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    transfer_method: 'NS邮箱Push',
    escrow: { mentioned: true, fee_payer: 'buyer' },
    deals: [
      {
        title: 'DMIT LAX.AN4.EB.CORONA',
        pricing: { price_mode: 'residual_plus_premium', amount: 1399, currency: 'CNY' },
        servers: [
          {
            label: 'DMIT LAX.AN4.EB.CORONA',
            provider: 'DMIT',
            region: '美国洛杉矶',
            specs: {
              cpu: '1C EPYC 9654',
              memory: '1G',
              disk: '20G NVMe SSD',
              bandwidth: '1Gbps',
              traffic: '2T/月 双向',
              route: '三网优化 (电信/联通9929 · 移动CMIN2)',
              ip_info: '1 IPv4 + /64 IPv6',
              ip_quality: '未提及', // should be stripped to null!
            },
            billing: {
              price_source: 'post', renew_price: 49.8,
              currency: 'USD',
              cycle: 'annual',
              cycle_days: 365,
              expire_date: '2027-12-23',
              invoice_status: 'paid',
            },
          },
        ],
      },
    ],
  };

  const res = api.evaluateTradeAnalysis(extracted, '2026-12-13', FX);
  const d = res.deals[0];
  assert.equal(d.computed.residualCny, 342.39);
  assert.equal(d.computed.premiumCny, 1399);
  assert.equal(d.computed.askingTotalCny, 1741.39);
  assert.equal(d.computed.renewDisplay.cycleLabel, '年付');
  assert.equal(d.computed.renewDisplay.cny, 333.26);
  assert.equal(d.computed.escrow.feeCny, 87.07);
  assert.equal(d.servers[0].specs.ipQuality, null);
  assert.equal(d.servers[0].specs.bandwidth, '1Gbps');
  assert.equal(d.servers[0].specs.route, '三网优化 (电信/联通9929 · 移动CMIN2)');
});

test('evaluateTradeAnalysis computes bundled Raksmart post without escrow when not mentioned', () => {
  const extracted = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'sold',
    transfer_method: 'NS邮箱Push',
    escrow: { mentioned: false },
    deals: [
      {
        title: '第一组',
        is_bundled: true,
        pricing: { price_mode: 'total', amount: 50, currency: 'CNY' },
        servers: [
          {
            label: 'Raksmart CN2',
            specs: { cpu: '2C', memory: '2G', disk: '50G', bandwidth: '1G', traffic: '1T/月', route: '电信 CN2' },
            billing: { price_source: 'post', renew_price: 3.99, currency: 'USD', cycle: 'monthly', cycle_days: 30, expire_date: '2026-12-16', invoice_status: 'unpaid' },
          },
          {
            label: 'Raksmart NTT ISP',
            specs: { traffic: '3T/月', ip_quality: '原生家宽 · 极低风险 (AS2914)' },
            billing: { price_source: 'post', renew_price: 2.07, currency: 'USD', cycle: 'monthly', cycle_days: 30, expire_date: '2026-12-17', invoice_status: 'unpaid' },
          },
        ],
      },
    ],
  };

  const res = api.evaluateTradeAnalysis(extracted, '2026-12-13', FX);
  const d = res.deals[0];
  assert.equal(d.computed.residualCny, 4.52);
  assert.equal(d.computed.premiumCny, 45.48);
  assert.equal(d.computed.renewDisplay.cycleLabel, '月付');
  assert.equal(d.computed.renewDisplay.cny, 40.55);
  assert.equal(d.servers[0].pitfalls.includes('账单未付款'), true);
  assert.equal(d.servers[1].pitfalls.includes('账单未付款'), true);
  assert.equal(d.computed.escrow, null);
});

test('evaluateTradeAnalysis handles buy posts with multiple alternative candidate machines without summing renewals', () => {
  const extracted = {
    is_trade_post: true,
    trade_type: 'buy',
    trade_status: 'active',
    escrow: { mentioned: false },
    deals: [
      {
        title: '求购候选',
        is_bundled: false,
        is_alternatives: true,
        pricing: { price_mode: 'negotiable', raw_price_text: '带价PM' },
        servers: [
          {
            label: 'PPFlight LIFT S3',
            provider: 'PPFlight',
            region: '美国洛杉矶',
            specs: { cpu: '1C', memory: '768M', disk: '10G NVMe SSD', bandwidth: '300Mbps', traffic: '500G/月 双向', route: '三网优化 (CN2 GIA/9929/CMIN2)' },
            billing: { renew_price: 6, currency: 'USD', cycle: 'monthly', cycle_days: 30 },
          },
          {
            label: 'PPFlight LIFT S3+',
            provider: 'PPFlight',
            region: '美国洛杉矶',
            specs: { cpu: '1C', memory: '1G', route: '三网优化 (CN2 GIA/9929/CMIN2)' },
            billing: { renew_price: 8.29, currency: 'USD', cycle: 'monthly', cycle_days: 30 },
          },
        ],
      },
    ],
  };
  const res = api.evaluateTradeAnalysis(extracted, '2026-12-13', FX);
  assert.equal(res.tradeType, 'buy');
  assert.equal(res.tradeTypeLabel, '收');
  const d = res.deals[0];
  assert.equal(d.computed.isAlternatives, true);
  assert.equal(d.computed.isBundled, false);
  assert.equal(d.computed.renewDisplay, null); // should not sum alternative plans
  assert.equal(d.servers[0].computed.renewPriceCny, 40.15);
  assert.equal(d.servers[1].computed.renewPriceCny, 55.48);
});

test('extractReportUrls detects NQ and TQ links and compactors strip decoration cleanly', () => {
  const urls = api.extractReportUrls(
    '看报告 https://nodequality.com/r/ExampleNodeQualityReport00000001 以及 TQ https://tcpquality.ibsgss.uk/r/ExampleTQ1',
    [
      'https://nodequality.com/r/ExampleNodeQualityReport00000001',
      'https://www.nodeseek.com/jump?to=https%3A%2F%2Fnodequality.com%2Fr%2FExampleNodeQualityReport00000002',
    ]
  );
  assert.equal(urls.nq.length, 2);
  assert.equal(urls.nq[0].token, 'ExampleNodeQualityReport00000001');
  assert.equal(urls.nq[1].token, 'ExampleNodeQualityReport00000002');
  assert.equal(urls.tq.length, 1);
  assert.equal(urls.tq[0].token, 'ExampleTQ1');

  const nqCompact = api.compactNqReportText('##########\nbash <(curl -sL https://run.NodeQuality.com)\nCPU： Intel Xeon Platinum 8173M\n');
  assert.equal(nqCompact, 'CPU： Intel Xeon Platinum 8173M');

  const tqCompact = api.compactTqHtmlReport('<html><style>body{color:red}</style><body><div>AS152992 电信 163 248ms</div></body></html>');
  assert.match(tqCompact, /AS152992 电信 163 248ms/);
});

test('getSpecHighlightKind highlights strong CPUs, optimized routes, and IP quality risks accurately', () => {
  assert.equal(api.getSpecHighlightKind('CPU', '2C Ryzen 9 9950X'), 'good');
  assert.equal(api.getSpecHighlightKind('CPU', '1C Ryzen 9 5950X'), 'good');
  assert.equal(api.getSpecHighlightKind('CPU', '8C Xeon Platinum 8173M'), 'good');
  assert.equal(api.getSpecHighlightKind('CPU', '1C E5-2680v4'), null);
  assert.equal(api.getSpecHighlightKind('线路', '三网优化 (电信CN2 · 联通9929 · 移动CMIN2)'), 'route');
  assert.equal(api.getSpecHighlightKind('线路', '三网回程 AS4837 优化'), 'route');
  assert.equal(api.getSpecHighlightKind('线路', '三网回程联通 AS4837'), 'route');
  assert.equal(api.getSpecHighlightKind('线路', '联通9929优化（电信去程绕路）'), 'route');
  assert.equal(api.getSpecHighlightKind('线路', '三网回程9929（电信/移动跨网）'), 'route');
  assert.equal(api.getSpecHighlightKind('线路', '三网绕路'), 'warn');
  assert.equal(api.getSpecHighlightKind('线路', '普通国际直连'), null);
  assert.equal(api.getSpecHighlightKind('线路', '美国AT&T商业宽带原生IP（无中国大陆优化）'), null);
  assert.equal(api.getSpecHighlightKind('IP质量', 'IP送中'), 'warn');
  assert.equal(api.getSpecHighlightKind('IP质量', '要求IP未被墙'), null);
  assert.equal(api.getSpecHighlightKind('IP质量', '未送中 · 无黑名单'), null);
  assert.equal(api.getSpecHighlightKind('IP质量', '广播IP · 极低风险'), null);
  assert.equal(api.getSpecHighlightKind('IP质量', '原生家宽 · 极低风险'), 'good');
});

test('evaluateTradeAnalysis separates multi-machine sell deals with per-machine sold status and pitfalls', () => {
  const extracted = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    pitfalls: ['低等级楼主(需走中介)'],
    escrow: { mentioned: true, fee_payer: 'unknown' },
    deals: [
      {
        title: '斯巴达西雅图 E5 闪购',
        status: 'active',
        pricing: { price_mode: 'negotiable', raw_price_text: '未明盘' },
        servers: [
          {
            label: 'SpartanHost 西雅图 E5',
            provider: 'SpartanHost',
            region: '美国西雅图',
            pitfalls: ['老旧E5'],
            specs: { cpu: '1C E5', memory: '1G', route: '三网4837优化' },
            billing: { renew_price: 24, currency: 'USD', cycle: 'annual', cycle_days: 365 },
          },
        ],
      },
      {
        title: '斯巴达西雅图 5950X 闪购',
        status: 'sold',
        pricing: { price_mode: 'negotiable', raw_price_text: '已出' },
        servers: [
          {
            label: 'SpartanHost 西雅图 5950X',
            provider: 'SpartanHost',
            region: '美国西雅图',
            specs: { cpu: '1C Ryzen 9 5950X', memory: '1G', disk: '20G NVMe SSD', route: '三网4837优化' },
            billing: { renew_price: 31.59, currency: 'USD', cycle: 'annual', cycle_days: 365 },
          },
        ],
      },
    ],
  };

  const res = api.evaluateTradeAnalysis(extracted, '2026-12-13', FX);
  assert.equal(res.deals.length, 2);
  assert.deepEqual(res.pitfalls, ['低等级楼主(需走中介)']);
  assert.equal(res.deals[0].status, 'active');
  assert.equal(res.deals[0].servers[0].pitfalls.includes('老旧E5'), true);
  assert.equal(res.deals[0].computed.renewDisplay.cny, 160.61);
  assert.equal(res.deals[1].status, 'sold');
  assert.equal(res.deals[1].computed.renewDisplay.cny, 211.4);

  // Deterministic siteNotice injection + deduplication + filter non-pitfall noise
  const withoutModelPitfall = {
    ...extracted,
    pitfalls: ['接受合理溢价', '买家出中介费', '溢价100元', '卖家委托代出', '暂不出', 'Push费5CAD', '老旧E5'],
  };
  const resWithNotice = api.evaluateTradeAnalysis(
    withoutModelPitfall,
    '2026-12-13',
    FX,
    '『温馨提醒』检测到楼主用户等级在lv1以下，交易需要通过中介，禁止发起拼车'
  );
  assert.deepEqual(resWithNotice.pitfalls, ['低等级楼主(需走中介)', '老旧E5']);
  // Server pitfall already present in top-level pitfalls should be deduplicated
  assert.equal(resWithNotice.deals[0].servers[0].pitfalls.includes('老旧E5'), false);
});

test('evaluateTradeAnalysis computes custom cycle_days (e.g. 45-day Ciallo) accurately even if cycle says monthly', () => {
  const extracted = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    deals: [
      {
        pricing: { price_mode: 'total', amount: 50.51, currency: 'CNY' },
        servers: [
          {
            label: 'Ciallo DE9929',
            billing: { price_source: 'post', renew_price: 24.94, currency: 'CNY', cycle: 'monthly', cycle_days: 45, expire_date: '2027-01-19', invoice_status: 'paid' },
          },
        ],
      },
    ],
  };
  const res = api.evaluateTradeAnalysis(extracted, '2026-12-13', FX);
  const d = res.deals[0];
  assert.equal(d.computed.residualCny, 20.51);
  assert.equal(d.computed.askingTotalCny, 50.51);
  assert.equal(d.computed.premiumCny, 30);
  assert.equal(d.computed.renewDisplay.cycleLabel, '45天付');
});

test('evaluateTradeAnalysis refuses misleading premium on bundled deal with partial unknown residual', () => {
  const extracted = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    deals: [
      {
        title: '双机打包',
        is_bundled: true,
        pricing: { price_mode: 'total', amount: 50, currency: 'CNY' },
        servers: [
          {
            label: 'Machine A',
            billing: { price_source: 'post', renew_price: 24.94, currency: 'CNY', cycle: 'unknown', cycle_days: 45, expire_date: '2027-01-19', invoice_status: 'paid' },
          },
          {
            label: 'Machine B (missing expiry)',
            billing: { renew_price: null, currency: 'USD', cycle: 'unknown', expire_date: null, invoice_status: 'unknown' },
          },
        ],
      },
    ],
  };
  const res = api.evaluateTradeAnalysis(extracted, '2026-12-13', FX);
  const d = res.deals[0];
  assert.equal(d.computed.askingTotalCny, 50);
  assert.equal(d.computed.residualCny, null);
  assert.equal(d.computed.partialResidualCny, 20.51);
  assert.equal(d.computed.residualKnownCount, 1);
  assert.equal(d.computed.residualTotalCount, 2);
  assert.equal(d.computed.premiumCny, null);
  assert.equal(d.computed.premiumPending, true);
});

test('evaluateTradeAnalysis does not sum alternative candidate residuals into askingTotalCny and computes per-candidate budget', () => {
  const extracted = {
    is_trade_post: true,
    trade_type: 'buy',
    trade_status: 'active',
    deals: [
      {
        title: '二选一求购',
        is_bundled: false,
        is_alternatives: true,
        pricing: { price_mode: 'residual_plus_premium', amount: 10, currency: 'CNY', raw_price_text: '任意一台，溢价 ¥10' },
        servers: [
          {
            label: '候选机器 A',
            billing: { price_source: 'post', renew_price: 24.94, currency: 'CNY', cycle: 'unknown', cycle_days: 45, expire_date: '2027-01-19', invoice_status: 'paid' },
          },
          {
            label: '候选机器 B',
            billing: { price_source: 'post', renew_price: 24.94, currency: 'CNY', cycle: 'unknown', cycle_days: 45, expire_date: '2027-01-19', invoice_status: 'paid' },
          },
        ],
      },
    ],
  };
  const res = api.evaluateTradeAnalysis(extracted, '2026-12-13', FX);
  const d = res.deals[0];
  assert.equal(d.computed.residualCny, null);
  assert.equal(d.computed.askingTotalCny, null); // MUST NOT sum 20.51 + 20.51 + 10 = 51.02
  assert.equal(d.computed.premiumCny, 10);
  assert.equal(d.servers[0].computed.residualCny, 20.51);
  assert.equal(d.servers[0].computed.estimatedBudgetCny, 30.51);
  assert.equal(d.servers[1].computed.residualCny, 20.51);
  assert.equal(d.servers[1].computed.estimatedBudgetCny, 30.51);
});

test('userscript enforces closed Shadow DOM, never prefills API key into DOM, and preserves unsaved form during test-conn', () => {
  const src = fs.readFileSync(new URL('../nodeseek-trade-ai.user.js', import.meta.url), 'utf8');
  assert.match(src, /attachShadow\(\{\s*mode:\s*'closed'\s*\}\)/);
  assert.doesNotMatch(src, /attachShadow\(\{\s*mode:\s*'open'\s*\}\)/);
  assert.doesNotMatch(src, /id="cfg-api-key"[^>]*value="\$\{escapeHtml\(cfg\.apiKey\)\}"/);
  const testConnBlock = src.slice(src.indexOf("querySelector('#nsta-test-conn')"), src.indexOf('return {\n      mount,'));
  assert.doesNotMatch(testConnBlock, /\brender\(\)/);
  assert.match(testConnBlock, /updateTestStatusInPlace/);
});

test('evaluateTradeAnalysis supports remaining_days without expire_date, trading status, and merges single-server pitfalls into one row', () => {
  const extracted = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'trading',
    pitfalls: ['需先续费才能转移'],
    deals: [
      {
        pricing: { price_mode: 'total', amount: 158, currency: 'CNY' },
        servers: [
          {
            label: '干杯云 AT&T 六号线',
            pitfalls: ['不能改月付', '硬盘介质不明'],
            billing: { price_source: 'post', renew_price: 138, currency: 'CNY', cycle: 'monthly', remaining_days: 26, expire_date: null, invoice_status: 'paid' },
          },
        ],
      },
    ],
  };
  const res = api.evaluateTradeAnalysis(extracted, '2026-12-13', FX);
  assert.equal(res.tradeStatus, 'trading');
  assert.equal(res.deals[0].computed.residualCny, 119.6);
  assert.equal(res.deals[0].computed.premiumCny, 38.4);
  assert.deepEqual(res.pitfalls, ['需先续费才能转移', '不能改月付']);
  assert.deepEqual(res.deals[0].servers[0].pitfalls, []);
});

test('formatTransferDisplay formats included, buyer_pays (known & unknown amount), and plain transfer methods cleanly', () => {
  assert.equal(api.formatTransferDisplay('官方Push', 'unknown', null, null, null), '官方Push');
  assert.equal(api.formatTransferDisplay('官方Push', 'included', null, null, null), '官方Push（包Push）');
  assert.equal(api.formatTransferDisplay(null, 'included', null, null, null), '官方Push（包Push）');
  assert.equal(api.formatTransferDisplay('官方Push', 'buyer_pays', null, null, null), '官方Push（不包Push）');
  assert.equal(api.formatTransferDisplay(null, 'buyer_pays', null, null, null), '官方Push（不包Push）');
  assert.equal(api.formatTransferDisplay('官方Push', 'buyer_pays', 5, 'CAD', 23.28), '官方Push（不包Push · CA$5 ≈¥23.28）');
  assert.equal(api.formatTransferDisplay('官方Push', 'unknown', 5, 'USD', 33.46), '官方Push（不包Push · $5 ≈¥33.46）');
  assert.equal(api.formatTransferDisplay('官方Push', 'buyer_pays', 10, 'CNY', 10), '官方Push（不包Push · ¥10）');
  assert.equal(api.formatTransferDisplay('官方Push(包Push)', 'included', null, null, null), '官方Push（包Push）');
  assert.equal(api.formatTransferDisplay(null, 'unknown', null, null, null), null);
});

test('evaluateTradeAnalysis refuses residual/total derivation from catalog/web reference prices and emits provenance labels', () => {
  const extracted = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    deals: [
      {
        pricing: { price_mode: 'residual_only', raw_price_text: '剩余价值出' },
        servers: [
          {
            label: 'OVHcloud IE区 BHS VPS-2',
            spec_source: 'catalog',
            billing: {
              renew_price: 8.5,
              currency: 'USD',
              price_source: 'catalog',
              cycle: 'monthly',
              expire_date: '2026-12-30',
              invoice_status: 'paid',
            },
          },
        ],
      },
    ],
  };
  const res = api.evaluateTradeAnalysis(extracted, '2026-12-13', FX, '', { reportTypes: ['NQ'] });
  const d = res.deals[0];
  assert.equal(d.servers[0].computed.isReferencePrice, true);
  assert.equal(d.servers[0].computed.residualCny, null);
  assert.equal(d.computed.residualCny, null);
  assert.equal(d.computed.askingTotalCny, null);
  assert.equal(d.computed.renewDisplay.cycleLabel, '参考月付');
  assert.equal(d.computed.renewDisplay.isReference, true);
  assert.deepEqual(res.sourceLabels, ['实测:NQ', '参考:机型库']);
});

test('evaluateTradeAnalysis surfaces stated_premium discrepancy >= ¥5 and supports price ranges + mixed sell/buy deals', () => {
  const extracted = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    deals: [
      {
        title: 'DMIT TINY 出售',
        trade_type: 'sell',
        pricing: { price_mode: 'total', amount: 260, currency: 'CNY', stated_premium: 160, stated_premium_currency: 'CNY' },
        servers: [
          {
            label: 'DMIT LAX.Pro.TINY',
            billing: { renew_price: 10.9, currency: 'USD', price_source: 'post', cycle: 'monthly', expire_date: '2027-01-09', invoice_status: 'paid' },
          },
        ],
      },
      {
        title: '求购 Datawave 区间溢价',
        trade_type: 'buy',
        pricing: { price_mode: 'residual_plus_premium', amount: 50, amount_max: 80, currency: 'CNY' },
        servers: [{ label: 'Datawave US Premium' }],
      },
      {
        title: '求购 Gullo 1刀',
        trade_type: 'buy',
        pricing: { price_mode: 'total', amount: 30, amount_max: 40, currency: 'CNY' },
        servers: [{ label: 'Gullo 1刀/年' }],
      },
    ],
  };
  const res = api.evaluateTradeAnalysis(extracted, '2026-12-13', FX);
  assert.equal(res.hasMixedTradeTypes, true);
  assert.equal(res.deals[0].tradeType, 'sell');
  assert.equal(res.deals[0].computed.premiumCny, 196.47); // 27 days remaining in the Dec 9 – Jan 9 billing month
  assert.equal(res.deals[0].computed.statedPremiumDiffCny, 160);
  assert.equal(res.deals[1].tradeType, 'buy');
  assert.equal(res.deals[1].computed.premiumCny, 50);
  assert.equal(res.deals[1].computed.premiumMaxCny, 80);
  assert.equal(res.deals[2].tradeType, 'buy');
  assert.equal(res.deals[2].computed.askingTotalCny, 30);
  assert.equal(res.deals[2].computed.askingTotalMaxCny, 40);
});

test('evaluateTradeAnalysis separates standalone accountBalanceCny for machine+balance, pure discounted balance, and incomplete machine+balance', () => {
  // 1. VMISS machine + CA$50 balance sold at discount
  const withMachine = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    deals: [
      {
        account_balance: 50,
        account_balance_currency: 'CAD',
        pricing: { price_mode: 'total', amount: 280, currency: 'CNY' },
        servers: [
          {
            label: 'VMISS US.LA.TRI.Basic',
            specs: { cpu: '1C', memory: '1G' },
            billing: { renew_price: 45, currency: 'CAD', price_source: 'post', cycle: 'annual', cycle_days: 365, expire_date: '2027-06-13', invoice_status: 'paid' },
          },
        ],
      },
    ],
  };
  const r1 = api.evaluateTradeAnalysis(withMachine, '2026-12-13', FX);
  const d1 = r1.deals[0].computed;
  assert.equal(d1.machineResidualCny, 104.46); // 45 * (182/365) * 4.6556 = 104.46
  assert.equal(d1.accountBalanceCny, 232.78); // 50 * 4.6556 = 232.78
  assert.equal(d1.residualCny, 337.24);
  assert.equal(d1.premiumCny, -57.24);

  // 2. Pure balance account at 8-fold discount (8折出 100 CAD 余额号)
  const pureBalance = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    deals: [
      {
        account_balance: 100,
        account_balance_currency: 'CAD',
        pricing: { price_mode: 'residual_discount_rate', discount_rate: 0.8 },
        servers: [{ label: 'VMISS 余额账号', provider: 'VMISS', billing: { renew_price: null } }],
      },
    ],
  };
  const r2 = api.evaluateTradeAnalysis(pureBalance, '2026-12-13', FX);
  const d2 = r2.deals[0].computed;
  assert.equal(d2.machineResidualCny, null);
  assert.equal(d2.accountBalanceCny, 465.56);
  assert.equal(d2.askingTotalCny, 372.45);
  assert.equal(d2.premiumCny, -93.11);
  assert.equal(d2.discountRateLabel, '8折');

  // 3. Machine with unknown residual + balance MUST NOT fabricate premium from balance alone
  const unknownMachineWithBalance = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    deals: [
      {
        account_balance: 50,
        account_balance_currency: 'CAD',
        pricing: { price_mode: 'total', amount: 280, currency: 'CNY' },
        servers: [{ label: 'VMISS Basic', specs: { cpu: '1C', memory: '1G' }, billing: { renew_price: null } }],
      },
    ],
  };
  const r3 = api.evaluateTradeAnalysis(unknownMachineWithBalance, '2026-12-13', FX);
  const d3 = r3.deals[0].computed;
  assert.equal(d3.machineResidualCny, null);
  assert.equal(d3.accountBalanceCny, 232.78);
  assert.equal(d3.premiumCny, null);
  assert.equal(d3.premiumPending, true);
});

test('evaluateTradeAnalysis treats pay-as-you-go (e.g. Hytron) account balance as the sole remaining value without double-counting', () => {
  // Explicit billing_model: 'payg'
  const explicitPayg = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'sold',
    deals: [
      {
        account_balance: 2.02,
        account_balance_currency: 'USD',
        pricing: { price_mode: 'total', amount: 20, currency: 'CNY' },
        servers: [
          {
            label: 'Hytron 2C 1.5G',
            billing: { price_source: 'post', renew_price: 1.24, currency: 'USD', billing_model: 'payg', cycle: 'monthly', remaining_days: 49 },
          },
        ],
      },
    ],
  };
  const r1 = api.evaluateTradeAnalysis(explicitPayg, '2026-12-13', FX);
  const d1 = r1.deals[0].computed;
  assert.equal(d1.isPaygDeal, true);
  assert.equal(d1.machineResidualCny, null); // MUST NOT double-count 49-day runway
  assert.equal(d1.accountBalanceCny, 13.52); // 2.02 * 6.692
  assert.equal(d1.residualCny, 13.52);
  assert.equal(d1.premiumCny, 6.48); // ¥20 - ¥13.52 = +¥6.48 (premium, NOT -¥7.09 discount!)
  assert.equal(d1.paygRunwayDays, 49);
  assert.equal(d1.renewDisplay.cycleLabel, '按量月费');

  // Even if LLM forgets billing_model:'payg' and returns prepaid + remaining_days:49 (runway > cycle_days & residual ~= balance)
  const forgotPayg = {
    ...explicitPayg,
    deals: [
      {
        ...explicitPayg.deals[0],
        servers: [
          {
            label: 'Hytron 2C 1.5G',
            billing: { price_source: 'post', renew_price: 1.24, currency: 'USD', cycle: 'monthly', remaining_days: 49, expire_date: null },
          },
        ],
      },
    ],
  };
  const r2 = api.evaluateTradeAnalysis(forgotPayg, '2026-12-13', FX);
  const d2 = r2.deals[0].computed;
  assert.equal(d2.isPaygDeal, true);
  assert.equal(d2.machineResidualCny, null);
  assert.equal(d2.premiumCny, 6.48);
});

test('buildUserPrompt injects NodeSeek machine catalog records cleanly', () => {
  const prompt = api.buildUserPrompt(
    { title: '出 DMIT CORONA', categoryText: '交易', postTime: '2026-12-13', bodyText: '明盘出' },
    '2026-12-13',
    [{ vendor: 'DMIT', model: 'LAX.AN4.EB.CORONA', cpu: '1C', memory: '1G', disk: '20G', bandwidth: '1G', traffic: '2T', renewalCycle: '年付', renewalAmount: '49.90', currency: 'USD 美元' }]
  );
  assert.match(prompt, /NodeSeek 社区机型库参考/);
  assert.match(prompt, /带宽:1G/);

  // When allowWebSearch is false, prompt does not instruct calling web_search
  const noSearchPrompt = api.buildUserPrompt(
    { title: '【收】PPFlight LIFT S3', categoryText: '交易', postTime: '2026-12-13', bodyText: '带价pm' },
    '2026-12-13',
    [],
    [],
    false
  );
  assert.doesNotMatch(noSearchPrompt, /web_search/);
});

test('evaluateTradeAnalysis computes includes_renewal delivery accurately (e.g. VPS.Town ¥400 incl. ¥357.50 renewal)', () => {
  const extracted = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    deals: [
      {
        pricing: { price_mode: 'total', amount: 400, currency: 'CNY' },
        servers: [
          {
            label: 'VPS.Town HKG-A3',
            billing: {
              renew_price: 357.5,
              currency: 'CNY',
              price_source: 'post',
              cycle: 'annual',
              cycle_days: 365,
              expire_date: '2026-12-12',
              invoice_status: 'unpaid',
              includes_renewal: true,
            },
          },
        ],
      },
    ],
  };

  const res = api.evaluateTradeAnalysis(extracted, '2026-12-13', FX);
  const d = res.deals[0].computed;
  assert.equal(d.hasIncludesRenewal, true);
  assert.equal(d.machineResidualCny, 357.5);
  assert.equal(d.residualCny, 357.5);
  assert.equal(d.premiumCny, 42.5);
  assert.equal(res.pitfalls.includes('已过期'), false);
  assert.equal(res.pitfalls.includes('账单未付款'), false);
});

test('extractUnaccountedBalanceHints surfaces ambiguous balance (e.g. 还有9.1刀) without false positives', () => {
  const dmitRaw = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    deals: [
      {
        pricing: { price_mode: 'total', amount: 260, currency: 'CNY', stated_premium: 160 },
        servers: [
          {
            label: 'DMIT LAX.AS3.Pro.TINY',
            billing: { renew_price: 10.9, currency: 'USD', price_source: 'post', cycle: 'monthly', cycle_days: 30, expire_date: '2027-01-09' },
          },
        ],
      },
    ],
  };
  const r1 = api.evaluateTradeAnalysis(dmitRaw, '2026-12-13', FX, '', {
    postText: '溢价160出DMIT LAX.AS3.Pro.TINY月付10.9刀，1月9日到期，还有9.1刀，合计260打包，ip一切正常',
    reportTypes: [],
    imageCount: 0,
  });
  assert.equal(r1.pitfalls.some((p) => p.includes('$9.10') && p.includes('待核实')), true);

  // Already captured as account_balance -> MUST NOT duplicate hint
  const nnbRaw = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'closed',
    deals: [
      {
        account_balance: 10,
        account_balance_currency: 'CNY',
        pricing: { price_mode: 'unknown', amount: null, currency: 'CNY' },
        servers: [{ label: 'nnb', billing: { renew_price: 228, currency: 'CNY', price_source: 'post', cycle: 'annual', expire_date: '2027-08-31' } }],
      },
    ],
  };
  const r2 = api.evaluateTradeAnalysis(nnbRaw, '2026-12-13', FX, '', {
    postText: '续费228元+10元余额，另有GCP300赠金300刀',
    reportTypes: [],
    imageCount: 0,
  });
  assert.equal(r2.pitfalls.some((p) => p.includes('待核实')), false);
});

test('multi-deal sell posts keep escrow and push_fee_status scoped per deal without cross-leaking', () => {
  const multi = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    transfer_method: '官方Push',
    push_fee_status: 'unknown',
    escrow: { mentioned: false },
    deals: [
      {
        title: 'hkcloudx',
        status: 'active',
        push_fee_status: 'included',
        escrow: { mentioned: false },
        pricing: { price_mode: 'total', amount: 200, currency: 'CNY' },
        servers: [{ label: 'hkcloudx', billing: { renew_price: 29, currency: 'USD', price_source: 'post', cycle: 'annual', expire_date: '2027-11-05' } }],
      },
      {
        title: 'cloudsilk',
        status: 'sold',
        push_fee_status: 'unknown',
        escrow: { mentioned: true, fee_payer: 'buyer' },
        pricing: { price_mode: 'total', amount: 500, currency: 'CNY' },
        servers: [{ label: 'cloudsilk', billing: { renew_price: 449, currency: 'CNY', price_source: 'post', cycle: 'annual', expire_date: '2027-12-09' } }],
      },
    ],
  };
  const res = api.evaluateTradeAnalysis(multi, '2026-12-13', FX);
  assert.equal(res.deals[0].computed.escrow, null);
  assert.equal(res.deals[0].computed.transferDisplay, '官方Push（包Push）');
  assert.equal(res.deals[1].computed.escrow.feeCny, 25);
  assert.equal(res.deals[1].computed.transferDisplay, '官方Push');

  // Even if LLM mistakenly mirrors deal[0]'s push_fee_status or deal[1]'s escrow to top-level,
  // partial deal-level declarations MUST prevent cross-leaking across deals!
  const leakyMulti = {
    ...multi,
    push_fee_status: 'included',
    escrow: { mentioned: true, fee_payer: 'buyer' },
  };
  const res2 = api.evaluateTradeAnalysis(leakyMulti, '2026-12-13', FX);
  assert.equal(res2.deals[0].computed.escrow, null);
  assert.equal(res2.deals[0].computed.transferDisplay, '官方Push（包Push）');
  assert.equal(res2.deals[1].computed.escrow.feeCny, 25);
  assert.equal(res2.deals[1].computed.transferDisplay, '官方Push');
});

test('extractReportUrls and compactCheckPlaceSvgReport parse Check.Place SVGs, and unverified ip_quality is downgraded', () => {
  const urls = api.extractReportUrls('带报告', ['https://report.check.place/ip/Example01.svg']);
  assert.equal(urls.checkplace.length, 1);
  assert.equal(urls.checkplace[0].type, 'Check.Place');

  const sampleSvg = `<svg><style>.a{fill:#fff;}</style><text>########</text><text>IP质量体检报告：47.181.*.*</text><text>使用类型： 家宽 家宽</text><text>Disney&#43; 解锁 原生</text><text>今日IP检测量：860</text></svg>`;
  const text = api.compactCheckPlaceSvgReport(sampleSvg);
  assert.match(text, /IP质量体检报告/);
  assert.match(text, /Disney\+ 解锁 原生/);
  assert.doesNotMatch(text, /今日IP检测量/);

  // Without report or image, "NQ全绿·低风险" is downgraded to "卖家称全绿·低风险" and NOT green-highlighted
  const raw = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    deals: [
      {
        pricing: { price_mode: 'residual_plus_premium', amount: 150, currency: 'CNY' },
        servers: [{ label: 'Frontier 家宽', specs: { ip_quality: 'NQ全绿·低风险' }, billing: { renew_price: 188, currency: 'CNY', cycle: 'monthly' } }],
      },
    ],
  };
  const unverified = api.evaluateTradeAnalysis(raw, '2026-12-13', FX, '', { reportTypes: [], imageCount: 0 });
  assert.equal(unverified.deals[0].servers[0].specs.ipQuality, '卖家称全绿·低风险');
  assert.equal(api.getSpecHighlightKind('IP质量', unverified.deals[0].servers[0].specs.ipQuality), null);

  // With Check.Place report loaded, verified ip_quality stays green-highlighted
  const verified = api.evaluateTradeAnalysis(
    {
      ...raw,
      deals: [
        {
          ...raw.deals[0],
          servers: [{ label: 'Frontier 家宽', specs: { ip_quality: '实测 · 原生家宽/低风险' }, billing: { renew_price: 188, currency: 'CNY', cycle: 'monthly' } }],
        },
      ],
    },
    '2026-12-13',
    FX,
    '',
    { reportTypes: ['Check.Place'], imageCount: 0 }
  );
  assert.equal(verified.deals[0].servers[0].specs.ipQuality, '实测 · 原生家宽/低风险');
  assert.equal(api.getSpecHighlightKind('IP质量', verified.deals[0].servers[0].specs.ipQuality), 'good');
  assert.deepEqual(verified.sourceLabels, ['实测:Check.Place']);

  // Multi-vendor buy query captures both HKCloudX and V6VPS
  const q = api.extractCatalogQueries('【剩余+12r 收】hkcloudx miniv6款 0.6刀/月，现v6vps 0.6刀/0.48刀 均可');
  assert.equal(q.includes('HKCloudX'), true);
  assert.equal(q.includes('V6VPS'), true);
});

test('multi-server buy deals default to alternatives instead of summing renewals (Datawave 368/648 guard)', () => {
  // Even if LLM mistakenly sets is_alternatives:false & is_bundled:true on a normal buy post, NEVER sum 368+648=1016!
  const datawaveBug = {
    is_trade_post: true,
    trade_type: 'buy',
    trade_status: 'active',
    deals: [
      {
        title: 'Datawave US Premium',
        trade_type: 'buy',
        is_bundled: true,
        is_alternatives: false,
        pricing: { price_mode: 'residual_plus_premium', amount: 50, amount_max: 80, currency: 'CNY' },
        servers: [
          { label: 'Datawave 368', billing: { renew_price: 368, currency: 'CNY', price_source: 'post', cycle: 'annual' } },
          { label: 'Datawave 648', billing: { renew_price: 648, currency: 'CNY', price_source: 'post', cycle: 'annual' } },
        ],
      },
    ],
  };
  const r1 = api.evaluateTradeAnalysis(datawaveBug, '2026-12-13', FX, '', {
    postText: '【收】+50～80，Datawave，US Premium 黑五套餐，年付368/648',
  });
  assert.equal(r1.deals[0].computed.isAlternatives, true);
  assert.equal(r1.deals[0].computed.isBundled, false);
  assert.equal(r1.deals[0].computed.renewDisplay, null);

  // Explicit bundled buy post ("打包收一组开好内网") with is_bundled:true IS allowed to bundle
  const r2 = api.evaluateTradeAnalysis(datawaveBug, '2026-12-13', FX, '', {
    postText: '【收】打包收一组开好内网的机器',
  });
  assert.equal(r2.deals[0].computed.isBundled, true);
  assert.equal(r2.deals[0].computed.isAlternatives, false);
  assert.equal(r2.deals[0].computed.renewDisplay.cny, 1016);
});

test('extra_buyer_fee_type separates overdue_bill from push_fee and keeps NS邮箱Push clean', () => {
  const rak = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    deals: [
      {
        title: 'RakSmart 3.99',
        transfer_method: 'ns邮箱转移',
        push_fee_status: 'unknown',
        extra_buyer_fee: 4.5,
        extra_buyer_fee_currency: 'USD',
        extra_buyer_fee_type: 'overdue_bill',
        pitfalls: ['有逾期账单需补付4.5刀'],
        pricing: { price_mode: 'total', amount: 5, currency: 'CNY' },
        servers: [
          {
            label: 'RakSmart 3.99',
            billing: { renew_price: 3.99, currency: 'USD', price_source: 'post', cycle: 'monthly', invoice_status: 'unpaid' },
          },
        ],
      },
    ],
  };
  const r1 = api.evaluateTradeAnalysis(rak, '2026-12-13', FX);
  const d1 = r1.deals[0].computed;
  assert.equal(d1.transferDisplay, 'NS邮箱Push'); // MUST NOT become "NS邮箱Push（不包Push · $4.50）"
  assert.equal(d1.extraFeeType, 'overdue_bill');
  assert.match(d1.extraChargeDisplay.text, /待补账单 \$4\.50/);
  assert.equal(r1.pitfalls.some((p) => p.includes('4.5')), false);

  // Even when LLM omits extra_buyer_fee_type on an unpaid/overdue server, infer overdue_bill deterministically
  const inferred = {
    ...rak,
    deals: [{ ...rak.deals[0], extra_buyer_fee_type: undefined }],
  };
  const r2 = api.evaluateTradeAnalysis(inferred, '2026-12-13', FX);
  assert.equal(r2.deals[0].computed.transferDisplay, 'NS邮箱Push');
  assert.equal(r2.deals[0].computed.extraFeeType, 'overdue_bill');
});

test('extractStatedPremiumFromFormula preserves seller arithmetic premium (316 + 12 = 328) even when computed discount is negative', () => {
  assert.equal(api.extractStatedPremiumFromFormula('剩余价值 316 +12=328 论坛邮箱转移', 328), 12);
  const bundle = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'sold',
    transfer_method: '论坛邮箱转移',
    deals: [
      {
        is_bundled: true,
        pricing: { price_mode: 'total', amount: 328, currency: 'CNY' }, // LLM omitted stated_premium
        servers: [
          { label: 'RakSmart CN2', billing: { renew_price: 49.9, currency: 'USD', price_source: 'post', cycle: 'annual', expire_date: '2027-11-25' } },
          { label: 'RakSmart ISP', billing: { renew_price: 1.81, currency: 'USD', price_source: 'post', cycle: 'monthly', expire_date: '2027-01-13' } },
        ],
      },
    ],
  };
  const res = api.evaluateTradeAnalysis(bundle, '2026-12-13', FX, '', {
    postText: '剩余价值 316 +12=328 论坛邮箱转移',
  });
  const c = res.deals[0].computed;
  assert.equal(c.transferDisplay, 'NS邮箱Push');
  assert.equal(c.premiumCny < 0, true);
  assert.equal(c.statedPremiumDiffCny, 12);
});

test('normalizeTransferMethod, normalizeCpuSpec, report dedup, and spec-hint search gating work cleanly', () => {
  assert.equal(api.normalizeTransferMethod('改邮', '总价1200带Outlook邮箱出 Vpsnerds 独服', true), '原邮');
  assert.equal(api.normalizeTransferMethod('改邮', '支持改邮成你的邮箱', true), '改邮');
  assert.equal(api.normalizeTransferMethod('outlook原油', '', true), '原邮');
  assert.equal(api.normalizeTransferMethod('安全邮箱', '', true), '安全邮箱交付');
  assert.equal(api.normalizeTransferMethod('论坛邮箱转移', '', true), 'NS邮箱Push');

  assert.equal(api.normalizeCpuSpec('双路 2C Intel Xeon Gold 6142（共32C64T）'), '2 × Xeon Gold 6142 · 32C64T');
  assert.equal(api.normalizeCpuSpec('双路 Intel Xeon Gold 6142 共32核心64线程'), '2 × Xeon Gold 6142 · 32C64T');
  assert.equal(api.getSpecHighlightKind('CPU', '2 × Xeon Gold 6142 · 32C64T'), 'good');

  // Report provenance deduplication: TQ + Check.Place + Check.Place -> 实测:TQ+Check.Place
  const orange = {
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'active',
    deals: [{ pricing: { price_mode: 'total', amount: 130, currency: 'CNY' }, servers: [{ label: 'OrangeVPS SG' }] }],
  };
  const res = api.evaluateTradeAnalysis(orange, '2026-12-13', FX, '', {
    reportTypes: ['TQ', 'Check.Place', 'Check.Place'],
    imageCount: 0,
  });
  assert.deepEqual(res.sourceLabels, ['实测:TQ+Check.Place']);

  // Full-spec dedicated server post suppresses unnecessary web_search hint
  const fullSpecs = api.countExplicitSpecHints(
    '1200出 Vpsnerds 德国 125$/year Xeon D-1540 · 64 GB DDR4 · 2×2T HDD 杜甫',
    '中奖G口（无限流量Fair use）地区德国'
  );
  assert.equal(fullSpecs >= 4, true);
  const fullPrompt = api.buildUserPrompt(
    {
      title: '1200出 Vpsnerds 德国 125$/year Xeon D-1540 · 64 GB DDR4 · 2×2T HDD 杜甫',
      categoryText: '交易',
      postTime: '2026-12-13',
      bodyText: '中奖G口（无限流量Fair use）地区德国',
    },
    '2026-12-13',
    [],
    [],
    true
  );
  assert.doesNotMatch(fullPrompt, /web_search/);
});

function evaluatePost(postText, deals, trade_type = 'sell') {
  return api.evaluateTradeAnalysis({ trade_type, deals }, '2026-12-13', FX, '', { postText }).deals;
}

test('compound renewal duration is not seven remaining days or an annual renewal', () => {
  const [d] = evaluatePost('+60出圣诞款\n我只续费了90+7天，剩余价值就是（22.28+1.86）*7.2=173.8，那总价就是233RMB', [{
    pricing: { price_mode: 'total', amount: 233, stated_premium: 60 },
    servers: [{ billing: { cycle: 'annual', remaining_days: 7, renew_price: 22.28, currency: 'EUR' } }],
  }]);
  assert.equal(d.computed.askingTotalCny, 233);
  assert.equal(d.computed.statedResidualCny, 173.8);
  assert.equal(d.computed.statedPremiumCny, 60);
  assert.equal(d.computed.machineResidualCny, null);
  assert.equal(d.computed.premiumCny, null);
  assert.equal(d.servers[0].computed.remainingDays, null);
  assert.equal(d.computed.renewDisplay, null);
});

test('a common asking price binds split balance accounts, without merging independent sales', () => {
  const accounts = [35, 26].map(account_balance => ({ account_balance, account_balance_currency: 'USD', servers: [{label: account_balance + '刀'}] }));
  const [d, next] = evaluatePost('出余额，共61$,350￥出\n一个35刀，一个26刀。', accounts);
  assert.equal(next, undefined);
  assert.equal(d.computed.askingTotalCny, 350);
  assert.equal(d.computed.accountBalance, 61);
  assert.equal(d.servers.length, 2);
  assert.equal(evaluatePost('出余额，35刀和26刀分售', accounts).length, 2);
  assert.equal(evaluatePost('出余额，共62$,350￥出', accounts).length, 2);
});

test('a bare price plus a separate push fee is a quote only, explicit premium still works', () => {
  const deal = { pricing: { price_mode: 'residual_plus_premium', amount: 10 },
    servers: [{ billing: { cycle: 'monthly', renew_price: 3, currency: 'USD', remaining_days: 19 } }] };
  const [d] = evaluatePost('出 US 3刀 下月1号到期 10r+push的1刀', [deal]);
  assert.equal(d.computed.priceMode, 'quote');
  assert.equal(d.computed.askingTotalCny, 10);
  assert.equal(d.computed.premiumCny, null);
  assert.match(d.computed.transferDisplay, /另付.*\$1/);
  for (const text of ['溢价10r+push的1刀', '剩余+10r+push的1刀', '+10r+push的1刀']) {
    assert.equal(evaluatePost(text, [deal])[0].computed.premiumCny, 10);
  }
});

test('transfer fee already included in total outlay is never added to premium', () => {
  const [d] = evaluatePost('出的价格：¥45,机器22，手续费23\n不包 push 费（买家承担）', [{
    pricing: {price_mode: 'total', amount: 45}, extra_buyer_fee: 5, extra_buyer_fee_currency: 'CAD',
    push_fee_status: 'buyer_pays', servers: [{billing: {cycle: 'monthly', price_source: 'post', renew_price: 4.5, currency: 'CAD', remaining_days: 32}}],
  }]);
  assert.equal(d.computed.askingTotalCny, 45);
  assert.equal(d.computed.machinePriceCny, 22);
  assert.equal(d.computed.includedFeeCny, 23);
  assert.equal(d.computed.premiumCny, -0.35);
  assert.doesNotMatch(d.computed.transferDisplay, /不包|另付|包Push/);
});

test('renewal plus balance alone has no quote, including old cached raw text', () => {
  const deal = { pricing: { price_mode:'unknown', raw_price_text:'续费228元➕10元余额' },
    servers:[{ billing: {cycle:'annual', currency:'CNY', price_source: 'post', renew_price:228, expire_date:'2027-08-31'} }] };
  const [d] = evaluatePost('续费228元➕10元余额\n包push', [deal]);
  assert.equal(d.computed.rawPriceText, null);
  assert.equal(d.computed.accountBalanceCny, 10);
  assert.equal(d.computed.machineResidualCny, 163.04);
  assert.equal(d.computed.askingTotalCny, null);
  assert.equal(evaluatePost('续费228元+10元赠金余额', [deal])[0].computed.accountBalanceCny, null);
  assert.equal(evaluatePost('续费228元+10元余额，250元出', [{...deal,pricing:{price_mode:'total',amount:250}}])[0].computed.askingTotalCny, 250);
});

test('individually priced buy alternatives in a mixed post retain separate budgets', () => {
  const deals = [{trade_type:'sell',pricing:{price_mode:'total',amount:25}}, {trade_type:'buy',is_alternatives:true,
    pricing:{price_mode:'total', amount:40}, servers:[{label:'1刀/年'}, {label:'DE 2刀/年'}]}];
  const result = evaluatePost('出两台，另收 1刀/年(40r) 、DE 2刀/年(30r)', deals);
  assert.deepEqual(result.map(d=>d.computed.askingTotalCny),[25,40,30]);
  assert.equal(result[2].servers[0].label,'DE 2刀/年');
});

test('an explicit monthly price and currency override a conflicting reference as a unit', () => {
  const [d] = evaluatePost('收 mini 0.6刀/月', [{servers:[{label:'mini 0.6刀/月',
    billing:{cycle:'monthly',renew_price:7.2,currency:'USD',price_source:'catalog',cycle_days:365}}]}], 'buy');
  assert.equal(d.computed.renewDisplay.origText,'$0.60');
  assert.equal(d.computed.renewDisplay.cycleLabel,'月付');
  assert.equal(d.servers[0].computed.cycleDays,30);
});

test('renewal options alone are not a purchase budget', () => {
  const deal = {pricing:{price_mode:'total',amount:167},servers:[{billing:{cycle:'annual',currency:'CNY',renew_price:167}}]};
  assert.equal(evaluatePost('收台 JP 年付167(14/月) 月付16.8也行', [deal], 'buy')[0].computed.askingTotalCny,null);
  assert.equal(evaluatePost('收台 JP 年付167，预算167元', [deal], 'buy')[0].computed.askingTotalCny,167);
});

test('a partial reference renewal stays on the server, not the bundle', () => {
  const [d] = evaluatePost('一号双机', [{is_bundled:true, servers:[{}, {billing:{cycle:'annual',currency:'USD',renew_price:49.9,price_source:'catalog'}}]}]);
  assert.equal(d.computed.renewDisplay,null);
  assert.equal(d.servers[1].computed.renewPrice,49.9);
});

test('deduplicate a balance bundle alongside its components and reject renewal-only budgets across deals', () => {
  const [d, duplicate] = evaluatePost('出余额，共61$,350￥出\n一个35刀，一个26刀。', [35,26,61].map(account_balance => ({
    account_balance, account_balance_currency: 'USD', servers: [{label: account_balance+'刀'}],
  })));
  assert.equal(duplicate,undefined);
  assert.equal(d.computed.accountBalance,61);
  assert.deepEqual(d.servers.map(s=>s.label),['35刀','26刀']);
  const options = [167,16.8].map(amount => ({pricing:{price_mode:'total',amount}, servers:[{billing:{renew_price:amount,currency:'CNY'}}]}));
  assert.deepEqual(evaluatePost('收台 JP 年付167(14/月) 月付16.8也行',options,'buy').map(d=>d.computed.askingTotalCny),[null,null]);
});

test('one-candidate deal titles can carry the monthly rate while the server only names a tier', () => {
  const server = {label:'LXC 0.6刀档',billing:{price_source:'catalog',currency:'USD',renew_price:7.2,cycle:'monthly'}};
  const [one, multi] = evaluatePost('收 A 0.6刀/月，B 0.6刀/0.48刀均可', [
    {title:'B 0.6刀/月',servers:[server]},
    {title:'B 0.6刀/月',servers:[server,{label:'其他档次'}]},
  ],'buy');
  assert.equal(one.computed.renewDisplay.origText,'$0.60');
  assert.equal(one.computed.renewDisplay.cycleLabel,'月付');
  assert.equal(multi.servers[0].computed.isReferencePrice,true);
});

test('an explicit residual sale quote survives daily proration and escrow follows the OP role', () => {
  const offer = {pricing:{price_mode:'residual_only'}, servers:[{billing:{cycle:'monthly',currency:'CNY',price_source: 'post', renew_price:138,remaining_days:26}}]};
  const [d] = evaluatePost('剩余价值出=120，还剩26天', [offer]);
  assert.equal(d.computed.askingTotalCny,120);
  assert.equal(d.computed.machineResidualCny,119.6);
  assert.equal(evaluatePost('剩余价值出=120刀', [offer])[0].computed.askingTotalCny,119.6);
  const fee = {escrow:{mentioned:true,fee_payer:'seller'}};
  assert.equal(evaluatePost('走中介，中介我出', [fee],'buy')[0].computed.escrow.payer,'buyer');
  assert.equal(evaluatePost('走中介，中介我出', [fee],'sell')[0].computed.escrow.payer,'seller');
});

test('seller-paid transfer in a buy request overrides a mistaken buyer-pays flag', () => {
  const [d] = evaluatePost('收台机器，过户费:卖家出', [{push_fee_status:'buyer_pays', transfer_method:'改邮'}], 'buy');
  assert.equal(d.computed.pushFeeStatus, 'included');
  assert.match(d.computed.transferDisplay, /卖家付过户费/);
});

test('price evidence in a single listing promotes only the matched renewal, never a bare quote', () => {
  const billing = {cycle:'annual', renew_price:84.15, currency:'CNY', price_source:'catalog', expire_date:'2027-07-26'};
  const deal = {servers:[{label:'NoBrand JP-TYO-1', billing}]};
  for (const text of ['出nobrand JP-TYO-1 年付¥84.15款', '续费84.15元/年', '年付 84.15 CNY']) {
    const [d] = evaluatePost(text, [deal]);
    assert.equal(d.computed.machineResidualCny,51.87);
    assert.equal(d.computed.renewDisplay.cycleLabel,'年付');
  }
  for (const text of ['84.15出','年付$84.15','月付¥84.15','年付¥84.16','隔壁年付¥84.15','~~年付¥84.15~~']) {
    assert.equal(evaluatePost(text,[deal])[0].computed.machineResidualCny,null,text);
  }
  assert.equal(evaluatePost('A年付¥84.15，另出B',[deal,deal])[1].computed.machineResidualCny,null);
  assert.equal(billing.price_source,'catalog');
});

test('unverified or missing renewal source never yields a machine residual or premium', () => {
  for (const price_source of ['unknown', 'invalid', undefined, null]) {
    const [d] = evaluatePost('明盘200出', [{pricing:{price_mode:'total',amount:200},servers:[
      {billing:{cycle:'annual',currency:'CNY',renew_price:100,remaining_days:90,price_source}}
    ]}]);
    assert.equal(d.computed.machineResidualCny,null);
    assert.equal(d.computed.premiumCny,null);
    assert.match(d.computed.renewDisplay.cycleLabel,/待确认/);
  }
});

test('remaining time is independent of residual and does not duplicate expiry or runway', () => {
  const deal = {servers:[{billing:{currency:'EUR',renew_price:49,price_source:'post'}}]};
  const [d] = evaluatePost('49欧 剩余天数 669天',[deal]);
  assert.equal(d.computed.machineResidualCny,null);
  assert.equal(api.formatServerTime(d.servers[0].computed,d.computed,1),'剩669天');
  const [multi] = evaluatePost('X剩余天数 669天',[{servers:[...deal.servers,{billing:{remaining_days:0}}]}]);
  assert.equal(multi.servers[0].computed.remainingDays,null);
  assert.equal(api.formatServerTime(multi.servers[1].computed,multi.computed,2),'剩0天');
  assert.equal(api.formatServerTime({remainingDays:5},{paygRunwayDays:5},1),null);
  assert.equal(api.formatServerTime({remainingDays:5},{machineResidualCny:1},1),null);
  assert.equal(api.formatServerTime({expireDate:'2026-12-18',remainingDays:5},{},1),'到期 2026-12-18 (剩5天)');
});

test('reply cleanup retains corrections and real balance hints while excluding bumps and other listings', () => {
  const sample = ['@abc #5 剩余你的49刀喜欢😄','DD','顶','隔壁昨天才卖300','你的49刀真不错','降价到350出','还有9.1刀','400元含一年续费','已出，谢谢大家','隔壁卖300，我改成280出'];
  const prompt = api.buildUserPrompt({title:'卖机器',opReplies:sample.map(text=>({text}))},'2026-12-13');
  assert.doesNotMatch(prompt,/49刀|DD|隔壁昨天/);
  for(const text of ['降价到350出','还有9.1刀','400元含一年续费','已出','改成280出']) assert.ok(prompt.includes(text));
});

test('table extraction retains explicit cell boundaries and avoids splitting repeated prices', () => {
  const table = api.formatTableRows([['~~芝加哥~~','法国'],['售价：25r','售价：30r'],['已出','售价：30r']]);
  assert.match(table,/~~芝加哥~~.*\|.*法国/);
  assert.match(table,/已出.*\|.*售价：30r/);
  assert.equal(table.split('\n').length,3);
});

test('a monthly equivalent on the screenshot must not replace the stated annual amount', () => {
  for (const [renew_price,cycle] of [[7.0125,'monthly'],[7.01,'annual'],[84.15,'annual']]) {
    const [d] = evaluatePost('出 JP-TYO-1 年付¥84.15款\n110,不议价', [{servers:[{billing:{
      renew_price, currency:'CNY', cycle, price_source:'post', expire_date:'2027-07-26'
    }}]}]);
    assert.equal(d.computed.machineResidualCny,51.87);
    assert.equal(d.computed.renewDisplay.cny,84.15);
  }
});

test('a bare foreign price with remaining days cannot alone establish an annual cycle', () => {
  const deal = {servers:[{billing:{currency:'EUR',renew_price:49,cycle:'annual',price_source:'post',remaining_days:669}}]};
  const [d] = evaluatePost('49欧 剩余天数 669天',[deal]);
  assert.equal(d.computed.machineResidualCny,null);
  assert.equal(d.servers[0].computed.remainingDays,669);
  assert.ok(evaluatePost('年付49欧 剩余天数 669天',[deal])[0].computed.machineResidualCny > 0);
});

test('reply cleanup keeps provider terms, mailbox numbers and dates alongside price comparisons', () => {
  const opReplies = [
    '@abc #2 改绑成你的163邮箱就行',
    '@abc #3 他家年付36刀，2027年1月到期',
    '@abc #4 他家300M口子很稳',
    '隔壁昨天才卖300，我改成280出',
    '别家成交价是320，续费不变',
    '别人的49刀真不错',
    '你的300Mbps口子可以用',
    '隔壁卖300M套餐',
  ].map(text => ({text}));
  const prompt = api.buildUserPrompt({title:'出机器', opReplies}, '2026-12-13');
  assert.doesNotMatch(prompt, /隔壁昨天|别家成交|别人的49刀/);
  for (const text of ['改绑成你的163邮箱就行', '他家年付36刀', '2027年1月到期', '他家300M口子很稳',
    '我改成280出', '续费不变', '你的300Mbps口子可以用', '隔壁卖300M套餐']) {
    assert.ok(prompt.includes(text), text);
  }
});

test('premium assessments are filtered from all pitfall levels without hiding actual risks or pricing', () => {
  const result = api.evaluateTradeAnalysis({
    trade_type: 'sell',
    pitfalls: ['高溢价', '需实名'],
    deals: [{
      pricing: {price_mode: 'residual_plus_premium', amount: 120},
      pitfalls: ['溢价偏高', '不能改邮'],
      servers: [{pitfalls: ['溢价高', 'IP被墙']}],
    }],
  }, '2026-12-13', FX);
  assert.deepEqual(result.pitfalls, ['需实名', '不能改邮', 'IP被墙']);
  assert.equal(result.deals[0].computed.premiumCny, 120);
});

test('image payload and partial image warnings reflect what went to the model', () => {
  const url = 'data:image/png;base64,QUJD';
  const payload = api.buildChatPayload({config:api.DEFAULT_CONFIG,systemPrompt:'s',userText:'t',images:[{url}]});
  assert.equal(payload.messages[1].content[1].image_url.url,url);
  const data = {trade_type:'sell',deals:[{servers:[{}]}]};
  const result = n => api.evaluateTradeAnalysis(data,'2026-12-13',FX,'',{imageCount:n,imageTotal:1,imageFailed:1-n});
  assert.match(result(0).pitfalls.join(''),/0\/1/);
  assert.doesNotMatch(result(1).pitfalls.join(''),/图片/);
});

test('explicit total wins over a premium also quoted for two same-price variants', () => {
  const d = {pricing:{price_mode:'residual_plus_premium',amount:100}};
  const pair = evaluatePost('出两款，溢价 100 元，总价 118 元。',[d,d]);
  assert.deepEqual(pair.map(x=>x.computed.askingTotalCny),[118,118]);
  assert.equal(pair[0].computed.statedPremiumCny,100);
  const other = {pricing:{price_mode:'total',amount:200}};
  assert.equal(evaluatePost('A 溢价100，总价118元，B单出',[d,other])[1].computed.askingTotalCny,200);
  assert.equal(evaluatePost('出A，溢价100元，总价118元',[d])[0].computed.askingTotalCny,118);
  assert.equal(evaluatePost('总价118美元',[d])[0].computed.askingTotalCny,null);
});

test('a leading plus is a buy premium while a fixed budget and ranges remain explicit', () => {
  const d={pricing:{price_mode:'total',amount:600}};
  for(const title of ['[收]+600收 KS-LE-C','＋ 600 元收','++600收']) {
    const [x]=evaluatePost(title,[d],'buy');
    assert.equal(x.computed.premiumCny,600);
    assert.equal(x.computed.askingTotalCny,null);
  }
  for(const title of ['600收','预算600收','总价600收','500+600收','+500~600收']) {
    assert.equal(evaluatePost(title,[d],'buy')[0].computed.askingTotalCny,600);
  }
});

test('seller payment from an earlier quote survives dynamic residual recalculation', () => {
  const d = {pricing:{price_mode:'residual_only'},servers:[{billing:{
    renew_price:20,currency:'USD',cycle:'annual',price_source:'post',expire_date:'2027-09-23'
  }}]};
  const [x] = evaluatePost('剩余价值114RMB\n实付卖家 ¥ 114.42 卖家溢价 +¥ 0.00 买家总支出 ¥ 114.42',[d]);
  assert.equal(x.computed.askingTotalCny,114.42);
  assert.equal(x.computed.machineResidualCny,104.14);
  assert.equal(x.computed.priceLabel,'卖家报价');
  assert.equal(x.computed.premiumCny,null);
  assert.equal(evaluatePost('总价100出\n实付卖家 ¥114.42',[d])[0].computed.askingTotalCny,100);
});

test('quoted renewal reimbursement replaces proration only in the asking price', () => {
  const d={pricing:{price_mode:'residual_plus_premium',amount:400},extra_buyer_fee:20,extra_buyer_fee_currency:'USD',
    servers:[{billing:{currency:'USD',renew_price:9.99,cycle:'monthly',remaining_days:55,price_source:'post',includes_renewal:true}}]};
  const [x]=evaluatePost('之前溢价380收的，已经续费两个月。明盘：溢价400元 + 20刀续费。',[d]);
  assert.equal(x.computed.askingTotalCny,533.84);
  assert.equal(x.computed.renewalQuote,'$20');
  assert.equal(x.computed.premiumCny,400);
  assert.equal(x.computed.machineResidualCny,122.56);
  assert.equal(x.computed.extraFee,null);
  assert.equal(x.computed.escrow,null);
});

test('a gifted machine is free but a gift with a purchase is not', () => {
  const d={pricing:{price_mode:'unknown'},escrow:{mentioned:true},servers:[{}]};
  const [gift]=evaluatePost('送一台搬瓦工49.9/季的vps',[d]);
  assert.equal(gift.computed.askingTotalCny,0);
  assert.equal(gift.computed.priceLabel,'免费赠送');
  assert.equal(gift.computed.escrow?.feeCny ?? null,null);
  for(const t of ['买一送一台','不送一台','出机器送一台','免费送一个月流量']) {
    assert.equal(evaluatePost(t,[d])[0].computed.askingTotalCny,null);
  }
});

test('escrow requirement alone does not establish payer, and conflicting push sums need verification', () => {
  const fee = {escrow:{mentioned:true,fee_payer:'buyer'},push_fee_status:'buyer_pays'};
  const [buy] = evaluatePost('收机器，过户费:卖家出 平台要求必须走中介',[fee],'buy');
  assert.equal(buy.computed.escrow.payer,'unknown');
  assert.equal(buy.computed.pushFeeStatus,'included');
  const [sold] = evaluatePost('溢价10元+剩余价值+push 费出，不包中介',[{}]);
  assert.equal(sold.computed.escrow.payer,'buyer');
  assert.equal(sold.computed.pushFeeStatus,'buyer_pays');
  const [x] = evaluatePost('总价50出 不包push费 溢价5cny+剩余价值39.9cny+push费10cny 总价50cny出',
    [{...fee,pricing:{price_mode:'total',amount:50},extra_buyer_fee:10,extra_buyer_fee_currency:'CNY',extra_buyer_fee_type:'push_fee'}]);
  assert.equal(x.computed.askingTotalCny,50);
  assert.match(x.computed.transferDisplay,/待确认/);
});

test('table payment cells preserve the posted price and competing quotes are scoped', () => {
  const [x] = evaluatePost('| 实付卖家 | ¥ 114.42 |\n| 卖家溢价 | +¥ 0.00 |', [{pricing:{price_mode:'total',amount:114.42}}]);
  assert.equal(x.computed.priceLabel,'卖家报价');
  assert.equal(x.computed.premiumCny,null);
  const [y] = evaluatePost('总价500出\n降价到450出', [{pricing:{price_mode:'total',amount:450}}]);
  assert.equal(y.computed.askingTotalCny,450);
  const [z] = evaluatePost('总价 500-600 元', [{pricing:{price_mode:'total',amount:500,amount_max:600}}]);
  assert.equal(z.computed.askingTotalMaxCny,600);
});

test('absence of PayPal payment history alone is neutral at all three pitfall levels', () => {
  const result = api.evaluateTradeAnalysis({
    trade_type:'sell', pitfalls:['无PP支付记录','无pp','需实名'],
    deals:[{ pitfalls:['没有 PayPal 付款记录','未使用PP支付','PP争议中'],
      servers:[{pitfalls:['无 PP 记录','无PayPal付款历史','无原邮','不支持PayPal付款']}] }],
  },'2026-12-13',FX);
  assert.deepEqual(result.pitfalls,['需实名','PP争议中','无原邮','不支持PayPal付款']);
});

test('explicit Push terms and totals take precedence over an itemized +push fee', () => {
  const deal = { pricing: {price_mode:'total', amount:200}, push_fee_status:'included' };
  for (const [text, status] of [
    ['总价200出（机器180+push费20，包push）', 'included'],
    ['总价200出（机器180元+push费20元，含 Push）', 'buyer_pays'],
    ['总价200出（机器180元+push费20元）', 'included'],
    ['机器180+过户费20，包过户费', 'unknown'],
  ]) {
    const [d] = evaluatePost(text, [{...deal, push_fee_status:status}]);
    assert.equal(d.computed.pushFeeStatus, 'included', text);
    assert.equal(d.computed.askingTotalCny, 200, text);
    assert.equal(d.computed.transferDisplay, '官方Push（包Push）', text);
  }
  for (const text of ['不包push', '不含过户费', '不包含Push费', '另付 Push 费']) {
    assert.equal(evaluatePost(text,[deal])[0].computed.pushFeeStatus, 'buyer_pays', text);
  }
  const top = api.evaluateTradeAnalysis({trade_type:'sell', push_fee_status:'included',
    deals:[{pricing:deal.pricing}]}, '2026-12-13', FX, '', {postText:'180元+push费20元'});
  assert.equal(top.deals[0].computed.pushFeeStatus, 'included');
  assert.equal(top.deals[0].computed.askingTotalCny, 200);
});

test('image cap, disabled input, SVG skips and legacy counts are not read failures', async () => {
  const entries = Array.from({length:8}, (_,i) => ({url:'https://example.org/'+i+'.png'}));
  const svg = {url:'https://example.org/badge.SVG?v=1'};
  const config = {...api.DEFAULT_CONFIG, imageMode:'url'};
  const result = await api.prepareImagesForLlm([svg,...entries], config);
  assert.deepEqual(result, {images:entries.slice(0,6), total:9, truncated:2, skipped:1, failed:0});
  const disabled = await api.prepareImagesForLlm(entries, {...config,includeImages:false});
  assert.deepEqual(disabled, {images:[], total:8, truncated:0, skipped:8, failed:0});
  for (const sources of [{imageTotal:8,imageCount:6,imageTruncated:2,imageFailed:0},
    {imageTotal:1,imageCount:0,imageSkipped:1,imageFailed:0}, {imageTotal:8,imageCount:6}]) {
    const ev = api.evaluateTradeAnalysis({trade_type:'sell',deals:[{}]},'2026-12-13',FX,'',sources);
    assert.doesNotMatch(ev.pitfalls.join(''), /图片/);
  }
});

test('image preparation counts network, HTTP, HTML and decode failures separately from SVG and cap', async () => {
  const entries = ['image/png','image/svg+xml','timeout','404','text/html','broken','extra'].map(url=>({url}));
  const request = async ({url}) => {
    if (url === 'timeout') throw Error('timeout');
    return {status:url === '404' ? 404 : 200, response:{type:url}};
  };
  const resize = async blob => blob.type === 'broken' ? null : 'data:image/png;base64,QUJD';
  const r = await api.prepareImagesForLlm(entries, api.DEFAULT_CONFIG, null, {request,resize});
  assert.deepEqual(r,{images:[{url:'data:image/png;base64,QUJD'}],total:7,failed:4,skipped:1,truncated:1});
  const ev = api.evaluateTradeAnalysis({trade_type:'sell',deals:[{}]},'2026-12-13',FX,'',
    {imageTotal:r.total,imageCount:r.images.length,imageFailed:r.failed,imageTruncated:r.truncated});
  assert.match(ev.pitfalls.join(''), /读取失败.*1\/5/);
});

test('escrow payer is shown once while actual trade warnings remain', () => {
  for (const term of ['不包中介费','不含中介','不含中介费']) {
    const ev = api.evaluateTradeAnalysis({trade_type:'sell',pitfalls:[term],deals:[{
      pricing:{price_mode:'total',amount:1000}, pitfalls:[term], servers:[{pitfalls:[term,'不能改邮']}]
    }]},'2026-12-13', FX,'',{postText:'1000出，'+term});
    assert.equal(ev.deals[0].computed.escrow.label, '中介费 ¥50 (5%·买家付)');
    assert.deepEqual(ev.pitfalls, ['不能改邮']);
  }
});

test('free raffle keeps one participation condition and no low-level escrow reminder', () => {
  const site = '『温馨提醒』检测到楼主用户等级在lv1以下，交易需要通过中介，禁止发起拼车 ×';
  const ev = api.evaluateTradeAnalysis({trade_type:'sell',pitfalls:['低等级楼主需中介','免费赠送需抽奖'],
    deals:[{pitfalls:['需抽奖获取'], servers:[{pitfalls:['低等级楼主(需走中介)','需实名']}]}]},
    '2026-12-13', FX,site,{postText:'送一台搬瓦工49.9u/季的vps'});
  assert.equal(ev.deals[0].computed.priceMode,'gift');
  assert.deepEqual(ev.pitfalls, ['需抽奖获取','需实名']);
  const paid = api.evaluateTradeAnalysis({trade_type:'sell',deals:[{}]},'2026-12-13',FX,site);
  assert.ok(paid.pitfalls.includes('低等级楼主(需走中介)'));
});

test('Tampermonkey can prompt for custom gateways while known hosts remain explicit', () => {
  const script = fs.readFileSync(new URL('../nodeseek-trade-ai.user.js', import.meta.url),'utf8');
  const hosts = [...script.matchAll(/^\/\/ @connect\s+(\S+)/gm)].map(m=>m[1]);
  for (const host of ['api.deepseek.com','api.openai.com','openrouter.ai','cdn.nodeimage.com','i.ibb.co','111666.best']) assert.ok(hosts.includes(host));
  assert.equal(hosts.filter(h => h === '*').length, 1);
  assert.match(script, /id="nsta-gateway-note"[^>]*>[^<]*总是允许此域名/);
});

test('custom gateway permission errors show just the host and do not retry or mask network failures', async t => {
  const config = { ...api.DEFAULT_CONFIG, apiBaseUrl: 'https://relay.example.com/private/v1', apiKey: 'placeholder' };
  let calls = 0;
  let error;
  globalThis.GM_xmlhttpRequest = opts => {
    calls++;
    opts.onerror({ error });
  };
  t.after(() => { delete globalThis.GM_xmlhttpRequest; });
  for (const reason of ['URL is not permitted by @connect', 'Request was blocked by the user']) {
    error = `Refused to connect to "${config.apiBaseUrl}/chat/completions": ${reason}`;
    await assert.rejects(api.testConnection(config), e => {
      assert.equal(e.blockedHost, 'relay.example.com');
      assert.match(e.message, /relay[.]example[.]com.*总是允许此域名/);
      assert.doesNotMatch(e.message, /private|placeholder/);
      return true;
    });
  }
  error = 'Network offline';
  await assert.rejects(api.testConnection(config), { message: error });
  assert.equal(calls, 3);
});

test('a single current title offer survives a negotiable body but cannot replace another quote', () => {
  const data = {trade_type:'sell', deals:[{pricing:{price_mode:'negotiable'}, servers:[{}]}]};
  const ev = api.evaluateTradeAnalysis(data,'2026-12-13',FX,'',{postText:'280出一台年付52的机器\n带价来吧'});
  assert.equal(ev.deals[0].computed.askingTotalCny,280);
  assert.ok(ev.pitfalls.some(p=>p.includes('带价')));
  for (const t of ['+280出机器','溢价280出','年付280出','280-320出','280出机器\n另售其他机器']) {
    assert.equal(evaluatePost(t,[{}])[0].computed.askingTotalCny,null,t);
  }
  assert.equal(evaluatePost('280出机器\n降价到250',[{}])[0].computed.askingTotalCny,250);
  assert.equal(evaluatePost('280出机器',[{pricing:{price_mode:'total',amount:250}}])[0].computed.askingTotalCny,250);
});

test('par bids from title and standalone OP replies are zero premium, never a zero total', () => {
  for (const t of ['【收】原价收台机器','平价收一台','收机器\n便宜就行\n原价','收机器\n零溢价收']) {
    const [d] = evaluatePost(t,[{}],'buy');
    assert.equal(d.computed.premiumCny,0,t);
    assert.equal(d.computed.askingTotalCny,null,t);
  }
  for (const t of ['不原价收','收 原价99元的活动款','别人原价收过','收机器\n~~原价收~~']) {
    assert.equal(evaluatePost(t,[{}],'buy')[0].computed.premiumCny,null,t);
  }
  assert.equal(evaluatePost('原价收\n预算300',[{pricing:{price_mode:'total',amount:300}}],'buy')[0].computed.askingTotalCny,300);
  assert.equal(evaluatePost('溢价收台机器',[{}],'buy')[0].computed.rawPriceText,'接受溢价');
});

test('standalone discounted balances remain separate from machine offers without fabricating a face value', () => {
  const d = {pricing:{price_mode:'total',amount:369}};
  const text = '出多台机器，75折出余额\n机器甲369，机器乙135\n75折出余额';
  const offers = evaluatePost(text,[d,d]);
  assert.equal(offers.length,3);
  assert.equal(offers[2].computed.rawPriceText,'余额 7.5 折');
  assert.equal(offers[2].computed.askingTotalCny,null);
  assert.equal(evaluatePost('出多台机器，余额75折随机器一起出',[d,d]).length,2);
  assert.equal(evaluatePost(text,[d,{title:'余额',pricing:{price_mode:'residual_discount_rate',discount_rate:0.75}}]).length,2);
});

test('different transfer quotes stay scoped even with a shared Push default', () => {
  const ev = api.evaluateTradeAnalysis({trade_type:'sell',push_fee_status:'included',transfer_method:'官方Push',
    deals:[{transfer_method:'官方Push',push_fee_status:'included',pricing:{price_mode:'total',amount:350}},
           {transfer_method:'仅Root',pricing:{price_mode:'total',amount:300}}]},
    '2026-12-13', FX,'',{postText:'350包Push，直接给Root 300可以出'});
  assert.deepEqual(ev.deals.map(d=>d.computed.askingTotalCny),[350,300]);
  assert.equal(ev.deals[1].computed.transferDisplay,'仅Root');
});

test('split Push, multiple methods and equivalent escrow terms remain distinct', () => {
  const [d]=evaluatePost('剩余价值224+溢价120+push12一人一半总共356元出',[{transfer_method:'官方Push',push_fee_status:'buyer_pays',extra_buyer_fee:6,extra_buyer_fee_currency:'CNY'}]);
  assert.match(d.computed.transferDisplay,/平摊/);
  assert.doesNotMatch(d.computed.transferDisplay,/不包/);
  const [x]=evaluatePost('可改邮，可push',[{transfer_method:'改邮'}]);
  assert.match(x.computed.transferDisplay,/改邮.*Push/i);
  const ev=api.evaluateTradeAnalysis({trade_type:'sell',pitfalls:['中介费自理','中介费不包','中介需实名'],deals:[{}]},
    '2026-12-13',FX,'',{postText:'不包中介'});
  assert.deepEqual(ev.pitfalls,['中介需实名']);
});

test('conflicting same-period renewal evidence is flagged only when images were submitted', () => {
  const data={trade_type:'sell',deals:[{servers:[{billing:{renew_price:112.80,cycle:'annual',currency:'CNY',price_source:'post'}}]}]};
  const evaluate=(imageCount=1,amount=131.60)=>api.evaluateTradeAnalysis(data,'2026-12-13',FX,'',{
    postText:'续费金额 / 周期：¥'+amount+'（CNY 人民币） / 年付',imageCount});
  assert.match(evaluate().pitfalls.join(''),/续费.*131\.60/);
  assert.deepEqual(evaluate(0).pitfalls,[]);
  assert.deepEqual(evaluate(1,112.80).pitfalls,[]);
});

test('a single explicit monthly fee disagrees with an image-derived monthly charge', () => {
  const data = {trade_type:'sell', deals:[{servers:[{billing:{renew_price:244.8,cycle:'monthly',currency:'CNY',price_source:'post'}}]}]};
  const ev = api.evaluateTradeAnalysis(data,'2026-12-13',FX,'',{postText:'200出机器，月付244.5元',imageCount:1});
  assert.match(ev.pitfalls.join(''), /244\.50/);
});

test('par pricing does not echo the same raw price badge twice', () => {
  const [d]=evaluatePost('原价收',[{pricing:{price_mode:'residual_only',raw_price_text:'原价收'}}],'buy');
  assert.equal(d.computed.rawPriceText,null);
  assert.equal(d.computed.premiumCny,0);
});

test('a confirmed sale price or a newer discount wins over the original ask', () => {
  const d = {pricing:{price_mode:'total',amount:200}};
  for (const t of ['［180已出］总价200出','【已出180元】总价200出','总价200出，降价180出']) {
    assert.equal(evaluatePost(t,[d])[0].computed.askingTotalCny,180,t);
  }
  assert.equal(evaluatePost('【20已出】剩余价值',[{pricing:{price_mode:'residual_only'}}])[0].computed.askingTotalCny,20);
  assert.equal(evaluatePost('总价200出，之前降价180出',[d])[0].computed.askingTotalCny,200);
});

test('explicit residual offers keep the quoted amount and independent dynamic residual', () => {
  const d={pricing:{price_mode:'residual_only'},servers:[{billing:{cycle:'annual',renew_price:365,remaining_days:250,currency:'CNY',price_source:'post'}}]};
  for (const [t,amount] of [['【300包中介出】机器\n按照剩余价值 300R 包中介',300],['剩余价值140出，包push',140],['剩余价值140，溢价20',250],['剩余价值140刀出',250]]) {
    const c=evaluatePost(t,[d])[0].computed;
    assert.equal(c.askingTotalCny,amount,t);
    assert.equal(c.machineResidualCny,250);
  }
});

test('billing amounts and ranges without trading evidence never become bids or sale prices', () => {
  const d = {pricing:{price_mode:'total',amount:49.5},servers:[{billing:{renew_price:49.5,cycle:'annual',currency:'CNY'}}]};
  for (const t of ['已出机器\n49.5元/年','年付：49.5元','49.5r/y NS邮箱Push']) {
    assert.equal(evaluatePost(t,[d])[0].computed.askingTotalCny,null,t);
  }
  assert.equal(evaluatePost('49.5元/年，49.5出',[d])[0].computed.askingTotalCny,49.5);
  const budget={pricing:{price_mode:'total',amount:40,amount_max:45,currency:'CAD'}};
  assert.equal(evaluatePost('年付:40-45 CAD 都可，请带价格',[budget],'buy')[0].computed.askingTotalCny,null);
  assert.ok(evaluatePost('年付:40-45 CAD，预算40-45 CAD',[budget],'buy')[0].computed.askingTotalCny>0);
  const img={...d,pricing:{...d.pricing,price_evidence:'一口价 49.5元',price_source:'image'}};
  const result = api.evaluateTradeAnalysis({trade_type:'sell',deals:[img]},'2026-12-13',FX,'',{imageCount:1,postText:'年付49.5元'});
  assert.equal(result.deals[0].computed.askingTotalCny,49.5);
});

test('regional stock does not imply a bundle, while grouped machines still sum', () => {
  const b={billing:{renew_price:64.99,cycle:'monthly',price_source:'post',currency:'EUR'}};
  const d={servers:[b,b,b],is_bundled:true,pricing:{price_mode:'total',amount:1144}};
  const [one]=evaluatePost('德国、加拿大和法国都有\n总价1144元',[d]);
  assert.equal(one.computed.isAlternatives,true);
  assert.equal(one.computed.renewDisplay,null);
  assert.equal(one.computed.askingTotalCny,1144);
  assert.equal(evaluatePost('德法加都有，三台打包出售',[d])[0].computed.isBundled,true);
  assert.equal(evaluatePost('出售多个地区可选',[{servers:[b,b]}])[0].computed.isBundled,false);
});

test('alternative rental terms do not discount a purchase or turn it into a bundle', () => {
  const [d]=evaluatePost('收机器\n要原邮，出租root的话也行我8折租',[{}],'buy');
  assert.equal(d.computed.rentalTerms,'Root 8折租');
  assert.equal(d.computed.askingTotalCny,null);
  assert.equal(evaluatePost('收8折款，拒绝出租',[{}],'buy')[0].computed.rentalTerms,null);
});

test('expired terms and historical balance listings cannot leak back into current offers', () => {
  const d={pricing:{price_mode:'total',amount:200}};
  for(const t of ['之前 75折出余额','~~75折出余额~~','上次 75折出余额']) assert.equal(evaluatePost(t,[d,d]).length,2);
  assert.equal(evaluatePost('出两台，75折出余额已出',[d,d])[2].status,'sold');
  assert.equal(evaluatePost('~~Push费平摊~~ 现在包Push',[d])[0].computed.pushFeeStatus,'included');
  assert.equal(evaluatePost('~~不包中介~~ 现在包Push',[d])[0].computed.escrow,null);
});

test('spaces and unrelated exclusions do not change transfer terms', () => {
  const [d]=evaluatePost('10r + push 的 1 刀',[{pricing:{price_mode:'residual_plus_premium',amount:10}}]);
  assert.equal(d.computed.premiumCny,null);
  assert.equal(d.computed.askingTotalCny,10);
  assert.match(d.computed.transferDisplay,/另付 \$1/);
  assert.match(evaluatePost('可改邮，可push，不支持退款',[{}])[0].computed.transferDisplay,/改邮.*Push/);
  assert.equal(evaluatePost('可改邮，不可push',[{transfer_method:'改邮'}])[0].computed.transferDisplay,'改邮');
  for(const t of ['【收】零溢价 DMIT','收机器，零溢价'])assert.equal(evaluatePost(t,[{}],'buy')[0].computed.premiumCny,0);
  assert.deepEqual(evaluatePost('300出 不包中',[{pitfalls:['不包中']}])[0].pitfalls,[]);
});

test('rasterize a full size SVG price poster while leaving decorative badges out of the limit', async () => {
  const entries=[{url:'badge.svg',width:300,height:25},{url:'poster.svg',width:560,height:524}];
  const r=await api.prepareImagesForLlm(entries,{...api.DEFAULT_CONFIG,maxImages:1},null,{
    request:async ({url})=>({status:200,response:{type:'image/svg+xml',url}}),
    resize:async blob=>blob.url==='poster.svg'?'data:image/webp;base64,QUJD':null
  });
  assert.deepEqual(r,{images:[{url:'data:image/webp;base64,QUJD'}],total:2,failed:0,truncated:0,skipped:1});
  const urlOnly=await api.prepareImagesForLlm(entries,{...api.DEFAULT_CONFIG,imageMode:'url'});
  assert.equal(urlOnly.images.length,0);
});

test('SVG label pairs yield only explicitly priced CNY offers with no competing quote', () => {
  const poster=api.posterPrices(['原价','¥99.00','一口价转让','¥100.00','溢价','+¥9.14']);
  assert.deepEqual(poster,[100]);
  assert.deepEqual(api.posterPrices(['年付 ¥88','总价 $50','转让价 ¥60起']),[]);
  const ev=(posterPrices,pricing={},type='sell')=>api.evaluateTradeAnalysis({trade_type:type,deals:[{pricing}]},
    '2026-12-13',FX,'',{postText:'年付99元',posterPrices}).deals[0].computed.askingTotalCny;
  assert.equal(ev(poster,{price_mode:'total',amount:99}),100);
  assert.equal(ev(poster,{price_mode:'total',amount:80}),80);
  assert.equal(ev([90,100]),null);
  assert.equal(ev(poster,{},'buy'),null);
});

test('residual-first selling expressions accept explicit yuan and reject ambiguous numbers', () => {
  const d = {pricing:{price_mode:'residual_only'}};
  for (const [text,price] of [['剩余价值出 210R NS邮箱转移',210],['剩余价值出 340RMB 年付360',340],['残值出：120元',120],['剩余价值出 8折',null],['残值出 20刀',null],['残值出 30天',null],['剩余价值出 120-150R',null]]) {
    assert.equal(evaluatePost(text,[d])[0].computed.askingTotalCny,price,text);
  }
});

test('abbreviated yearly rates are not separate bids', () => {
  const d = {pricing:{price_mode:'total',amount:26,currency:'EUR'}};
  assert.equal(evaluatePost('收 HostDZire 26o/年',[d],'buy')[0].computed.askingTotalCny,null);
  assert.ok(evaluatePost('收 HostDZire 26o/年，预算26欧',[d],'buy')[0].computed.askingTotalCny>0);
});

test('model JSON tolerates trailing commas without modifying literals or guessing missing values', () => {
  assert.deepEqual(api.parseModelJson('结果 {"name":"a,}b","deals":[{"a":1,},],}'), {name:'a,}b',deals:[{a:1}]});
  assert.throws(()=>api.parseModelJson('{"deals":[{"price":}]}'), /手动重试/);
});

test('product options in a bundle are not alternative standalone purchases', () => {
  const pair = {servers:[{},{}],is_bundled:true,pricing:{price_mode:'total',amount:500}};
  assert.equal(evaluatePost('出 JP + 全球家宽组合\n总价500，落地任选',[pair])[0].computed.isBundled,true);
  assert.equal(evaluatePost('德国和法国都有，任选一台',[pair])[0].computed.isAlternatives,true);
});

function monthlyServer(expire_date, overrides = {}) {
  return { billing: { price_source: 'post', cycle: 'monthly', currency: 'CNY', renew_price: 100, expire_date, ...overrides } };
}

test('RakSmart #1126224 prorates both monthly servers across New Year using cached 30-day defaults', () => {
  const servers = [3.99, 1.81].map(renew_price => monthlyServer('2027-01-13', { cycle_days: 30, currency: 'USD', renew_price }));
  const deal = { is_bundled: true, pricing: { price_mode: 'total', amount: 90, currency: 'CNY' }, servers };
  const [d] = api.evaluateTradeAnalysis({ trade_type: 'sell', deals: [deal] }, '2026-12-13', { ...FX, USD: 6.696 }).deals;
  assert.equal(d.computed.residualCny, 38.84);
  assert.equal(d.computed.premiumCny, 51.16);
  assert.equal(d.computed.renewDisplay.cny, 38.84);
  for (const { computed } of d.servers) assert.match(computed.formulaText, /31\/31天/);
});

test('monthly billing uses the due day, clamping short months and counting complete prepaid months separately', () => {
  for (const [today, end, days, amount] of [
    ['2027-02-13', '2027-03-13', 28, 100],
    ['2028-02-13', '2028-03-13', 29, 100],
    ['2027-02-28', '2027-03-31', 31, 100],
    ['2028-02-29', '2028-03-31', 31, 100],
    ['2027-02-14', '2027-03-28', 31, 145.16],
    ['2027-01-31', '2027-03-31', 28, 200],
    ['2027-03-31', '2027-03-31', 31, 0],
    ['2027-04-01', '2027-03-31', 31, 0],
  ]) {
    const deals = [{ servers: [monthlyServer(end)] }];
    const c = api.evaluateTradeAnalysis({ trade_type: 'sell', deals }, today, FX).deals[0].servers[0].computed;
    assert.deepEqual([c.cycleDays, c.residualCny], [days, amount], today + ' to ' + end);
    if (amount === 145.16) assert.match(c.formulaText, /1.*14\/31天/);
  }
});

test('monthly proration keeps fixed periods, day-only estimates and mixed billing equivalents independent', () => {
  const end = '2027-01-13';
  const servers = [monthlyServer(end), monthlyServer(end, { cycle: 'annual', renew_price: 365 })];
  const [d] = evaluatePost('打包出', [{ is_bundled: true, servers }]);
  assert.equal(d.computed.renewDisplay.cny, 130);
  for (const [server, expected] of [
    [monthlyServer(null, { remaining_days: 15 }), 50],
    [monthlyServer(end, { cycle: 'unknown', cycle_days: 30 }), 103.33],
    [monthlyServer(end, { cycle_days: 45 }), 68.89],
    [monthlyServer(end, { includes_renewal: true }), 200],
    [monthlyServer(end, { billing_model: 'payg' }), null],
  ]) {
    const [one] = evaluatePost('出', [{ servers: [server] }]);
    assert.equal(one.servers[0].computed.residualCny, expected);
  }
});

test('public defaults use DeepSeek, while existing complete gateway settings survive an upgrade', () => {
  assert.equal(api.DEFAULT_CONFIG.apiBaseUrl, 'https://api.deepseek.com');
  assert.equal(api.DEFAULT_CONFIG.useWebSearch, false);
  assert.equal(api.resolveChatCompletionsUrl(''), 'https://api.deepseek.com/chat/completions');
  assert.equal(api.resolveChatCompletionsUrl(api.PRESETS.openrouter.apiBaseUrl), 'https://openrouter.ai/api/v1/chat/completions');
  const saved = { apiBaseUrl: 'https://relay.example.com/v1', model: 'custom', useWebSearch: true, apiKey: 'placeholder' };
  assert.deepEqual(api.mergeConfig(saved), { ...api.DEFAULT_CONFIG, ...saved });
  assert.equal(api.mergeConfig({ apiKey: 'placeholder' }).apiKey, '');
  assert.equal(api.mergeConfig({ ...saved, apiBaseUrl: '' }).apiKey, '');
});

test('changing the destination requires a new key, equivalent endpoint spellings keep the saved one', () => {
  const base = 'https://relay.example.com/v1';
  const saved = { apiBaseUrl: base, apiKey: 'original' };
  assert.equal(api.keyForEndpoint(saved, base + '/chat/completions', '', false), 'original');
  assert.equal(api.keyForEndpoint(saved, base, '', true), '');
  for (const next of ['https://api.openai.com/v1', 'https://relay.example.com/team/v1']) {
    assert.throws(() => api.keyForEndpoint(saved, next, '', false), /重新填写/);
    assert.equal(api.keyForEndpoint(saved, next, 'replacement', false), 'replacement');
  }
  for (const url of ['', 'missing-host', 'https://user@example.com', 'https://example.com/?q=1']) {
    assert.throws(() => api.keyForEndpoint(saved, url, 'replacement', false), /地址/);
  }
});

test('official providers skip gateway-specific search, including old settings with search enabled', () => {
  for (const url of ['https://api.deepseek.com', 'https://api.openai.com/v1/', 'https://openrouter.ai/api/v1/chat/completions']) {
    assert.equal(api.resolveSearchEndpointUrl(url), null);
  }
});

test('connection tests send JSON-only prompts without search or images even on a search gateway', async t => {
  const sent = [];
  globalThis.GM_xmlhttpRequest = opts => {
    sent.push(JSON.parse(opts.data));
    opts.onload({ status: 200, responseText: JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }) });
  };
  t.after(() => { delete globalThis.GM_xmlhttpRequest; });
  const config = { ...api.DEFAULT_CONFIG, apiBaseUrl: 'https://relay.example.com/v1', apiKey: 'placeholder', useWebSearch: true };
  await api.testConnection(config);
  await api.callOpenAiCompatibleApi({ config: { ...config, apiBaseUrl: 'https://api.deepseek.com' },
    systemPrompt: 'json', userText: 'json', images: [], allowWebSearch: true });
  await api.callOpenAiCompatibleApi({ config, systemPrompt: 'json', userText: 'json', images: [], allowWebSearch: true });
  assert.equal(sent.length, 3);
  for (const body of sent.slice(0, 2)) {
    assert.equal(body.tools, undefined);
    assert.equal(body.response_format.type, 'json_object');
    assert.equal(typeof body.messages[1].content, 'string');
  }
  assert.equal(sent[2].tools[0].function.name, 'web_search');
});

test('a failed SVG text read cannot invalidate a successfully rasterized poster', async () => {
  const r = await api.prepareImagesForLlm([{url:'poster.svg',width:560,height:524}], api.DEFAULT_CONFIG, null, {
    request: async () => ({status:200,response:{type:'image/svg+xml',size:50,text:async()=>{throw Error('unreadable text');}}}),
    resize: async () => 'data:image/webp;base64,QUJD'
  });
  assert.equal(r.images.length, 1);
  assert.equal(r.failed, 0);
});

test('a blocked image identifies only its host without exposing the file path', async () => {
  const r = await api.prepareImagesForLlm([{ url: 'https://img.example.com/receipt.png' }], api.DEFAULT_CONFIG, null, {
    request: async () => { throw Object.assign(new Error(), {blockedHost: 'img.example.com'}); }
  });
  const ev = api.evaluateTradeAnalysis({trade_type:'sell',deals:[{}]}, '2026-12-13', FX, '', {
    blockedImageHosts: [...r.blockedHosts], imageCount: r.images.length, imageFailed: r.failed
  });
  assert.match(ev.pitfalls.join(' '), /图床未授权 img\.example\.com/);
  assert.doesNotMatch(ev.pitfalls.join(' '), /receipt/);
});

const bid = (amount, amount_max = null) => ({pricing:{price_mode:'residual_plus_premium',amount,amount_max}});
test('quoted total budgets take precedence over generic willingness to pay a premium', () => {
  const [d] = evaluatePost('剩余价值 + 合理溢价（总价预算 50~80 左右）',[bid(50,80)],'buy');
  assert.deepEqual([d.computed.askingTotalCny,d.computed.askingTotalMaxCny,d.computed.premiumCny],[50,80,null]);
});
test('budget tiers remain scoped to each numeric offer regardless of deal order', () => {
  const d = evaluatePost('3000 收机器\n中配预算 1800 ~ 2500 左右\n高配预算最高 3000 以内',[bid(3000),bid(1800,2500)],'buy');
  assert.deepEqual(d.map(x=>x.computed.askingTotalCny),[3000,1800]);
  assert.equal(d[1].computed.askingTotalMaxCny,2500);
});
test('a range before 收 is a total unless marked as premium', () => {
  const calc = t=>evaluatePost(t,[bid(100,110)],'buy')[0].computed;
  assert.equal(calc('【已收到】100-110收永久OVH').askingTotalMaxCny,110);
  for(const t of ['+100-110收','溢价100-110收','剩余价值+100-110收','年付100-110收']) assert.equal(calc(t).premiumCny,100);
});
test('each transfer option can have its own positive premium', () => {
  const d=evaluatePost('收「原邮+1900」「改邮 +1000」',[1000,1900].map(amount=>({pricing:{price_mode:'total',amount}})),'buy');
  assert.deepEqual(d.map(x=>x.computed.premiumCny),[1000,1900]);
});
test('a recurring discount is not a discounted purchase offer', () => {
  const [d]=evaluatePost('收日本家宽 3折鸡',[{pricing:{price_mode:'residual_discount_rate',discount_rate:0.3,raw_price_text:'3折'}}],'buy');
  assert.equal(d.computed.priceMode,'unknown');
  assert.equal(d.computed.rawPriceText,null);
});
test('preserve a unit budget formula without inventing an upfront price', () => {
  const [d]=evaluatePost('收老 SG，180/年 * 剩余年限',[bid(180)],'buy');
  assert.match(d.computed.rawPriceText,/180.*剩余年限/);
  assert.equal(d.computed.premiumCny,null);
});
test('a residual-only option cannot be lost next to a fixed bid', () => {
  const [a,b]=evaluatePost('剩余收一个闪盾 3刀或明盘30收2.5刀',[
    {servers:[{label:'闪盾 3刀'}]}, {servers:[{label:'闪盾 2.5刀'}],pricing:{price_mode:'total',amount:30}}],'buy');
  assert.equal(a.computed.premiumCny,0);
  assert.equal(b.computed.askingTotalCny,30);
});
test('a transfer quote wins over unrelated network numbers without charging it twice', () => {
  const [d]=evaluatePost('续费25u 剩余312天 140push出 156.240三网直',[{pricing:{price_mode:'total',amount:156.24},extra_buyer_fee:140,extra_buyer_fee_type:'push_fee',push_fee_status:'buyer_pays'}]);
  assert.equal(d.computed.askingTotalCny,140);
  assert.equal(d.computed.extraFee,null);
  assert.doesNotMatch(d.computed.transferDisplay||'',/不包/);
  assert.equal(evaluatePost('溢价140push出',[bid(140)])[0].computed.premiumCny,140);
});
test('an explicit sum of push and premium excludes an unstated residual', () => {
  const [d]=evaluatePost('push费用+溢价30=38，机器续费7.99',[{...bid(30),extra_buyer_fee:8,extra_buyer_fee_type:'push_fee',servers:[monthlyServer('2027-01-07')]}]);
  assert.equal(d.computed.askingTotalCny,38);
  assert.equal(d.computed.extraFee,null);
  assert.match(d.computed.transferDisplay,/已计入/);
});
test('future monthly renewal cannot value an existing prepaid term', () => {
  const [d]=evaluatePost('到期后月付49.9欧\n按原年付计算剩余价值，约1950元，现溢价480元出。',[{...bid(480),servers:[monthlyServer('2027-08-04',{renew_price:49.9,currency:'EUR'})]}]);
  assert.equal(d.computed.machineResidualCny,null);
  assert.equal(d.computed.statedResidualCny,1950);
  assert.equal(d.computed.premiumCny,480);
  assert.equal(d.computed.askingTotalCny,null);
});
test('quarterly invoicing cannot turn a monthly rate into a quarterly one', () => {
  const [d]=evaluatePost('80元出，续费6.65o/月，季度账单',[{pricing:{price_mode:'total',amount:80},servers:[monthlyServer('2027-02-16',{cycle:'quarterly',cycle_days:90,renew_price:6.65,currency:'EUR'})]}]);
  assert.equal(d.servers[0].computed.cycle,'monthly');
  assert.ok(d.computed.premiumCny<0);
});

test('explicit total already including the transfer charge is not a second buyer payment', () => {
  const deal = { pricing:{price_mode:'total',amount:32}, transfer_method:'官方Push',
    push_fee_status:'buyer_pays', extra_buyer_fee:3, extra_buyer_fee_currency:'USD', extra_buyer_fee_type:'push_fee' };
  const [included] = evaluatePost('总32元\n加3刀push费一共32元',[deal]);
  assert.equal(included.computed.extraFee,null);
  assert.match(included.computed.transferDisplay,/已计入/);
  const [extra] = evaluatePost('总价32，另付3刀push费',[deal]);
  assert.equal(extra.computed.extraFee,3);
});

test('a standalone leading ask cannot be promoted to a premium or discounted again', () => {
  const [d] = evaluatePost('【出】30出 TW 1刀/月 年付10刀款',[{...bid(30),servers:[monthlyServer('2027-01-13')]}]);
  assert.equal(d.computed.askingTotalCny,30);
  assert.equal(evaluatePost('【出】30出，降价到20',[bid(30)])[0].computed.askingTotalCny,20);
});
test('a stated rental rate is a quote including its unit, not a buyout', () => {
  const [d]=evaluatePost('整机出租\n租金：70 元 / 月',[{pricing:{price_mode:'unknown'}}]);
  assert.match(d.computed.rawPriceText,/70.*月/);
  assert.equal(d.computed.askingTotalCny,null);
});
test('when selling at a specified residual, do not substitute a computed value', () => {
  const [d]=evaluatePost('剩余价值出一台机器\n剩余价值 3730\n剩余价值出～',[{pricing:{price_mode:'residual_only'},servers:[monthlyServer('2027-01-13')]}]);
  assert.equal(d.computed.askingTotalCny,3730);
  assert.equal(d.computed.premiumCny,null);
});
test('rental calculations preserve the quoted monthly rate without a buyout discount', () => {
  const [d] = evaluatePost('[出租] VPS $6.46/月 八折出租\n$6.46原价 * 0.8 = 35 rmb/月', [
    {pricing:{price_mode:'total',amount:35},servers:[monthlyServer('2027-06-06')]}]);
  assert.match(d.computed.rawPriceText,/35 rmb\/月/);
  assert.equal(d.computed.premiumCny,null);
  assert.equal(d.computed.machineResidualCny,null);
});
test('preserve the currency of the explicit premium after a foreign residual', () => {
  const [d] = evaluatePost('出 VPS\n剩余价值 9.38usd + 10cny溢价', [
    {pricing:{price_mode:'residual_plus_premium',amount:9.38,currency:'USD'}}]);
  assert.equal(d.computed.premiumCny,10);
});
test('a negotiable premium is not a zero premium', () => {
  const text = '按剩余时长折算，溢价别太离谱';
  const [d] = evaluatePost('求收机器\n'+text,[{pricing:{price_mode:'residual_only',raw_price_text:text}}],'buy');
  assert.equal(d.computed.premiumCny,null);
  assert.equal(d.computed.rawPriceText,text);
});
test('an unrelated renewal discount must not erase a stated residual sale', () => {
  const [d]=evaluatePost('剩余价值出一台机器，年付\n剩余价值 3730\n剩余价值出～\n年付有 5%的折扣',[
    {pricing:{price_mode:'residual_only'},servers:[monthlyServer('2027-08-23',{cycle:'annual',renew_price:64,currency:'EUR'})]}]);
  assert.equal(d.computed.askingTotalCny,3730);
  assert.equal(d.computed.renewDisplay,null);
  assert.equal(d.computed.premiumCny,null);
  const [discounted]=evaluatePost('剩余价值 300\n打八折出，非剩余价值出',[{pricing:{price_mode:'residual_only'}}]);
  assert.notEqual(discounted.computed.askingTotalCny,300);
});
test('a short title cannot replace an image-backed premium with a total', () => {
  const [d]=api.evaluateTradeAnalysis({trade_type:'sell',deals:[bid(30)]},'2026-12-13',FX,'',
    {postText:'【出】30出 TW 1刀/月 年付10刀款',imageCount:1}).deals;
  assert.equal(d.computed.premiumCny,30);
  assert.equal(d.computed.askingTotalCny,null);
});
test('a title price identical to an image premium needs confirmation before inferring a discount', () => {
  const [d]=api.evaluateTradeAnalysis({trade_type:'sell',deals:[{pricing:{price_mode:'total',amount:30,stated_premium:30},
    servers:[monthlyServer('2027-01-13')]}]},'2026-12-13',FX,'',{postText:'【出】30出 TW',imageCount:1}).deals;
  assert.equal(d.computed.premiumCny,null);
  assert.equal(d.computed.askingTotalCny,null);
  assert.match(d.computed.rawPriceText,/核对/);
});
test('the rental rate also survives generic trade classification', () => {
  const [d]=evaluatePost('出租 VPS\n租金：70元/月',[{pricing:{price_mode:'unknown'}}],'other');
  assert.match(d.computed.rawPriceText,/70元\/月/);
});
test('a common willingness to pay extra survives splitting candidates', () => {
  const ds=evaluatePost('求收 A 或 B\n预算：按剩余时长折算，溢价别太离谱就行',[{},{}],'buy');
  for (const d of ds) assert.match(d.computed.rawPriceText,/溢价/);
});
test('a common premium applies to listed amounts but not other budgets', () => {
  const deals=[400,230,500].map(amount=>({pricing:{price_mode:'total',amount}}));
  const [a,b,c]=evaluatePost('收两款\n【 S创 年付 400 】【S1 230】 溢价收\n另款预算500',deals,'buy');
  assert.equal(a.computed.premiumCny,400);
  assert.equal(b.computed.premiumCny,230);
  assert.equal(c.computed.askingTotalCny,500);
});
test('preserve a shared budget when unknown pricing would hide the model text', () => {
  const ds=evaluatePost('求收 A 或 B\n预算：按剩余时长折算，溢价别太离谱就行\n要求：支持 push 转让',
    [{pricing:{price_mode:'unknown',raw_price_text:'按剩余时长折算'}},{pricing:{price_mode:'residual_only'}}],'buy');
  for (const d of ds) assert.match(d.computed.rawPriceText,/溢价/);
});

const saleAt = amount => ({ pricing: { price_mode: 'total', amount, currency: 'CNY' } });
const prepaid = () => monthlyServer('2027-01-13', { renew_price: 167.04 });

test('same numeric bid cannot move between goods or payment options', () => {
  let seed = 93;
  for (let i = 0; i < 32; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const n = seed % 800 + 20;
    const orders = [saleAt(n), bid(n)];
    if (i % 2) orders.reverse();
    const ds = evaluatePost('甲预算'+n+'元，乙溢价'+n+'元收',orders,'buy');
    assert.deepEqual(ds.map(d=>d.computed.priceMode),orders.map(d=>d.pricing.price_mode));
    const [a,b,c] = evaluatePost('【甲 '+n+'】【乙 999】溢价收，丙预算'+n+'元',[bid(n),bid(999),saleAt(n)],'buy');
    assert.deepEqual([a.computed.premiumCny,b.computed.premiumCny,c.computed.askingTotalCny],[n,999,n]);
  }
});

test('an item-specific willingness to pay extra does not override a par bid', () => {
  const [a,b] = evaluatePost('收 A(10刀剩余收) 或 B\n预算：B可小溢价',[
    {title:'A',pricing:{price_mode:'residual_only'}},{title:'B',pricing:{price_mode:'unknown'}}],'buy');
  assert.equal(a.computed.premiumCny,0);
  assert.match(b.computed.rawPriceText,/可小溢价/);
});

test('a revision or completed sale has priority over earlier transfer quotes', () => {
  for (const update of ['现价125元','改价到125','降价至125元','成交价125元','125元已出']) {
    const [d] = evaluatePost('168push出\n'+update,[saleAt(168)]);
    assert.equal(d.computed.askingTotalCny,125,update);
  }
  assert.equal(evaluatePost('【成交 99】旧报价 168push出\n现价125元',[saleAt(168)])[0].computed.askingTotalCny,99);
});

test('body and premium qualifiers take precedence over a short title', () => {
  for (const detail of ['溢价100出，剩余价值另算','剩余价值+100出','残值＋100','加价100出','另加100元']) {
    const [d] = evaluatePost('【出】100出 示例机\n'+detail,[{...bid(100),servers:[prepaid()]}]);
    assert.equal(d.computed.premiumCny,100,detail);
    assert.equal(d.computed.askingTotalCny,267.04);
  }
});

for (const text of ['总价913元','含13元Push费总价913','总价913，含13元过户费']) {
  test('compute net premium even when the seller states another premium — '+text, () => {
    const [d]=evaluatePost(text,[{pricing:{price_mode:'total',amount:913,included_fee_cny:13,stated_premium:700},
      servers:[prepaid()],extra_buyer_fee_type:'push_fee',extra_buyer_fee:13,extra_buyer_fee_currency:'CNY'}]);
    const c=d.computed;
    assert.deepEqual([c.includedFeeCny,c.machinePriceCny,c.premiumCny,c.statedPremiumDiffCny,c.extraFee],[13,900,732.96,700,null]);
  });
}
test('no implicit premium from an incomplete fee breakdown', () => {
  const price = {price_mode:'total',amount:80,included_fee_cny:9};
  const [a,b] = evaluatePost('分售两台',[71,55].map(stated_premium=>({pricing:{...price,stated_premium}})));
  assert.equal(a.computed.premiumCny,71);
  assert.equal(b.computed.premiumCny,null);
});
test('rentals do not override an explicit sale or a terminated rental', () => {
  for (const detail of ['也可出租，租金：30元/月','月付续费=10刀/月，已停止出租','可选按月租用，每月35元']) {
    const [d] = evaluatePost('【出】300出 VPS\n'+detail,[{...saleAt(300),servers:[prepaid()]}]);
    assert.equal(d.tradeType,'sell');
    assert.equal(d.computed.askingTotalCny,300,detail);
    assert.equal(d.computed.premiumCny,132.96);
  }
});
test('rental quotes preserve the unit and never value the sale of the machine', () => {
  for (const text of ['整机出租，每月65元','出租机器，月租65元','合租，租金65元/月','出租 65元/月']) {
    const [d] = evaluatePost(text,[{...saleAt(65),servers:[prepaid()]}]);
    assert.equal(d.tradeType,'rent',text);
    assert.match(d.computed.rawPriceText,/65/);
    assert.equal(d.computed.machineResidualCny,null);
    assert.equal(d.computed.premiumCny,null);
  }
  const [rent,sell] = evaluatePost('甲出租，乙出售',[
    {trade_type:'rent',pricing:{price_mode:'total',amount:55,raw_price_text:'55元/月'},servers:[prepaid()]},saleAt(300)]);
  assert.match(rent.computed.rawPriceText,/55元/);
  assert.equal(rent.computed.askingTotalCny,null);
  assert.equal(sell.computed.askingTotalCny,300);
});

test('a future rate is isolated by amount and cycle, independent of old cycle wording', () => {
  for(const text of ['当前是年付，到期后月付50元','年付，到期改为每月50元','下期起按月付50元','到期后50元/月']) {
    const [d] = evaluatePost(text,[{...saleAt(550),servers:[monthlyServer('2027-06-13',{renew_price:50})]}]);
    assert.equal(d.computed.machineResidualCny,null,text);
    assert.match(d.servers[0].computed.cycleLabel,/到期后/);
  }
  const [current]=evaluatePost('当前月付167.04元，到期后月付50元',[{...saleAt(550),servers:[prepaid()]}]);
  assert.equal(current.computed.machineResidualCny,167.04);
  const [future]=evaluatePost('新费率见图',[{...saleAt(550),servers:[monthlyServer('2027-06-13',{rate_timing:'future'})]}]);
  assert.equal(future.computed.machineResidualCny,null);
});

test('model instructions contain no case quotes or numeric template defaults', () => {
  const schema=JSON.parse(api.SYSTEM_PROMPT.slice(api.SYSTEM_PROMPT.indexOf('{')));
  const d=schema.deals[0];
  assert.equal(d.pricing.amount,null);
  for (const key of ['cycle_days','renew_price','currency']) assert.equal(d.servers[0].billing[key],null);
  assert.doesNotMatch(api.SYSTEM_PROMPT,/\d+\.\d+|\d+刀|\d+元|PPFlight|VPS\.Town|OVH|Ryzen|Xeon|\d+出|\d+收/);
});

test('explicit net price wins when a discount and final ask are both stated', () => {
  const [d]=evaluatePost('残值减18出\n约有一百多残值，92元出，支持过户',[
    {pricing:{price_mode:'residual_minus_discount',amount:92},servers:[prepaid()]}]);
  assert.equal(d.computed.askingTotalCny,92);
  assert.equal(d.computed.premiumCny,-75.04);
  const [discount]=evaluatePost('残值减18元出',[{pricing:{price_mode:'residual_minus_discount',amount:18},servers:[prepaid()]}]);
  assert.equal(discount.computed.premiumCny,-18);
});

test('incompatible premium fields cannot cause a second addition of residual value', () => {
  const price={price_mode:'residual_plus_premium',amount:233.75,stated_premium:32.5};
  const [a,b]=evaluatePost('分别出售',[{pricing:{...price,stated_residual_cny:201.25},servers:[prepaid()]},
    {pricing:price,servers:[prepaid()]}]);
  assert.equal(a.computed.askingTotalCny,233.75);
  assert.equal(b.computed.askingTotalCny,null);
  assert.equal(b.computed.premiumPending,true);
});

test('included FX charge uses local conversion and never hides a separate bill', () => {
  const [d]=evaluatePost('含2刀Push费合计300元',[{...saleAt(300),extra_buyer_fee_type:'overdue_bill',
    extra_buyer_fee:5,servers:[prepaid()]}]);
  assert.equal(d.computed.includedFeeCny,13.38);
  assert.equal(d.computed.premiumCny,119.58);
  assert.equal(d.computed.extraFee,5);
  assert.match(d.computed.extraChargeDisplay.label,/账单/);
});
test('a par bid can be scoped by the deal title even when server labels omit the tier', () => {
  const [a,b]=evaluatePost('剩余收 A 7刀或 B 12刀',[
    {title:'A 7刀',servers:[{label:'A'}]}, {title:'B 12刀',servers:[{label:'B'}]}],'buy');
  assert.equal(a.computed.premiumCny,0);
  assert.equal(b.computed.premiumCny,null);
});
test('a dynamic total is labelled separately from a fixed quote', () => {
  const dynamic = evaluatePost('加价22元出',[{...bid(22),servers:[prepaid()]}])[0].computed;
  assert.equal(dynamic.priceLabel,'估算总价');
  assert.equal(evaluatePost('158元出',[saleAt(158)])[0].computed.priceLabel,'总价');
});

function premiumCard(fields, servers = [prepaid()], type = 'sell') {
  const pricing = { price_mode: 'residual_plus_premium', currency: 'CNY', ...fields };
  return evaluatePost('交易报价', [{ pricing, servers }], type)[0].computed;
}

test('a missing pure premium uses its stated value and only estimates a total with a known base', () => {
  for (const amount of [undefined, null, '']) {
    const c = premiumCard({ amount, stated_premium: '35' });
    assert.equal(c.premiumCny, 35);
    assert.equal(c.askingTotalCny, 202.04);
    assert.equal(c.priceLabel, '估算总价');
  }
  const buy = premiumCard({ stated_premium: 5, stated_premium_currency: 'USD' }, [], 'buy');
  assert.equal(buy.premiumCny, 33.46);
  assert.equal(buy.askingTotalCny, null);
});

test('a stated premium cannot replace zero, a conflicting amount or a range', () => {
  assert.equal(premiumCard({ amount: 0 }).premiumCny, 0);
  assert.equal(premiumCard({ stated_premium: 0 }).premiumCny, 0);
  for (const amount of [0, 30]) {
    const conflict = premiumCard({ amount, stated_premium: 40 });
    assert.equal(conflict.premiumPending, true);
    assert.equal(conflict.askingTotalCny, null);
  }
  const range = premiumCard({ amount: 20, amount_max: 50, stated_premium: 35 });
  assert.deepEqual([range.premiumCny, range.premiumMaxCny, range.askingTotalCny], [20, 50, null]);
});

test('incomplete ranges, invalid fields and non-premium quotes do not become fixed premiums', () => {
  for (const fields of [{}, { stated_premium: -8 }, { amount_max: 70, stated_premium: 30 },
    { amount: '待定', stated_premium: 20 }, { price_mode: 'unknown', stated_premium: 25 },
    { price_mode: 'total', stated_premium: 40 }]) {
    const c = premiumCard(fields);
    assert.equal(c.premiumCny, null);
    assert.equal(c.askingTotalCny, null);
  }
});

test('an unambiguous fixed offer supersedes percentage and computed prices, but not a later sale', () => {
  const deal = {pricing:{price_mode:'residual_discount_rate',discount_rate:0.25},servers:[prepaid()]};
  for (const quote of ['一口价¥150元出', '一口价：126.5 元，包过户', '一口价 90 包中介']) {
    const [d] = evaluatePost('折价25%出\n剩余价值 167.04 '+quote,[deal]);
    assert.equal(d.computed.askingTotalCny,Number(quote.match(/\d+(?:\.\d+)?/)[0]));
    assert.equal(d.computed.discountRateLabel,null);
  }
  assert.equal(evaluatePost('一口价120\n现价98元',[deal])[0].computed.askingTotalCny,98);
  assert.equal(evaluatePost('一口价120\n99元成交',[deal])[0].computed.askingTotalCny,99);
  for(const t of ['一口价80美元','一口价80-90','之前一口价80','一口价80，另一款一口价120']) {
    assert.equal(evaluatePost(t,[deal])[0].computed.priceMode,'residual_discount_rate');
  }
});

test('a signed price is not an extra buyer fee when the transfer is included', () => {
  for (const n of [40, 73.5, 128]) {
    const deal = {...saleAt(n),extra_buyer_fee:n,extra_buyer_fee_type:'other',extra_buyer_fee_currency:'CNY',servers:[prepaid()]};
    const [d] = evaluatePost('【已出】+'+n+' 包push 主机',[deal]);
    assert.equal(d.computed.premiumCny,n);
    assert.equal(d.computed.extraFee,null);
    assert.equal(d.computed.askingTotalCny,Number((167.04+n).toFixed(2)));
  }
});
test('preserve independent charges even when numerically equal to an included price', () => {
  const base={...saleAt(44),extra_buyer_fee:44,extra_buyer_fee_currency:'CNY'};
  for(const [type,note] of [['overdue_bill','待补账单'],['other','另付服务费']]){
    const [d]=evaluatePost('总价44 包Push，'+note+'44元',[{...base,extra_buyer_fee_type:type}]);
    assert.equal(d.computed.extraFee,44);
  }
  const [d]=evaluatePost('总价44 包Push',[{...base,extra_buyer_fee_type:'push_fee'}]);
  assert.equal(d.computed.extraFee,null);
});

test('a signed bid can precede or follow the transaction verb without converting budgets', () => {
  for(const t of ['收 +1300 机器','收＋1300元 主机','+1300 收一台','【收】 +1300 VPS']) {
    assert.equal(evaluatePost(t,[saleAt(1300)],'buy')[0].computed.premiumCny,1300,t);
  }
  for(const t of ['收 1300','收 +1300 总预算1500','收 +1300美元','收 +1300G','收 +1300~1600','收 +1300\n现价1200']) {
    assert.equal(evaluatePost(t,[saleAt(1500)],'buy')[0].computed.askingTotalCny,1500,t);
  }
});
test('restore an omitted unambiguous bid range without interpreting rate or premium ranges as totals', () => {
  for(const t of ['年付 200 港元 220-230收实在不行再谈','预算：220 至 230 元','220～230元收']) {
    const [d]=evaluatePost('求购主机\n'+t,[{}],'buy');
    assert.deepEqual([d.computed.askingTotalCny,d.computed.askingTotalMaxCny],[220,230]);
  }
  for(const t of ['溢价 220-230收','+220~230收','月付 220-230收','220-230刀收','220-230收，310-330收','之前220-230收']) {
    assert.equal(evaluatePost(t,[{}],'buy')[0].computed.askingTotalCny,null,t);
  }
});
test('incomplete tier extraction keeps all terms without assigning the first price to a different model', () => {
  for (const [t,amounts] of [['收机器（季付款+700/年付款+1000）',[700,1000]],['+100收2.8 +200收其他 2刀款',[100,200]],['收主机 年付＋520，月付＋85',[520,85]]]) {
    for(const raw of [{},bid(amounts[0])]) {
      const ds=evaluatePost(t,[raw],'buy');
      const terms=ds.map(d=>d.computed.rawPriceText || d.computed.premiumCny).join(' ');
      for(const amount of amounts) assert.ok(terms.includes(String(amount)),t);
      if(ds.length===1) assert.equal(ds[0].computed.premiumCny,null);
    }
  }
  const ds=evaluatePost('+150收甲 +90收乙',[bid(90),bid(150)],'buy');
  assert.deepEqual(ds.map(d=>d.computed.premiumCny),[90,150]);
});
test('billing qualifiers remain local to the clause with the range', () => {
  for (const separator of ['\n','，','；']) {
    const [d]=evaluatePost('求购 年付'+separator+'310-480收',[{}],'buy');
    assert.deepEqual([d.computed.askingTotalCny,d.computed.askingTotalMaxCny],[310,480]);
  }
  const [d]=evaluatePost('求购\n年付 310-480收',[{}],'buy');
  assert.equal(d.computed.askingTotalCny,null);
});

test('keep named alternatives in the original order without interpreting hardware upgrades as bids', () => {
  const [d]=evaluatePost('收 A +55 / B +75',[bid(55)],'buy');
  assert.match(d.computed.rawPriceText,/A \+55.*B \+75/);
  const [plain]=evaluatePost('收 A +50G / B +100G',[saleAt(105)],'buy');
  assert.equal(plain.computed.askingTotalCny,105);
});

test('a fixed total survives other pricing clues in the same listing', () => {
  for (const text of ['180push出\n一口价120元','一口价120\n续费100元+20元余额']) {
    const [d] = evaluatePost(text,[saleAt(180)]);
    assert.equal(d.computed.askingTotalCny,120);
  }
});
test('including transfer does not waive an independent unclassified charge', () => {
  const [d] = evaluatePost('总价130 包push 另付20元服务费',
    [{...saleAt(130),extra_buyer_fee:20,extra_buyer_fee_currency:'CNY'}]);
  assert.equal(d.computed.extraFee,20);
  assert.equal(d.computed.extraFeeType,'other');
});

const tradeNotice = '检测到楼主用户等级在lv1以下，交易需要通过中介，禁止发起拼车';

test('line metrics move out of IP quality without losing route, provenance or risk flags', () => {
  for (const metric of ['回程零丢包81，丢包9', '重传率3%', '延迟76ms', '抖动18ms']) {
    const raw = {specs:{route:'三网直连',ip_quality:'实测：'+metric},pitfalls:['流量少','广播IP']};
    const ev = api.evaluateTradeAnalysis({trade_type:'sell',deals:[{servers:[raw]}]},'2026-12-13',FX,'',{reportTypes:['TQ']});
    const sp = ev.deals[0].servers[0].specs;
    assert.equal(sp.ipQuality,null);
    assert.equal(sp.route,'三网直连；实测：'+metric);
    assert.deepEqual(ev.pitfalls,['流量少','广播IP']);
  }
});

test('mixed IP and line evidence keeps negatives, platform unlock and separate server scope', () => {
  const servers = [{specs:{ip_quality:'卖家称未送中，回程绕路，低风险',unlock:'仅自制'}},
    {specs:{ip_quality:'原生IP，未被墙',route:'直连'}}];
  const [a,b] = api.evaluateTradeAnalysis({deals:[{servers}]},'2026-12-13',FX).deals[0].servers;
  assert.equal(a.specs.ipQuality,'卖家称未送中，低风险');
  assert.equal(a.specs.route,'卖家称回程绕路');
  assert.equal(a.specs.unlock,'仅自制');
  assert.equal(b.specs.route,'直连');
  assert.equal(b.specs.ipQuality,'原生IP，未被墙');
});

test('local notice replaces copied fragments across scopes but preserves concrete restrictions', () => {
  const ev = api.evaluateTradeAnalysis({trade_type:'sell',pitfalls:[tradeNotice],deals:[{
    pitfalls:['需通过中介交易','低等级需中介'],servers:[{pitfalls:['禁止发起拼车','中介需实名','0级私聊不了']}]
  }]},'2026-12-13',FX,tradeNotice);
  assert.deepEqual(ev.pitfalls,['低等级楼主(需走中介)','中介需实名','0级私聊不了']);
  assert.equal(ev.deals[0].computed.escrow.payer,'unknown');
  assert.doesNotMatch(api.buildUserPrompt({siteNotice:tradeNotice},'2026-12-13'),/禁止发起拼车|用户等级/);
  const group = api.evaluateTradeAnalysis({trade_type:'group_buy',deals:[{}]},'2026-12-13',FX,tradeNotice);
  assert.ok(group.pitfalls.includes('禁止发起拼车'));
});

test('cached buyer conditions keep their scope and do not become seller risks', () => {
  const ev = api.evaluateTradeAnalysis({trade_type:'buy',deals:[
    {trade_type:'buy',pitfalls:['要求IP干净没被墙','要求流媒体解锁正常','无法改邮箱'],servers:[{specs:{ip_quality:'卖家要求IP干净'}}]},
    {trade_type:'sell',pitfalls:['要求IP干净没被墙'],servers:[{}]}
  ]},'2026-12-13',FX);
  assert.deepEqual(ev.deals[0].requirements,['要求IP干净没被墙','要求流媒体解锁正常']);
  assert.deepEqual(ev.deals[0].pitfalls,['无法改邮箱']);
  assert.equal(ev.deals[0].servers[0].specs.ipQuality,'买家要求IP干净');
  assert.deepEqual(ev.deals[1].pitfalls,['要求IP干净没被墙']);
});

test('suppress matching fee paraphrases only when the payer is shown', () => {
  for (const term of ['选择中介不包中介费','中介费买家自理','中介费买家承担','中介费买家出']) {
    const data={trade_type:'sell',pitfalls:[term,'包过户或包中介二选一'],deals:[{servers:[{}]}]};
    const ev=api.evaluateTradeAnalysis(data,'2026-12-13',FX,'',{postText:'不含中介'});
    assert.deepEqual(ev.pitfalls,['包过户或包中介二选一']);
    assert.ok(api.evaluateTradeAnalysis(data,'2026-12-13',FX).pitfalls.includes(term));
  }
});

test('shared buy conditions appear once, explicit transfer and real limitations stay distinct', () => {
  const ev = api.evaluateTradeAnalysis({trade_type:'buy',transfer_method:'改邮',pitfalls:['要求IP未被墙','需改邮箱过户'],
    deals:[{pitfalls:['要求IP未被墙','要求解锁正常'],servers:[{pitfalls:['要求解锁正常','需改邮后等待一天']}]},
      {servers:[{pitfalls:['要求IP未被墙']}]}]},'2026-12-13',FX);
  assert.deepEqual(ev.requirements,['要求IP未被墙']);
  assert.deepEqual(ev.deals[0].requirements,['要求解锁正常']);
  assert.deepEqual(ev.deals[0].servers[0].requirements,[]);
  assert.deepEqual(ev.deals[1].servers[0].requirements,[]);
  assert.deepEqual(ev.deals[0].servers[0].pitfalls,['需改邮后等待一天']);
  assert.deepEqual(ev.pitfalls,[]);
});

test('negated original-email phrases never normalize to 原邮', () => {
  assert.equal(api.normalizeTransferMethod('无原邮，账密交付', '无原油,账密交付', true), '账密交付');
  assert.equal(api.normalizeTransferMethod('非原邮，可改邮', '非原邮，改邮出', true), '改邮');
  assert.equal(api.normalizeTransferMethod('无原油', '无原油', true), null);
  assert.equal(api.normalizeTransferMethod('改邮', '无原油,账密交付', true), '账密交付');
  assert.equal(api.normalizeTransferMethod('改邮', '不带原邮，账密交付', true), '账密交付');
  assert.equal(api.normalizeTransferMethod('改邮', '带Outlook原邮出', true), '原邮');
});

test('prefix currency symbols and short /y /m cycle rates verify post billing', () => {
  const [usd] = evaluatePost('出 Lowendrack ATT 家宽 $9.99/月\n2027-01-03到期', [{
    pricing: { price_mode: 'total', amount: 400, currency: 'CNY' },
    servers: [{ billing: { cycle: 'monthly', renew_price: 9.99, currency: 'USD', expire_date: '2027-01-03', price_source: 'unknown' } }]
  }]);
  assert.equal(usd.servers[0].computed.priceSource, 'post');
  assert.equal(usd.computed.renewDisplay.cycleLabel, '月付');
  assert.ok(usd.computed.machineResidualCny > 40 && usd.computed.machineResidualCny < 50);

  const [cad] = evaluatePost('出 VMISS CA$5/月 2027-01-21到期', [{
    pricing: { price_mode: 'total', amount: 100, currency: 'CNY' },
    servers: [{ billing: { cycle: 'monthly', renew_price: 5, currency: 'CAD', expire_date: '2027-01-21', price_source: 'unknown' } }]
  }]);
  assert.equal(cad.servers[0].computed.priceSource, 'post');

  const [yr] = evaluatePost('收 KFCHost 44.9$/Y', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 100, currency: 'CNY' },
    servers: [{ billing: { cycle: 'annual', renew_price: 44.9, currency: 'USD', price_source: 'unknown' } }]
  }], 'buy');
  assert.equal(yr.servers[0].computed.priceSource, 'post');
});

test('already-renewed terms exceeding a full cycle do not double-count includes_renewal', () => {
  const [already] = evaluatePost('已出 75折续费了一年，剩余390天，总价350', [{
    pricing: { price_mode: 'total', amount: 350, currency: 'CNY' },
    servers: [{ billing: { cycle: 'annual', renew_price: 49, currency: 'EUR', remaining_days: 390, price_source: 'post', includes_renewal: true } }]
  }]);
  assert.equal(already.servers[0].computed.includesRenewal, false);
  assert.ok(already.computed.machineResidualCny < 400);

  const [unpaid] = evaluatePost('总价400包含续费一年，已过期', [{
    pricing: { price_mode: 'total', amount: 400, currency: 'CNY' },
    servers: [{ billing: { cycle: 'annual', renew_price: 357.5, currency: 'CNY', expire_date: '2026-12-12', invoice_status: 'unpaid', price_source: 'post', includes_renewal: true } }]
  }]);
  assert.equal(unpaid.servers[0].computed.includesRenewal, true);
  assert.equal(unpaid.computed.machineResidualCny, 357.5);
  assert.equal(unpaid.computed.premiumCny, 42.5);
});

test('mid-title signed verb offers convert matching totals to premiums without touching arithmetic sums', () => {
  const [bundle] = evaluatePost('周末好热闹，我也+7000 出瓦工一号 4 鸡毕业套装\nmegabox +2200', [{
    is_bundled: true,
    pricing: { price_mode: 'total', amount: 7000, currency: 'CNY' },
    servers: [{ label: 'megabox' }, { label: 'dc6' }]
  }]);
  assert.equal(bundle.computed.priceMode, 'residual_plus_premium');
  assert.equal(bundle.computed.premiumCny, 7000);
  assert.equal(bundle.computed.askingTotalCny, null);

  const [sum] = evaluatePost('出 VPS 原价+20出，总价158', [{
    pricing: { price_mode: 'total', amount: 158, currency: 'CNY' },
    servers: [{ label: 'VPS' }]
  }]);
  assert.equal(sum.computed.priceMode, 'total');
  assert.equal(sum.computed.askingTotalCny, 158);
});

test('buy premium ranges restore dropped bounds cleanly', () => {
  const [hiOnly] = evaluatePost('[收机]溢价收伤心的云99HK\n蹲蹲，溢价10~20rmb', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 20, currency: 'CNY' },
    servers: [{ label: '伤心的云 99HK' }]
  }], 'buy');
  assert.equal(hiOnly.computed.premiumCny, 10);
  assert.equal(hiOnly.computed.premiumMaxCny, 20);

  const [loOnly] = evaluatePost('收机器，加价 50-80元收', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 50, currency: 'CNY' },
    servers: [{ label: 'VPS' }]
  }], 'buy');
  assert.equal(loOnly.computed.premiumCny, 50);
  assert.equal(loOnly.computed.premiumMaxCny, 80);
});

test('consumption-billed PAYG hosts treat balance as remaining value without affecting prepaid hosts', () => {
  const [payg] = evaluatePost('[已出]15出海创hytron一折机，1h1G3G，带1.38刀余额，NS邮箱转移\n月消费大约1刀左右', [{
    account_balance: 1.38, account_balance_currency: 'USD',
    pricing: { price_mode: 'total', amount: 15, currency: 'CNY' },
    servers: [{ label: 'Hytron 一折机', billing: { billing_model: 'prepaid', cycle: 'unknown', price_source: 'unknown' } }]
  }]);
  assert.equal(payg.computed.isPaygDeal, true);
  assert.equal(payg.computed.accountBalanceCny, 9.23);
  assert.equal(payg.computed.premiumCny, 5.77);

  const [prepaid] = evaluatePost('200出 VPS，年付100元，2027-06-13到期，带10元余额', [{
    account_balance: 10, account_balance_currency: 'CNY',
    pricing: { price_mode: 'total', amount: 200, currency: 'CNY' },
    servers: [{ label: 'VPS', billing: { billing_model: 'prepaid', cycle: 'annual', renew_price: 100, currency: 'CNY', expire_date: '2027-06-13', price_source: 'post' } }]
  }]);
  assert.equal(prepaid.computed.isPaygDeal, false);
  assert.ok(prepaid.computed.machineResidualCny > 40);
});

test('seller_quote preserves stated premium and buy posts label buyer-paid push clearly', () => {
  const [vmiss] = evaluatePost('【出】溢价140 总价199 vmiss\n实付卖家 | ¥ 175.93\n卖家溢价 | +¥ 140.00\nPush 费 | 5.00 CAD · 买家付', [{
    push_fee_status: 'buyer_pays', extra_buyer_fee: 5, extra_buyer_fee_currency: 'CAD', extra_buyer_fee_type: 'push_fee',
    pricing: { price_mode: 'total', amount: 175.93, currency: 'CNY', stated_premium: 140 },
    servers: [{ label: 'vmiss', billing: { cycle: 'monthly', renew_price: 5, currency: 'CAD', expire_date: '2027-01-21', price_source: 'post' } }]
  }]);
  assert.equal(vmiss.computed.priceLabel, '卖家报价');
  assert.equal(vmiss.computed.askingTotalCny, 175.93);
  assert.equal(vmiss.computed.statedPremiumCny, 140);
  assert.match(vmiss.computed.transferDisplay, /不包Push/);

  const [buy] = evaluatePost('[+100收] Bage TINY，push收，push费我出', [{
    transfer_method: '官方Push', push_fee_status: 'buyer_pays',
    pricing: { price_mode: 'residual_plus_premium', amount: 100, currency: 'CNY' },
    servers: [{ label: 'Bage TINY' }]
  }], 'buy');
  assert.equal(buy.computed.transferDisplay, '官方Push（买家付Push）');
});

test('multi-item signed premiums are never totals and single-server deals never badge as bundled', () => {
  const ds = evaluatePost('周末好热闹，我也+7000 出瓦工一号 4 鸡\nmegabox +2200\n荷兰 +1600\ndc6 +1000', [
    { is_bundled: true, pricing: { price_mode: 'total', amount: 2200 }, servers: [{ label: 'megabox' }] },
    { is_bundled: true, pricing: { price_mode: 'total', amount: 1600 }, servers: [{ label: '荷兰' }] },
    { is_bundled: true, pricing: { price_mode: 'total', amount: 1000 }, servers: [{ label: 'dc6' }] },
  ]);
  assert.deepEqual(ds.map(d => [d.computed.priceMode, d.computed.premiumCny, d.computed.isBundled]), [
    ['residual_plus_premium', 2200, false],
    ['residual_plus_premium', 1600, false],
    ['residual_plus_premium', 1000, false],
  ]);
});

test('negative delivery evidence takes precedence over a missing or inconsistent model method', () => {
  for (const text of ['不带 Gmail 原邮，给账密','没有原油，账密交付','无原邮，不可改邮，给账密']) {
    for (const method of [null,'原邮',text]) assert.equal(api.normalizeTransferMethod(method,text,true),'账密交付');
  }
  assert.equal(api.normalizeTransferMethod('原邮','非原邮',true),null);
  assert.equal(api.normalizeTransferMethod(null,'账密交付',true),'账密交付');
  assert.equal(api.normalizeTransferMethod('原邮','无原邮，给账密',false),'原邮');
});

test('billing validates literal slash periods and does not confuse dollar denominations', () => {
  for (const [symbol,currency] of [['NT$','TWD'],['S$','SGD'],['AU$','AUD'],['US$','USD'],['CA$','CAD'],['€','EUR'],['¥','CNY']]) {
    for (const [suffix,cycle] of [['/Y','annual'],['/m','monthly']]) {
      assert.equal(api.normalizeCycle(suffix),cycle);
      const [d]=evaluatePost('出机器，'+symbol+'17'+suffix,[{servers:[{billing:{renew_price:17,currency,cycle,price_source:'unknown'}}]}]);
      assert.equal(d.servers[0].computed.priceSource,'post');
    }
  }
});

test('a single sign cannot reprice an unsigned twin or an arithmetic addend', () => {
  for (const text of ['出两台\n甲 +85\n乙 85出','出两台\n甲 230 +85\n乙 310 +85']) {
    const ds=evaluatePost(text,[saleAt(85),saleAt(85)]);
    assert.equal(ds[1].computed.priceMode,'total');
  }
  const [d]=evaluatePost('余款 200 +85出',[saleAt(85)]);
  assert.equal(d.computed.priceMode,'total');
});

test('an already renewed item cannot cancel another machine’s future renewal', () => {
  const machine=()=>({billing:{renew_price:60,price_source:'post',cycle:'annual',remaining_days:20,includes_renewal:true}});
  const ds=evaluatePost('甲已续费\n乙含下一期交付',[{servers:[machine()]},{servers:[machine()]}]);
  assert.equal(ds[1].servers[0].computed.includesRenewal,true);
});

test('unstructured stablecoin balances remain visible for verification', () => {
  const ev=api.evaluateTradeAnalysis({trade_type:'sell',deals:[saleAt(320)]},'2026-12-13',FX,'',{postText:'320 + 余额 15U 出'});
  assert.match(ev.pitfalls.join(''),/15.*核实/);
});

test('a separate balance is not silently included in a machine-only price', () => {
  const [d]=evaluatePost('出售机器\n360+余额12U出',[saleAt(360)]);
  assert.equal(d.computed.askingTotalCny,null);
  assert.equal(d.computed.premiumCny,null);
  assert.equal(d.computed.rawPriceText,'360+余额12U');
  const [total]=evaluatePost('总价360元，含余额12U',[saleAt(360)]);
  assert.equal(total.computed.askingTotalCny,360);
});

test('a buyer outlay containing push is not charged again on top of the seller quote', () => {
  const [d]=evaluatePost('实付卖家 ¥237\n卖家溢价 +¥75\n买家总支出 ¥260',[{
    ...saleAt(260),push_fee_status:'buyer_pays',extra_buyer_fee:23,extra_buyer_fee_type:'push_fee',extra_buyer_fee_currency:'CNY'
  }]);
  assert.equal(d.computed.askingTotalCny,237);
  assert.equal(d.computed.statedPremiumCny,75);
  assert.equal(d.computed.extraFeeCny,23);
});

test('a bundled balance is not an independent item if the pricing expression joins it to the machine', () => {
  const machine={...saleAt(70),servers:[{billing:{renew_price:10,currency:'USD',cycle:'monthly',expire_date:'2027-01-01'}}]};
  const credit={...saleAt(390),title:'账户余额',account_balance:13,account_balance_currency:'USDT',servers:[]};
  const ds=evaluatePost('出机器 $10/月\n390+余额13U出',[machine,credit]);
  assert.equal(ds.length,1);
  assert.equal(ds[0].computed.rawPriceText,'390+余额13U');
  assert.equal(ds[0].computed.premiumCny,null);
  assert.equal(evaluatePost('单卖余额\n390+余额13U出',[machine,credit]).length,2);
});
