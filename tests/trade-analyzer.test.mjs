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
  assert.equal(d.servers[0].specs.ipQuality, '双栈');
  assert.doesNotMatch(d.servers[0].specs.ipQuality || '', /未提及/);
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
  assert.equal(unverified.deals[0].servers[0].specs.ipQuality, '卖家称低风险');
  assert.equal(api.getSpecHighlightKind('IP质量', unverified.deals[0].servers[0].specs.ipQuality), null);
  assert.equal(unverified.deals[0].servers[0].specs.ipChips.every((c) => c.kind !== 'good'), true);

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
  assert.equal(verified.deals[0].servers[0].specs.ipQuality, '原生IP · 家宽 · 低风险');
  assert.equal(api.getSpecHighlightKind('IP质量', verified.deals[0].servers[0].specs.ipQuality), 'good');
  assert.equal(verified.deals[0].servers[0].specs.ipChips.every((c) => c.kind === 'good'), true);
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

  // No search dimensions requested when the user has disabled the tool.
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
    []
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
  assert.equal(a.specs.ipQuality,'卖家称低风险 · 未送中');
  assert.equal(a.specs.route,'卖家称回程绕路');
  assert.equal(a.specs.unlock,'仅自制');
  assert.equal(b.specs.route,'直连');
  assert.equal(b.specs.ipQuality,'原生IP · 未被墙');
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

test('NQ bridge reads full terminal sections without requiring an enabled copy button', async () => {
  const { runInNewContext } = await import('node:vm');
  const script = fs.readFileSync(new URL('../nodeseek-trade-ai.user.js', import.meta.url), 'utf8');
  const sections = '硬件质量体检报告：\n' + 'CPU 数据\n'.repeat(1100) +
    ',\x1b[H\x1b[2J\x1b[32mIP质量体检报告：IPv4\x1b[0m\r\n服务商： A B\r\n状态： 解锁 失败\n' +
    'IP质量体检报告：IPv6\n服务商： A B\n状态： 屏蔽 受约束\n网络质量体检报告：IPv4\n';
  let result;
  const closed = new Promise(resolve => {
    runInNewContext(script, {
      location: new URL('https://nodequality.com/r/example#nsta-bridge=demo'),
      window: { close: resolve },
      setTimeout: queueMicrotask,
      document: {
        querySelector: selector => selector === '[sections]' ? { getAttribute: k => k === 'sections' ? sections : null } : null,
        querySelectorAll: () => [{ disabled: true, textContent: '复制文本' }],
      },
      GM_setValue: (key, value) => { result = value; },
    });
  });
  await closed;
  assert.equal(result.reqId, 'demo');
  const text = api.compactNqReportText(result.text);
  assert.ok(text.length <= 6500);
  assert.doesNotMatch(text, /\x1b/);
  assert.match(text, /IPv4\n服务商： A B\n状态： 解锁 失败/);
  assert.match(text, /IPv6\n服务商： A B\n状态： 屏蔽 受约束/);
});

test('quarterly valuation differentiates calendar quarters from fixed 90-day contracts', () => {
  for (const [cycle, cycle_days, days, residual, premium] of [
    ['quarterly', null, 92, 174.15, 45.85],
    ['quarterly', 90, 92, 174.15, 45.85],
    ['unknown', 90, 90, 178.02, 41.98],
  ]) {
    const server = monthlyServer('2027-01-25', { cycle, cycle_days, renew_price: 372.6 });
    const [deal] = evaluatePost('季付 372.6元', [{ ...saleAt(220), servers: [server] }]);
    const c = deal.servers[0].computed;
    assert.deepEqual([c.remainingDays, c.cycleDays, c.residualCny, deal.computed.premiumCny], [43, days, residual, premium]);
  }
});

test('calendar cycles keep the due day through short months, leap years and multi-term prepayment', () => {
  for (const [cycle, today, end, days, amount] of [
    ['quarterly', '2027-02-28', '2027-05-31', 92, 100],
    ['quarterly', '2027-01-31', '2027-07-31', 89, 200],
    ['quarterly', '2027-04-30', '2027-07-31', 92, 100],
    ['semiannual', '2027-02-28', '2027-08-31', 184, 100],
    ['semiannual', '2027-12-01', '2028-06-01', 183, 100],
    ['annual', '2027-02-28', '2028-02-29', 366, 100],
    ['annual', '2027-09-01', '2029-03-01', 366, 149.73],
    ['annual', '2028-03-02', '2028-03-01', 366, 0],
  ]) {
    const deals = [{ servers: [monthlyServer(end, { cycle })] }];
    const c = api.evaluateTradeAnalysis({ trade_type: 'sell', deals }, today, FX).deals[0].servers[0].computed;
    assert.deepEqual([c.cycleDays, c.residualCny], [days, amount], cycle + ' ' + today);
  }
});

test('day-only estimates and custom periods never infer dates from a nominal cycle', () => {
  for (const [cycle, cycle_days, days] of [['quarterly', null, 90], ['semiannual', null, 180], ['annual', null, 365], ['quarterly', 100, 100]]) {
    const server = monthlyServer(cycle_days ? '2027-01-25' : null, { cycle, cycle_days, remaining_days: 43, renew_price: days });
    const [d] = evaluatePost('出', [{ servers: [server] }]);
    assert.equal(d.computed.residualCny, 43);
  }
});

test('controlled vocabulary normalizes structured and legacy specs into atomic chips without jargon', () => {
  assert.match(api.SYSTEM_PROMPT, /"route_tier"\s*:/);
  assert.match(api.SYSTEM_PROMPT, /"ip_flags"\s*:/);
  assert.match(api.SYSTEM_PROMPT, /"ip_risk"\s*:/);
  assert.match(api.SYSTEM_PROMPT, /"unlock_platforms"\s*:/);
  assert.doesNotMatch(api.SYSTEM_PROMPT, /风险评级不一/);

  // 1. Legacy dual-stack mixed-risk + verbose platform list upgrades cleanly
  const legacyServers = [
    {
      specs: {
        ip_info: '双栈',
        ip_quality: 'IPv4 原生IP、极高风险；IPv6 原生IP、低风险',
        unlock: 'IPv4：TikTok/Disney+/Netflix/Youtube/ChatGPT 解锁，Reddit 受约束；IPv6：TikTok 失败',
      },
    },
    { specs: { ip_info: 'IPv4' } },
    { specs: { ip_quality: '线路延迟50ms', streaming_unlock: '部分解锁' } },
    { specs: { ip_quality: '未送中 · 部分解锁' } },
  ];
  const legacyRes = api.evaluateTradeAnalysis({ deals: [{ servers: legacyServers }] }, '2026-12-13', FX, '', { reportTypes: ['NQ'] }).deals[0].servers;
  assert.deepEqual(legacyRes[0].specs.ipChips, [
    { text: '双栈', kind: null },
    { text: '原生IP', kind: 'good' },
    { text: '部分库高风险', kind: 'amber' },
  ]);
  assert.equal(legacyRes[0].specs.unlock, 'NF/D+/TT/GPT/YT · IPv6部分受限');
  assert.equal(legacyRes[0].specs.unlockKind, null);
  assert.equal(legacyRes[1].specs.ipChips.length, 0);
  assert.equal(legacyRes[2].specs.route, '线路延迟50ms');
  assert.equal(legacyRes[2].specs.ipQuality, null);
  assert.equal(legacyRes[2].specs.unlock, null);
  assert.equal(legacyRes[3].specs.ipQuality, '未送中');

  // 2. Structured controlled vocabulary renders crisp route/IP/unlock with deterministic colors
  const structuredEv = api.evaluateTradeAnalysis(
    {
      trade_type: 'sell',
      deals: [{
        servers: [
          {
            label: 'DartNode 黑五款',
            specs: {
              cpu: 'AMD EPYC 9575F 4核',
              route_tier: 'optimized', // model mistakenly says optimized for plain 163/4837/CMI
              route_tags: ['163', '4837', 'CMI'],
              route_note: '高延迟·重传',
              ip_flags: ['双栈', '原生IP'],
              ip_risk: 'mixed_high',
              unlock_platforms: ['NF', 'GPT', 'TT', 'YT'],
            },
          },
          {
            label: 'Breezehost 独服',
            specs: {
              route_tier: 'detour',
              route_tags: ['绕路'],
              route_note: '绕美',
              ip_flags: ['原生IP'],
              ip_risk: 'medium',
              unlock_platforms: ['TT', 'GPT', 'YT'],
              unlock_note: 'NF仅自制',
            },
          },
          {
            label: 'GoMami HKG',
            specs: {
              route_tier: 'optimized',
              route_tags: ['CTGGIA', '9929', 'CMIN2'],
              ip_flags: ['广播IP'],
              ip_risk: 'low',
              unlock_platforms: ['NF', 'D+', 'TT', 'GPT', 'YT', 'Claude'],
            },
          },
        ],
      }],
    },
    '2026-12-13',
    FX,
    '',
    { reportTypes: ['NQ'] }
  );
  const [s0, s1, s2] = structuredEv.deals[0].servers;
  assert.equal(api.getSpecHighlightKind('CPU', s0.specs.cpu), 'good');
  assert.equal(s0.specs.routeTier, 'direct');
  assert.equal(s0.specs.routeKind, null);
  assert.equal(s0.specs.route, '普通直连(163/4837/CMI) · 高延迟·重传');
  assert.equal(s0.specs.unlock, 'NF/GPT/TT/YT');

  assert.equal(s1.specs.routeTier, 'detour');
  assert.equal(s1.specs.routeKind, 'warn');
  assert.deepEqual(s1.specs.ipChips, [
    { text: '原生IP', kind: 'good' },
    { text: '中风险', kind: null },
  ]);
  assert.equal(s1.specs.unlock, 'TT/GPT/YT · NF仅自制');

  assert.equal(s2.specs.routeTier, 'optimized');
  assert.equal(s2.specs.routeKind, null); // NQ badge alone cannot verify one server in a bundle
  assert.equal(s2.specs.routeSource, 'reference');
  assert.equal(s2.specs.route, 'CN2 GIA / 9929 / CMIN2');
  assert.deepEqual(s2.specs.ipChips, [
    { text: '广播IP', kind: null },
    { text: '低风险', kind: 'good' },
  ]);
  assert.equal(s2.specs.unlock, 'NF/D+/TT/GPT/YT/Claude');
  assert.equal(s2.specs.unlockKind, null);
});

test('route highlight never falsely paints plain 163/4837/CMI blue and handles EPYC 9575F + unknown IP quality', () => {
  assert.equal(api.getSpecHighlightKind('线路', '三网回程 HE->163/4837/CMI，延迟约240-330ms，部分重传'), null);
  assert.equal(api.getSpecHighlightKind('线路', '三网回程联通 AS4837'), 'route');
  assert.equal(api.getSpecHighlightKind('线路', 'CN2 GIA / 9929 / CMIN2'), 'route');
  assert.equal(api.getSpecHighlightKind('CPU', 'AMD EPYC 9575F 4核'), 'good');
  assert.equal(api.getSpecHighlightKind('IP质量', 'ATT家宽·质量未知'), null);
  assert.equal(api.getSpecHighlightKind('IP', '部分库高风险'), 'amber');
  assert.equal(api.getSpecHighlightKind('IP', '仅IPv6'), 'amber');
});

test('title sold prefix 【出了】, buy-post 卖家称 scrubbing, and 被墙 pitfall deduplication work cleanly', () => {
  const soldEv = api.evaluateTradeAnalysis(
    { trade_type: 'sell', trade_status: 'active', deals: [{ status: 'active', servers: [{ label: '干杯ATT' }] }] },
    '2026-12-13',
    FX,
    '',
    { postText: '【出了】剩余价值+10出干杯att家宽4号线' }
  );
  assert.equal(soldEv.tradeStatus, 'sold');

  const buyEv = api.evaluateTradeAnalysis(
    {
      trade_type: 'buy',
      deals: [{
        trade_type: 'buy',
        servers: [{ label: 'Lightlayer', specs: { route: '三网优化（卖家称）', ip_quality: '卖家要求原生IP' } }],
      }],
    },
    '2026-12-13',
    FX
  );
  assert.equal(buyEv.deals[0].servers[0].specs.route, '三网优化');
  assert.doesNotMatch(buyEv.deals[0].servers[0].specs.ipQuality, /卖家/);

  const bundleEv = api.evaluateTradeAnalysis(
    {
      trade_type: 'sell',
      pitfalls: ['非原邮', 'dc6 被墙', '其中一个 megabox 被墙'],
      deals: [{
        is_bundled: true,
        servers: [
          { label: 'Megabox', specs: { ip_flags: ['被墙'] }, pitfalls: ['被墙'] },
          { label: 'DC6', specs: { ip_flags: ['被墙'] }, pitfalls: ['被墙'] },
        ],
      }],
    },
    '2026-12-13',
    FX
  );
  assert.deepEqual(bundleEv.deals[0].servers[0].pitfalls, []);
  assert.deepEqual(bundleEv.deals[0].servers[1].pitfalls, []);
  assert.deepEqual(bundleEv.pitfalls, ['非原邮']);
  assert.deepEqual(bundleEv.deals[0].servers[0].specs.ipChips, [{ text: '被墙', kind: 'warn' }]);

  // Route terms leaked into legacy ip_quality (e.g. "卖家称三网优化") never stay in IP
  const evoxt = api.evaluateTradeAnalysis(
    { trade_type: 'sell', deals: [{ servers: [{ label: 'Evoxt', specs: { route: '三网优化', ip_quality: '卖家称三网优化' } }] }] },
    '2026-12-13',
    FX
  );
  assert.equal(evoxt.deals[0].servers[0].specs.ipQuality, null);
  assert.deepEqual(evoxt.deals[0].servers[0].specs.ipChips, []);

  // Unverified pre-order ATT residential IP merges 家宽+ATT家宽, drops duplicate 线路=家宽, and stays neutral
  const preorder = api.evaluateTradeAnalysis(
    { trade_type: 'sell', deals: [{ servers: [{ label: 'Blossom', specs: { route_tags: ['家宽'], ip_flags: ['家宽'], ip_risk: 'unknown', ip_note: 'ATT家宽' } }] }] },
    '2026-12-13',
    FX,
    '',
    { reportTypes: [], imageCount: 0 }
  );
  assert.deepEqual(preorder.deals[0].servers[0].specs.ipChips, [{ text: 'ATT家宽', kind: null }]);
  assert.equal(preorder.deals[0].servers[0].specs.route, null);

  // Per-server pitfalls like "megaboxip被墙" / "dc6被墙" dedup when IP already shows 被墙
  const splitWall = api.evaluateTradeAnalysis(
    {
      trade_type: 'sell',
      deals: [{
        servers: [{ label: '搬瓦工 megabox', specs: { ip_flags: ['被墙'] }, pitfalls: ['megaboxip被墙'] }],
      }],
    },
    '2026-12-13',
    FX
  );
  assert.deepEqual(splitWall.deals[0].servers[0].pitfalls, []);
  assert.deepEqual(splitWall.pitfalls, []);
});

test('rent merge guard, premium range formatter, honest unlocks, route detour/empty-opt, cross-item pitfalls, and legacy negations', () => {
  // P1-1: rent merges ONLY when amount, currency, and cycle all match (no deposit/cross-currency/cross-cycle false merge)
  assert.equal(api.canMergeRentWithRenew({ askingTotalCny: null, rawPriceText: '70元/月', renewDisplay: { cny: 100, cycleLabel: '月付', origText: null } }), false);
  assert.equal(api.canMergeRentWithRenew({ askingTotalCny: null, rawPriceText: '100元/季', renewDisplay: { cny: 100, cycleLabel: '月付', origText: null } }), false);
  assert.equal(api.canMergeRentWithRenew({ askingTotalCny: null, rawPriceText: '100元/月', renewDisplay: { cny: 670, cycleLabel: '月付', origText: '$100' } }), false);
  assert.equal(api.canMergeRentWithRenew({ askingTotalCny: null, rawPriceText: '99元/月', renewDisplay: { cny: 100, cycleLabel: '月付', origText: null } }), false);
  assert.equal(api.canMergeRentWithRenew({ askingTotalCny: null, rawPriceText: '月租70元，押金100元', renewDisplay: { cny: 100, cycleLabel: '月付', origText: null } }), false);
  assert.equal(api.canMergeRentWithRenew({ askingTotalCny: null, rawPriceText: '原价出租，押金200元', renewDisplay: { cny: 100, cycleLabel: '月付', origText: null } }), false);
  assert.equal(api.canMergeRentWithRenew({ askingTotalCny: null, rawPriceText: '原价出租 99刀/月', renewDisplay: { cny: 662.86, cycleLabel: '月付', origText: '$99' } }), true);
  assert.equal(api.canMergeRentWithRenew({ askingTotalCny: null, rawPriceText: '$99/月', renewDisplay: { cny: 662.86, cycleLabel: '月付', origText: '$99' } }), true);
  assert.equal(api.canMergeRentWithRenew({ askingTotalCny: null, rawPriceText: '799元/月', renewDisplay: { cny: 799, cycleLabel: '月付', origText: null } }), true);

  // P1-2: collapsed summary shares formatPremiumDisplay for both positive and discount ranges
  const rangePrem = api.formatPremiumDisplay({ premiumCny: 0, premiumMaxCny: 200 }, true);
  assert.equal(rangePrem.isPar, false);
  assert.equal(rangePrem.valText, '¥0~200');
  assert.equal(rangePrem.tone, 'red');
  const discRange = api.formatPremiumDisplay({ premiumCny: -10, premiumMaxCny: -30 }, false);
  assert.equal(discRange.isDiscount, true);
  assert.equal(discRange.label, '折价');
  assert.equal(discRange.tone, 'green');
  const parPrem = api.formatPremiumDisplay({ premiumCny: 0, premiumMaxCny: null }, false);
  assert.equal(parPrem.isPar, true);
  assert.equal(parPrem.valText, '原价');
  assert.equal(parPrem.tone, 'green');

  // P1-3: negative legacy unlocks (including 未全解锁) and 5-platform partial unlocks never falsely claim 全解锁
  const negUnlock = api.normalizeStructuredSpecs({ unlock: 'Netflix 未解锁，ChatGPT 不可用' });
  assert.equal(negUnlock.unlock, null);
  assert.equal(api.normalizeStructuredSpecs({ unlock: '未全解锁' }).unlock, null);
  const fiveOfSix = api.normalizeStructuredSpecs({ unlock_platforms: ['NF', 'D+', 'TT', 'GPT', 'YT'], unlock_note: 'Claude受限' });
  assert.equal(fiveOfSix.unlock, 'NF/D+/TT/GPT/YT · Claude受限');
  assert.equal(fiveOfSix.unlockKind, null);
  const explicitAll = api.normalizeStructuredSpecs({ unlock_platforms: ['全解锁'] });
  assert.equal(explicitAll.unlock, '全解锁');
  assert.equal(explicitAll.unlockKind, 'good');

  // P1-4: detour + 163/4837/CMI keeps detour (warn), and optimized with empty tags renders 优化线路
  const detourPlain = api.normalizeStructuredSpecs({ route_tier: 'detour', route_tags: ['163', '4837', 'CMI'] });
  assert.equal(detourPlain.routeTier, 'detour');
  assert.equal(detourPlain.routeKind, 'warn');
  assert.equal(detourPlain.route, '绕路(163/4837/CMI)');
  const bareOpt = api.normalizeStructuredSpecs({ route_tier: 'optimized', route_tags: [] });
  assert.equal(bareOpt.route, '优化线路');
  assert.equal(bareOpt.routeKind, 'route');

  // P1-5: cross-item pitfalls keep distinct flag per server
  const crossEv = api.evaluateTradeAnalysis(
    {
      trade_type: 'sell',
      pitfalls: ['Alpha送中', 'Beta被墙'],
      deals: [{
        is_bundled: true,
        servers: [
          { label: 'Alpha', specs: { ip_flags: ['被墙'] } },
          { label: 'Beta', specs: { ip_flags: ['送中'] } },
        ],
      }],
    },
    '2026-12-13',
    FX
  );
  assert.deepEqual(crossEv.pitfalls, ['Alpha送中', 'Beta被墙']);

  // P2-1: legacy negations never emit positive/high-risk chips and 质量未知 stays neutral even with report
  const negLegacy = api.normalizeStructuredSpecs({ ip_quality: '非原生、非家宽、无高风险' });
  assert.deepEqual(negLegacy.ipFlags, []);
  assert.equal(negLegacy.ipRisk, 'unknown');
  const unknownWithReport = api.evaluateTradeAnalysis(
    { trade_type: 'sell', deals: [{ servers: [{ label: 'Blossom', specs: { ip_quality: 'ATT家宽·质量未知' } }] }] },
    '2026-12-13',
    FX,
    '',
    { reportTypes: ['TQ'] }
  );
  assert.deepEqual(unknownWithReport.deals[0].servers[0].specs.ipChips, [{ text: 'ATT家宽', kind: null }]);
});

test('universal pricing invariants: retail price, baseline+tip, bare remaining amount vs days, unit*qty, buy caps, and IPv4 guard', () => {
  // 1. Retail/pasted foreign lifetime price ($75) must not override leading CNY ask with transfer words (390工单改油出)
  const [retail] = evaluatePost('390工单改油出邮局终身 250g\n75美元\n终身计划 - 一次性购买', [{
    pricing: { price_mode: 'total', amount: 75, currency: 'USD' },
    servers: [{ label: '邮局终身 250G', billing: { cycle: 'onetime', renew_price: 75, currency: 'USD', price_source: 'post' } }],
  }]);
  assert.equal(retail.computed.askingTotalCny, 390);
  assert.equal(retail.computed.priceMode, 'total');

  // 2. Baseline number + non-numeric tip (118+包烟钱) must NOT double as +¥118 premium
  const [tip] = evaluatePost('求购 永久续费118，给118+包烟钱', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 118, currency: 'CNY', stated_residual_cny: 118 },
    servers: [{ label: '续费118款', billing: { renew_price: 118, currency: 'CNY', cycle: 'annual', price_source: 'post' } }],
  }], 'buy');
  assert.equal(tip.computed.priceMode, 'negotiable');
  assert.equal(tip.computed.premiumCny, null);
  assert.equal(tip.computed.rawPriceText, '118+包烟钱');

  // Legitimate equal residual & explicit premium ("剩余价值100，溢价100") still works
  const [legitSame] = evaluatePost('出机器 剩余价值100元，溢价100出', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 100, currency: 'CNY', stated_residual_cny: 100 },
    servers: [{ label: '机器' }],
  }]);
  assert.equal(legitSame.computed.priceMode, 'residual_plus_premium');
  assert.equal(legitSame.computed.premiumCny, 100);

  // 3. Bare "剩余200" without day unit must NOT become both ¥200 and 200 days
  const [bareRem] = evaluatePost('出VPS，剩余200', [{
    pricing: { price_mode: 'residual_only', stated_residual_cny: 200 },
    servers: [{ label: 'VPS', billing: { renew_price: 300, currency: 'CNY', cycle: 'annual', remaining_days: 200, price_source: 'post' } }],
  }]);
  assert.equal(bareRem.servers[0].computed.remainingDays, null);
  assert.equal(bareRem.computed.statedResidualCny, 200);

  // Explicit "剩200天" is preserved
  const [explicitDays] = evaluatePost('出VPS，剩余价值200元，剩200天', [{
    pricing: { price_mode: 'residual_only', stated_residual_cny: 200 },
    servers: [{ label: 'VPS', billing: { renew_price: 300, currency: 'CNY', cycle: 'annual', remaining_days: 200, price_source: 'post' } }],
  }]);
  assert.equal(explicitDays.servers[0].computed.remainingDays, 200);

  // 4. Buy shorthand: 剩余收 -> residual_only even if model initially copied 130r/yr into total; 月付200以内 -> preserved in requirements
  const [remBuy] = evaluatePost('剩余收台BestVM HK 130r/yr\nrt', [{
    pricing: { price_mode: 'total', amount: 130, currency: 'CNY' },
    requirements: ['年付130元/年'],
    servers: [{ label: 'BestVM HK', billing: { renew_price: 130, currency: 'CNY', cycle: 'annual', price_source: 'post' } }],
  }], 'buy');
  assert.equal(remBuy.computed.priceMode, 'residual_only');
  assert.equal(remBuy.computed.premiumCny, 0);
  assert.deepEqual(remBuy.requirements, []);

  const [capBuy] = evaluatePost('求购独服，月付200以内', [{
    pricing: { price_mode: 'unknown' },
    servers: [{ label: '独服' }],
  }], 'buy');
  assert.ok(capBuy.requirements.includes('月付200以内'));

  const [multiRenew] = evaluatePost('出机器\n续费 10刀/20刀', [
    { pricing: { price_mode: 'total', amount: 10, currency: 'USD' }, servers: [{ label: 'A' }] },
    { pricing: { price_mode: 'total', amount: 20, currency: 'USD' }, servers: [{ label: 'B' }] },
  ]);
  assert.equal(multiRenew.computed.priceMode, 'unknown');

  // 5. Unit price * quantity (300U/台，收三台) — escrow fee scales by quantity total
  const [qtyBuy] = evaluatePost('收三台，300U/台，中介我出', [{
    quantity: 3,
    is_unit_price: true,
    escrow: { mentioned: true, fee_payer: 'buyer' },
    pricing: { price_mode: 'total', amount: 300, currency: 'USDT' },
    servers: [{ label: 'VPS' }],
  }], 'buy');
  assert.equal(qtyBuy.computed.priceLabel, '单台预算');
  assert.equal(qtyBuy.computed.quantity, 3);
  assert.equal(qtyBuy.computed.isUnitPrice, true);
  assert.equal(qtyBuy.computed.escrow.feeCny, Number((Number((qtyBuy.computed.askingTotalCny * 3).toFixed(2)) * 0.05).toFixed(2)));

  // 6. Explicit IPv4 in server label/post strips hallucinated 仅IPv6, while IPv6 Only keeps it
  const [v4Guard] = evaluatePost('出 KVM IPv4 VPS', [{
    servers: [{ label: 'KVM IPv4 1C1G', specs: { ip_flags: ['仅IPv6'] } }],
  }]);
  assert.deepEqual(v4Guard.servers[0].specs.ipFlags, []);
  const [v6Only] = evaluatePost('出 OVH IPv6 Only，无IPv4', [{
    servers: [{ label: 'OVH IPv6 Only', specs: { ip_flags: ['仅IPv6'] } }],
  }]);
  assert.deepEqual(v6Only.servers[0].specs.ipFlags, ['仅IPv6']);

  // 7. Invite chatter stripped cleanly from rawPriceText
  const [cleanRaw] = evaluatePost('收机器，200左右，有意私信我', [{
    pricing: { price_mode: 'negotiable', raw_price_text: '200左右，有意私信我' },
    servers: [{ label: 'VPS' }],
  }], 'buy');
  assert.equal(cleanRaw.computed.rawPriceText, '200左右');
});

test('settings UX helpers, formula tooltips, and collapsed/idle bar invariants', () => {
  // Preset detection & /models endpoint derivation
  assert.equal(api.detectPresetId('https://api.deepseek.com'), 'deepseek_flash');
  assert.equal(api.detectPresetId('https://api.deepseek.com/v1'), 'deepseek_flash');
  assert.equal(api.detectPresetId('https://api.openai.com/v1'), 'openai_compat');
  assert.equal(api.detectPresetId('https://openrouter.ai/api/v1'), 'openrouter');
  assert.equal(api.detectPresetId('https://relay.example.com/v1'), 'custom');
  assert.equal(api.detectPresetId(''), 'custom');

  assert.equal(api.resolveModelsEndpointUrl('https://api.deepseek.com'), 'https://api.deepseek.com/models');
  assert.equal(api.resolveModelsEndpointUrl('https://api.openai.com/v1'), 'https://api.openai.com/v1/models');
  assert.equal(api.resolveModelsEndpointUrl('https://openrouter.ai/api/v1'), 'https://openrouter.ai/api/v1/models');
  assert.equal(api.resolveModelsEndpointUrl('https://relay.example.com/v1/chat/completions'), 'https://relay.example.com/v1/models');
  assert.equal(api.resolveModelsEndpointUrl('https://relay.example.com'), 'https://relay.example.com/v1/models');
  assert.equal(api.resolveModelsEndpointUrl('not-a-url'), null);

  // Formula tooltips for residual and premium (including stated premium discrepancy & balance)
  const [dmit] = evaluatePost('溢价160出DMIT 月付10.9刀 2027-01-09到期 总价260', [{
    pricing: { price_mode: 'total', amount: 260, currency: 'CNY', stated_premium: 160, stated_premium_currency: 'CNY' },
    servers: [{ label: 'DMIT', billing: { price_source: 'post', renew_price: 10.9, currency: 'USD', cycle: 'monthly', remaining_days: 27, invoice_status: 'paid' } }],
  }]);
  const resTip = api.formatResidualTooltip(dmit);
  const premTip = api.formatPremiumTooltip(dmit);
  assert.ok(resTip && resTip.includes('$10.9') && resTip.includes('27/30天'), `unexpected resTip: ${resTip}`);
  assert.ok(premTip && premTip.includes('总价 ¥260') && premTip.includes('残值') && premTip.includes('卖家标称 +¥160'), `unexpected premTip: ${premTip}`);

  const [balDeal] = evaluatePost('总价280出机器，带余额50刀，月付10刀剩15天', [{
    account_balance: 50,
    account_balance_currency: 'USD',
    pricing: { price_mode: 'total', amount: 280, currency: 'CNY' },
    servers: [{ label: 'VPS', billing: { price_source: 'post', renew_price: 10, currency: 'USD', cycle: 'monthly', remaining_days: 15, invoice_status: 'paid' } }],
  }]);
  const balPremTip = api.formatPremiumTooltip(balDeal);
  assert.ok(balPremTip && balPremTip.includes('残值') && balPremTip.includes('余额'), `unexpected balPremTip: ${balPremTip}`);

  // UI invariants
  const src = fs.readFileSync(new URL('../nodeseek-trade-ai.user.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /<span class="bar-summary-hint">点击展开<\/span>/);
  assert.match(src, /id="nsta-expand-bar"[^>]*title="展开"/);
  assert.match(src, /未配置 Key/);
  const idleBlock = src.slice(src.indexOf("if (state.view === 'collapsed')"), src.indexOf('function updateProgress'));
  assert.match(idleBlock, /<div class="idle-entry">/);
  assert.match(idleBlock, /class="btn btn-idle" id="nsta-analyze"/);
  assert.doesNotMatch(idleBlock.slice(idleBlock.indexOf('const hasApiKey')), /class="bar"|bar-brand/);
  assert.match(src, /<details class="adv-details" id="nsta-adv-details">/);
  const fetchBlock = src.slice(src.indexOf("querySelector('#nsta-fetch-models')"), src.indexOf("querySelector('#nsta-save-settings')"));
  assert.doesNotMatch(fetchBlock, /\brender\(\)/);
  assert.match(fetchBlock, /updateTestStatusInPlace/);
  assert.match(fetchBlock, /seq !== modelFetchSeq/);
  const collapsedBlock = src.slice(src.indexOf('function renderCollapsedSummary'), src.indexOf('function renderMain'));
  assert.match(collapsedBlock, /ev\.tradeStatus === 'trading'/);
  assert.match(collapsedBlock, /ev\.tradeStatus === 'closed'/);
});

test('collision and synonym regressions: bundle total, cross-item renewal, foreign deal, equal residual+premium, push dedup, multi-buy +N, sold 19出了, unlock dedup', () => {
  // P0-1: Bundled total with per-machine renewal must NOT multiply by quantity
  for (const modelUnitFlag of [false, true]) {
    const [bundled] = evaluatePost('出两台 VPS，每台年付100元，打包总价300，走中介', [{
      is_bundled: true,
      quantity: 2,
      is_unit_price: modelUnitFlag,
      escrow: { mentioned: true, fee_payer: 'buyer' },
      pricing: { price_mode: 'total', amount: 300, currency: 'CNY' },
      servers: [
        { label: 'VPS A', billing: { renew_price: 100, currency: 'CNY', cycle: 'annual', price_source: 'post' } },
        { label: 'VPS B', billing: { renew_price: 100, currency: 'CNY', cycle: 'annual', price_source: 'post' } },
      ],
    }]);
    assert.equal(bundled.computed.askingTotalCny, 300);
    assert.equal(bundled.computed.isUnitPrice, false);
    assert.equal(bundled.computed.quantity, null);
    assert.equal(bundled.computed.escrow.feeCny, 15);
  }

  // P0-2: Cross-item renewal amount colliding with another item's sale price must NOT delete the sale price
  const [itemA, itemB] = evaluatePost('A 年付100元，售价80元；B 年付60元，100元转让', [
    { pricing: { price_mode: 'total', amount: 80, currency: 'CNY' }, servers: [{ label: 'A', billing: { renew_price: 100, currency: 'CNY', cycle: 'annual', price_source: 'post' } }] },
    { pricing: { price_mode: 'total', amount: 100, currency: 'CNY' }, servers: [{ label: 'B', billing: { renew_price: 60, currency: 'CNY', cycle: 'annual', price_source: 'post' } }] },
  ]);
  assert.equal(itemA.computed.askingTotalCny, 80);
  assert.equal(itemB.computed.askingTotalCny, 100);

  // Even without 转让 verb, A's renewal 100 must not erase B's price 100
  const [, itemBNoVerb] = evaluatePost('A 年付100元，售价80元；B 年付60元，100元', [
    { pricing: { price_mode: 'total', amount: 80, currency: 'CNY' }, servers: [{ label: 'A', billing: { renew_price: 100, currency: 'CNY', cycle: 'annual', price_source: 'post' } }] },
    { pricing: { price_mode: 'total', amount: 100, currency: 'CNY' }, servers: [{ label: 'B', billing: { renew_price: 60, currency: 'CNY', cycle: 'annual', price_source: 'post' } }] },
  ]);
  assert.equal(itemBNoVerb.computed.askingTotalCny, 100);

  // P1-1: Foreign transaction outcome price must NOT be overwritten by leading CNY title ask
  const [fxSold] = evaluatePost('300出VPS，已成交30刀', [{
    pricing: { price_mode: 'total', amount: 30, currency: 'USD' },
    servers: [{ label: 'VPS' }],
  }]);
  assert.equal(fxSold.computed.askingTotalCny, 200.76);

  // P1-2: Equal residual and premium ("残值50+50出") must be preserved
  const [eqPrem] = evaluatePost('残值50+50出，剩余50天', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 50, currency: 'CNY', stated_residual_cny: 50 },
    servers: [{ label: 'VPS', billing: { renew_price: 365, currency: 'CNY', cycle: 'annual', remaining_days: 50, price_source: 'post' } }],
  }]);
  assert.equal(eqPrem.computed.priceMode, 'residual_plus_premium');
  assert.equal(eqPrem.computed.premiumCny, 50);
  assert.equal(eqPrem.computed.askingTotalCny, 100);

  // Push fee double-counting & synonym "+" immunity ("口令红包+转移码")
  const [pushUnknown] = evaluatePost('20元 Push 出，口令红包+转移码', [{
    pricing: { price_mode: 'unknown' },
    extra_buyer_fee: 20,
    extra_buyer_fee_currency: 'CNY',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'VPS' }],
  }]);
  assert.equal(pushUnknown.computed.askingTotalCny, 20);
  assert.equal(pushUnknown.computed.extraFee, null);
  assert.equal(pushUnknown.computed.pushFeeStatus, 'unknown');

  const [pushDup] = evaluatePost('已出 20元 push 出bero 4.9o 七天款\n20元 push 出bero 4.9o 七天款', [{
    pricing: { price_mode: 'total', amount: 20, currency: 'CNY' },
    extra_buyer_fee: 20,
    extra_buyer_fee_currency: 'CNY',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'VPS' }],
  }]);
  assert.equal(pushDup.computed.askingTotalCny, 20);
  assert.equal(pushDup.computed.extraFee, null);
  assert.equal(pushDup.computed.pushFeeStatus, 'unknown');

  // Top-level buyer_pays must not leak back after "20元 push 出" clears it
  const topLeakRes = api.evaluateTradeAnalysis({
    is_trade_post: true,
    trade_type: 'sell',
    trade_status: 'sold',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    deals: [{
      pricing: { price_mode: 'unknown' },
      extra_buyer_fee: 20,
      extra_buyer_fee_currency: 'CNY',
      push_fee_status: 'buyer_pays',
      servers: [{ label: 'Bero 4.9o' }],
    }],
  }, '2026-12-14', FX, null, { postText: '【已出】20元 push 出bero 4.9o 七天款\n口令红包+转移码' });
  assert.equal(topLeakRes.deals[0].computed.askingTotalCny, 20);
  assert.equal(topLeakRes.deals[0].computed.extraFee, null);
  assert.equal(topLeakRes.deals[0].computed.pushFeeStatus, 'unknown');
  assert.equal(topLeakRes.deals[0].computed.transferDisplay, '官方Push');

  // Genuine separate equal Push fee is still preserved
  const [pushReal] = evaluatePost('20元出，另付20元push费', [{
    pricing: { price_mode: 'total', amount: 20, currency: 'CNY' },
    extra_buyer_fee: 20,
    extra_buyer_fee_currency: 'CNY',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'VPS' }],
  }]);
  assert.equal(pushReal.computed.askingTotalCny, 20);
  assert.equal(pushReal.computed.extraFee, 20);
  assert.equal(pushReal.computed.pushFeeStatus, 'buyer_pays');

  // Multi-tier buy +N / +N~M premiums must convert from total to residual_plus_premium
  const [origBuy, changeBuy] = evaluatePost('收 DMIT\n原邮 +1400\n改邮 +1000', [
    { pricing: { price_mode: 'total', amount: 1400, currency: 'CNY' }, servers: [{ label: '原邮' }] },
    { pricing: { price_mode: 'total', amount: 1000, currency: 'CNY' }, servers: [{ label: '改邮' }] },
  ], 'buy');
  assert.equal(origBuy.computed.priceMode, 'residual_plus_premium');
  assert.equal(origBuy.computed.premiumCny, 1400);
  assert.equal(changeBuy.computed.priceMode, 'residual_plus_premium');
  assert.equal(changeBuy.computed.premiumCny, 1000);

  const [r1, r2, r3] = evaluatePost('收三款\nA +150\nB +50～80\nC +100～200', [
    { pricing: { price_mode: 'total', amount: 150, currency: 'CNY' }, servers: [{ label: 'A' }] },
    { pricing: { price_mode: 'total', amount: 50, amount_max: 80, currency: 'CNY' }, servers: [{ label: 'B' }] },
    { pricing: { price_mode: 'total', amount: 100, amount_max: 200, currency: 'CNY' }, servers: [{ label: 'C' }] },
  ], 'buy');
  assert.equal(r1.computed.priceMode, 'residual_plus_premium');
  assert.equal(r1.computed.premiumCny, 150);
  assert.equal(r2.computed.priceMode, 'residual_plus_premium');
  assert.equal(r2.computed.premiumCny, 50);
  assert.equal(r2.computed.premiumMaxCny, 80);
  assert.equal(r3.computed.priceMode, 'residual_plus_premium');
  assert.equal(r3.computed.premiumCny, 100);
  assert.equal(r3.computed.premiumMaxCny, 200);

  // Colloquial sold update "19出了" overrides older ask 25
  const [sold19] = evaluatePost('25出小鸡\n19出了', [{
    pricing: { price_mode: 'total', amount: 25, currency: 'CNY' },
    servers: [{ label: '小鸡' }],
  }]);
  assert.equal(sold19.status, 'sold');
  assert.equal(sold19.computed.askingTotalCny, 19);

  // Unlock self-contradiction: D+ in unlock_note as 待支持 strips D+ from unlocked platforms
  const [unlockClean] = evaluatePost('出 VPS', [{
    servers: [{ label: 'VPS', specs: { unlock_platforms: ['NF', 'D+', 'GPT'], unlock_note: 'D+待支持' } }],
  }]);
  assert.equal(unlockClean.servers[0].specs.unlock, 'NF/GPT · D+待支持');
});

test('bundle residual count, explicit discounted price priority, arithmetic Push inclusion, market quote filter, and concurrent image fetch', async () => {
  // 1a. Identical 2-machine bundle (#1122968): single stays 1x, bundled scales 2x
  const [singleVm, bundleVm] = evaluatePost(
    '明盘出2台一样的Virmach有要的6块钱口令红包一台，两台10元打包。\n年付 16.69刀/年\n到期 2026/12/20',
    [
      { title: '单台出', is_bundled: false, pricing: { price_mode: 'total', amount: 6, currency: 'CNY' }, servers: [{ label: 'Virmach', billing: { renew_price: 16.69, currency: 'USD', cycle: 'annual', remaining_days: 6, price_source: 'post' } }] },
      { title: '两台打包', is_bundled: true, pricing: { price_mode: 'total', amount: 10, currency: 'CNY' }, servers: [{ label: 'Virmach', billing: { renew_price: 16.69, currency: 'USD', cycle: 'annual', remaining_days: 6, price_source: 'post' } }] },
    ]
  );
  assert.equal(singleVm.computed.machineResidualCny, 1.84);
  assert.equal(bundleVm.computed.bundledIdenticalCount, 2);
  assert.equal(bundleVm.computed.machineResidualCny, 3.68);
  assert.equal(bundleVm.computed.premiumCny, 6.32);

  // 1b. Account 1号4机 bundle (#1106906) with only 1 server residual must NOT compute full bundle premium
  const [acct4] = evaluatePost(
    '【出】明盘出 1号4机 搬瓦工 US The DC9 Plan 750G 年付$35.42\n如题。明盘5500',
    [{
      is_bundled: true,
      pricing: { price_mode: 'total', amount: 5500, currency: 'CNY' },
      servers: [{ label: '搬瓦工 DC9', billing: { renew_price: 35.42, currency: 'USD', cycle: 'annual', remaining_days: 100, price_source: 'post' } }],
    }]
  );
  assert.equal(acct4.computed.askingTotalCny, 5500);
  assert.equal(acct4.computed.machineResidualCny, null);
  assert.ok(acct4.computed.partialResidualCny > 0);
  assert.equal(acct4.computed.residualKnownCount, 1);
  assert.equal(acct4.computed.residualTotalCount, 4);
  assert.equal(acct4.computed.premiumCny, null);
  assert.equal(acct4.computed.premiumPending, true);

  // 2. Seller explicit discounted ask beats dynamic proration (#1092644 & #1126655)
  const [disc86] = evaluatePost('折价8折出 Cloudcone\n到期 27/7/8 剩余价值¥108 可8折出 86', [{
    pricing: { price_mode: 'residual_discount_rate', discount_rate: 0.8 },
    servers: [{ label: 'Cloudcone', billing: { renew_price: 24, currency: 'USD', cycle: 'annual', remaining_days: 206, price_source: 'post' } }],
  }]);
  assert.equal(disc86.computed.askingTotalCny, 86);

  const [disc267] = evaluatePost('剩余价值约 296 元。按九折267元出，改邮出', [{
    pricing: { price_mode: 'residual_discount_rate', discount_rate: 0.9 },
    servers: [{ label: '搬瓦工 DC9', billing: { renew_price: 49.9, currency: 'USD', cycle: 'quarterly', remaining_days: 79, price_source: 'post' } }],
  }]);
  assert.equal(disc267.computed.askingTotalCny, 267);

  // Explicit amount inside residual_discount_rate also wins (without confusing discount number 8 for ¥8)
  const [discAmt] = evaluatePost('折扣出 VPS', [{
    pricing: { price_mode: 'residual_discount_rate', discount_rate: 0.8, amount: 86, currency: 'CNY' },
    servers: [{ label: 'VPS', billing: { renew_price: 365, currency: 'CNY', cycle: 'annual', remaining_days: 100, price_source: 'post' } }],
  }]);
  assert.equal(discAmt.computed.askingTotalCny, 86);
  const [discNumTrap] = evaluatePost('8折出 VPS', [{
    pricing: { price_mode: 'residual_discount_rate', discount_rate: 0.8, amount: 8, currency: 'CNY' },
    servers: [{ label: 'VPS', billing: { renew_price: 365, currency: 'CNY', cycle: 'annual', remaining_days: 100, price_source: 'post' } }],
  }]);
  assert.equal(discNumTrap.computed.askingTotalCny, 80);

  // 3. Arithmetic Push fee conservation (#1095366): 15 + 10 + 5 = 30 -> Push fee already included
  const [pushSum] = evaluatePost('剩余24天 剩余价值是15，push费用10块。 30元出~ 相当于溢价5块~', [{
    pricing: { price_mode: 'total', amount: 30, currency: 'CNY', stated_residual_cny: 15, stated_premium: 5, stated_premium_currency: 'CNY' },
    extra_buyer_fee: 10,
    extra_buyer_fee_currency: 'CNY',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'ISVORO', billing: { renew_price: 18.75, currency: 'CNY', cycle: 'monthly', remaining_days: 24, price_source: 'post' } }],
  }]);
  assert.equal(pushSum.computed.askingTotalCny, 30);
  assert.equal(pushSum.computed.includedFeeCny, 10);
  assert.equal(pushSum.computed.machinePriceCny, 20);
  assert.equal(pushSum.computed.extraFee, null);
  assert.equal(pushSum.computed.pushFeeStatus, 'included');
  assert.equal(pushSum.computed.premiumCny, 5);

  // 4. Concurrent image preparation preserves order and uses <= 8000ms timeout
  let maxInFlight = 0;
  let inFlight = 0;
  let seenTimeout = null;
  const imgEntries = ['a', 'b', 'c', 'd'].map((id) => ({ url: `https://img.example.com/${id}.png` }));
  const imgRes = await api.prepareImagesForLlm(imgEntries, api.DEFAULT_CONFIG, null, {
    request: async ({ url, timeout }) => {
      seenTimeout = timeout;
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, url.endsWith('a.png') ? 35 : 10));
      inFlight--;
      return { status: 200, response: { type: 'image/png', url } };
    },
    resize: async (blob) => `data:image/png;base64,${blob.url.slice(-5, -4)}`,
  });
  assert.ok(maxInFlight >= 2, `expected concurrent fetch, maxInFlight=${maxInFlight}`);
  assert.ok(seenTimeout <= 8000, `expected <=8000ms timeout, got ${seenTimeout}`);
  assert.deepEqual(imgRes.images.map((x) => x.url), [
    'data:image/png;base64,a',
    'data:image/png;base64,b',
    'data:image/png;base64,c',
    'data:image/png;base64,d',
  ]);
});

test('multi-deal buy OP escrow payer, 剩余出 residual_only, 共N出 total, and machine+balance split discount price', () => {
  // 1. Multi-deal buy post where OP writes "中介费我出" must assign fee_payer=buyer, never seller
  const buyEscrow = api.evaluateTradeAnalysis({
    is_trade_post: true,
    trade_type: 'buy',
    escrow: { mentioned: true, fee_payer: 'seller' },
    deals: [
      { title: 'Lift S', pricing: { price_mode: 'residual_plus_premium', amount: 400 }, escrow: { mentioned: true, fee_payer: 'seller' }, servers: [{ label: 'Lift S' }] },
      { title: 'Lift M', pricing: { price_mode: 'residual_plus_premium', amount: 300 }, servers: [{ label: 'Lift M' }] },
    ],
  }, '2026-12-14', FX, null, { postText: '收ppflight\nlift s 溢价400\nlift m 溢价300\n中介费我出' });
  assert.equal(buyEscrow.deals[0].computed.escrow.payer, 'buyer');
  assert.equal(buyEscrow.deals[1].computed.escrow.payer, 'buyer');
  assert.match(buyEscrow.deals[0].computed.escrow.label, /买家付中介/);

  // 2. Single sell post with leading "剩余出" recovers residual_only even when pasted Check.Place report contains UTC +0000 / kernel +3659 / ASCII +    5437
  const [remSell] = evaluatePost('剩余出一台PQS 日本CN2原生 续费550/年\nEtc/UTC UTC +0000\nmodule_el8.9.0+3659+9c8643f3\n +    5437     +    1254', [{
    pricing: { price_mode: 'unknown' },
    servers: [{ label: 'PQS', billing: { renew_price: 550, currency: 'CNY', cycle: 'annual', price_source: 'post' } }],
  }]);
  assert.equal(remSell.computed.priceMode, 'residual_only');
  assert.equal(remSell.computed.premiumCny, 0);

  // 3. Explicit joint total "剩余价值13+溢价10 共23出" sets total ¥23 while preserving residual & premium
  const [joint23] = evaluatePost('【已出】vps.taxi 3刀/月\n剩余价值13+溢价10 共23出', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 10, stated_residual_cny: 13 },
    servers: [{ label: 'vps.taxi', billing: { renew_price: 3, currency: 'USD', cycle: 'monthly', price_source: 'post' } }],
  }]);
  assert.equal(joint23.computed.priceMode, 'total');
  assert.equal(joint23.computed.askingTotalCny, 23);
  assert.equal(joint23.computed.statedResidualCny, 13);
  assert.equal(joint23.computed.statedPremiumCny, 10);

  // 4. Machine deal split alongside a separate balance deal still recovers "可8折出 86" (#1092644)
  const [cloudcone, balDeal] = evaluatePost(
    '折价8折出 Cloudcone\n到期 27/7/8 剩余价值¥108 可8折出 86\n需要可以打包75折账号余额 余额还剩$16.95',
    [
      { title: 'Cloudcone Budget', pricing: { price_mode: 'residual_discount_rate', discount_rate: 0.8 }, servers: [{ label: 'Cloudcone', billing: { renew_price: 24, currency: 'USD', cycle: 'annual', remaining_days: 206, price_source: 'post' } }] },
      { title: '账号余额打包', account_balance: 16.95, account_balance_currency: 'USD', pricing: { price_mode: 'residual_discount_rate', discount_rate: 0.75 }, servers: [] },
    ]
  );
  assert.equal(cloudcone.computed.askingTotalCny, 86);
  assert.equal(balDeal.computed.priceMode, 'residual_discount_rate');
});

test('200-post audit invariants: Push-inclusive totals, N push收, verified equations, dual-currency, trailing 已出, multi 剩余出, catalog conflict, quantity decoupling, and OP upgrade filter', () => {
  // 1a. #1120759: 16+6=22元出 -> includedFeeCny=6, extraFee=null, no double Push fee
  const [shandun] = evaluatePost('剩余价值出shandun\n剩余价值出 但需要自己支付1刀push费\n就算6元\n剩余价值16元 16+6=22元出', [{
    pricing: { price_mode: 'total', amount: 22, currency: 'CNY', stated_residual_cny: 16 },
    extra_buyer_fee: 1,
    extra_buyer_fee_currency: 'USD',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'shandun', billing: { renew_price: 3, currency: 'USD', cycle: 'monthly', remaining_days: 22, price_source: 'post' } }],
  }]);
  assert.equal(shandun.computed.askingTotalCny, 22);
  assert.equal(shandun.computed.includedFeeCny, 6);
  assert.equal(shandun.computed.machinePriceCny, 16);
  assert.equal(shandun.computed.extraFee, null);
  assert.equal(shandun.computed.pushFeeStatus, 'included');

  // 1b. #1080744: 转移费用为 300 元，加上机器安装费和 1 个月的月费 395 元，总价合计为 695 元
  const [ovh695] = evaluatePost('出几台 ovh ks5a\n转移费用为 300 元，加上机器安装费和 1 个月的月费 395 元，总价合计为 695 元。', [{
    pricing: { price_mode: 'total', amount: 695, currency: 'CNY' },
    extra_buyer_fee: 300,
    extra_buyer_fee_currency: 'CNY',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'OVH KS-5-A', billing: { renew_price: 26.99, currency: 'EUR', cycle: 'monthly', remaining_days: 22, price_source: 'post' } }],
  }]);
  assert.equal(ovh695.computed.askingTotalCny, 695);
  assert.equal(ovh695.computed.includedFeeCny, 300);
  assert.equal(ovh695.computed.machinePriceCny, 395);
  assert.equal(ovh695.computed.extraFee, null);
  assert.equal(ovh695.computed.pushFeeStatus, 'included');

  // 1c. #1100555 & #1119734: 剩余价值+push出 -> fee included in total, premiumPending=true, not 不包Push
  const [remPush] = evaluatePost('【出】剩余价值+push出台007idc拼团\n剩余价值60\n总价70', [{
    pricing: { price_mode: 'total', amount: 70, currency: 'CNY', stated_residual_cny: 60 },
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: '007idc', billing: { renew_price: 19.9, currency: 'CNY', cycle: 'monthly', remaining_days: 77, price_source: 'post' } }],
  }]);
  assert.equal(remPush.computed.askingTotalCny, 70);
  assert.equal(remPush.computed.premiumCny, null);
  assert.equal(remPush.computed.premiumPending, true);
  assert.match(remPush.computed.transferDisplay, /费用已计入报价/);

  // 1d. #1118130: 75push收一台 -> total budget ¥75, NOT Push fee ¥75
  const [pushBuy] = evaluatePost('75push收一台 BestVM JP BGP-B 月付11r', [{
    pricing: { price_mode: 'unknown' },
    extra_buyer_fee: 75,
    extra_buyer_fee_currency: 'CNY',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'BestVM JP', billing: { renew_price: 11, currency: 'CNY', cycle: 'monthly', price_source: 'post' } }],
  }], 'buy');
  assert.equal(pushBuy.computed.askingTotalCny, 75);
  assert.equal(pushBuy.computed.extraFee, null);
  assert.equal(pushBuy.computed.pushFeeStatus, 'unknown');

  // 2a. #1117939: trailing title "128已出" -> sold total ¥128
  const [trailSold] = evaluatePost('【nq存档】dartnode休斯顿 13.99不限流量 128已出', [{
    pricing: { price_mode: 'unknown' },
    servers: [{ label: 'DartNode' }],
  }]);
  assert.equal(trailSold.status, 'sold');
  assert.equal(trailSold.computed.askingTotalCny, 128);

  // 2b. #1120062 (124+50=174) & #1121001 (买家实付：23.19+8.5+30=61.69元)
  const [eq174] = evaluatePost('【已出】+50 出干杯云家宽\n剩余价值124+50=174', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 50, currency: 'CNY', stated_residual_cny: 124 },
    servers: [{ label: '干杯云' }],
  }]);
  assert.equal(eq174.computed.askingTotalCny, 174);
  assert.equal(eq174.computed.statedResidualCny, 124);
  assert.equal(eq174.computed.statedPremiumCny, 50);

  const [eq61] = evaluatePost('【预出】VMISS\n买家出PUSH（5CAD，约23.19元）\n剩余价值约：8.5元\n溢价：30元\n买家实付：23.19+8.5+30=61.69元', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 30, currency: 'CNY', stated_residual_cny: 8.5 },
    extra_buyer_fee: 5,
    extra_buyer_fee_currency: 'CAD',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'VMISS' }],
  }]);
  assert.equal(eq61.computed.askingTotalCny, 61.69);
  assert.equal(eq61.computed.includedFeeCny, 23.19);
  assert.equal(eq61.computed.extraFee, null);

  // 2c. #1120937: 总价210u/1500r -> prefer explicit CNY ¥1500 and keep 210 USDT note
  const [dual1500] = evaluatePost('出机，dmit.corona，总价210u/1500r\n总价210u或者1500，优先u支付', [{
    pricing: { price_mode: 'total', amount: 210, currency: 'USDT' },
    servers: [{ label: 'DMIT Corona' }],
  }]);
  assert.equal(dual1500.computed.askingTotalCny, 1500);
  assert.ok(dual1500.requirements.some((r) => /210\s*USDT/i.test(r)));

  // 2d. #1120410: multi-item title "剩余不包push出两台datawave" -> both residual_only
  const [dw1, dw2] = evaluatePost('剩余不包push出两台datawave（HK和JP STD）\nhk 20r/月\njp 21.6r/月', [
    { pricing: { price_mode: 'unknown' }, servers: [{ label: 'HK', billing: { renew_price: 20, currency: 'CNY', cycle: 'monthly', remaining_days: 18, price_source: 'post' } }] },
    { pricing: { price_mode: 'unknown' }, servers: [{ label: 'JP', billing: { renew_price: 21.6, currency: 'CNY', cycle: 'monthly', remaining_days: 4, price_source: 'post' } }] },
  ]);
  assert.equal(dw1.computed.priceMode, 'residual_only');
  assert.equal(dw2.computed.priceMode, 'residual_only');
  assert.ok(dw1.computed.askingTotalCny > 0 && dw2.computed.askingTotalCny > 0);

  // 3. #1119798: catalog $4.80 entry conflicts with explicit title "17刀款" -> stripped
  const [catConflict] = evaluatePost('【已收17刀款】V6vps 折扣款', [{
    pricing: { price_mode: 'unknown' },
    servers: [{
      label: 'V6VPS LXC',
      spec_source: 'catalog',
      specs: { cpu: '1C', memory: '0.5G' },
      billing: { renew_price: 4.8, currency: 'USD', cycle: 'annual', price_source: 'catalog' },
    }],
  }], 'buy');
  assert.equal(catConflict.servers[0].computed.renewPrice, null);
  assert.equal(catConflict.servers[0].specs.cpu, null);

  // 4. #1108904: decoupled display quantity works without isUnitPrice and never multiplies non-unit escrow
  const [de4, us2] = evaluatePost('【收】netcup rs4000 g12 需要4台德国 2台美东', [
    { title: '德国', quantity: 4, is_unit_price: false, pricing: { price_mode: 'unknown' }, servers: [{ label: 'RS4000 德国' }] },
    { title: '美东', quantity: 2, is_unit_price: false, pricing: { price_mode: 'unknown' }, servers: [{ label: 'RS4000 美东' }] },
  ], 'buy');
  assert.equal(de4.computed.quantity, 4);
  assert.equal(de4.computed.isUnitPrice, false);
  assert.equal(us2.computed.quantity, 2);
  assert.equal(us2.computed.isUnitPrice, false);

  const [nonUnitEscrow] = evaluatePost('出两台 VPS，共总价200元，走中介', [{
    quantity: 2,
    is_unit_price: false,
    escrow: { mentioned: true, fee_payer: 'buyer' },
    pricing: { price_mode: 'total', amount: 200, currency: 'CNY' },
    servers: [{ label: 'VPS' }],
  }]);
  assert.equal(nonUnitEscrow.computed.escrow.feeCny, 10);
});

test('counterexample guards: non-sale equations, explicit buyer-pays Push, labeled 成交价, multi-item catalog isolation, duration slash, and OP reply active offers', () => {
  // P0-1: Non-sale equations (cost, disk size, deposit) must NEVER fabricate asking totals
  const [costEq] = evaluatePost('出 VPS\n成本 100+20=120元，价格私聊', [{ pricing: { price_mode: 'unknown' }, servers: [{ label: 'VPS' }] }]);
  assert.equal(costEq.computed.priceMode, 'unknown');
  assert.equal(costEq.computed.askingTotalCny, null);

  const [diskEq] = evaluatePost('出 VPS\n硬盘 40+20=60 GB，价格私聊', [{ pricing: { price_mode: 'unknown' }, servers: [{ label: 'VPS' }] }]);
  assert.equal(diskEq.computed.priceMode, 'unknown');
  assert.equal(diskEq.computed.askingTotalCny, null);

  const [depEq] = evaluatePost('剩余出 VPS\n押金 10+10=20，剩余出', [{
    pricing: { price_mode: 'residual_only' },
    servers: [{ label: 'VPS', billing: { renew_price: 100, currency: 'CNY', cycle: 'annual', remaining_days: 100, price_source: 'post' } }],
  }]);
  assert.equal(depEq.computed.priceMode, 'residual_only');

  // 3-term sum with an unrelated install fee ¥10 must NOT wipe a separately paid ¥20 Push fee
  const [installVsPush] = evaluatePost('出 VPS\n剩余60，溢价30，安装费10，合计60+30+10=100元，Push费20元另付。', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 30, currency: 'CNY', stated_residual_cny: 60 },
    extra_buyer_fee: 20,
    extra_buyer_fee_currency: 'CNY',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'VPS' }],
  }]);
  assert.equal(installVsPush.computed.askingTotalCny, 100);
  assert.equal(installVsPush.computed.extraFee, 20);
  assert.equal(installVsPush.computed.includedFeeCny, null);
  assert.equal(installVsPush.computed.pushFeeStatus, 'buyer_pays');

  // P0-2: Explicit buyer-pays Push declarations must NOT be swallowed by unrelated arithmetic coincidences
  const [coincide1] = evaluatePost('出 VPS 100 元，买家承担 Push 费10元\n年付90，IPv4+IPv6', [{
    pricing: { price_mode: 'total', amount: 100, currency: 'CNY' },
    extra_buyer_fee: 10,
    extra_buyer_fee_currency: 'CNY',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'VPS', billing: { renew_price: 90, currency: 'CNY', cycle: 'annual', price_source: 'post' } }],
  }]);
  assert.equal(coincide1.computed.askingTotalCny, 100);
  assert.equal(coincide1.computed.extraFee, 10);
  assert.equal(coincide1.computed.includedFeeCny, null);
  assert.equal(coincide1.computed.pushFeeStatus, 'buyer_pays');

  const [coincide2] = evaluatePost('总价100元，买家承担Push费10元，年付365，剩90天，剩余价值90元', [{
    pricing: { price_mode: 'total', amount: 100, currency: 'CNY', stated_residual_cny: 90 },
    extra_buyer_fee: 10,
    extra_buyer_fee_currency: 'CNY',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'VPS', billing: { renew_price: 365, currency: 'CNY', cycle: 'annual', remaining_days: 90, price_source: 'post' } }],
  }]);
  assert.equal(coincide2.computed.askingTotalCny, 100);
  assert.equal(coincide2.computed.premiumCny, 10);
  assert.equal(coincide2.computed.extraFee, 10);
  assert.equal(coincide2.computed.includedFeeCny, null);
  assert.equal(coincide2.computed.pushFeeStatus, 'buyer_pays');

  const [coincide2Stated] = evaluatePost('总价100元，买家承担Push费10元，剩余价值90元', [{
    pricing: { price_mode: 'total', amount: 100, currency: 'CNY', stated_residual_cny: 90 },
    extra_buyer_fee: 10,
    extra_buyer_fee_currency: 'CNY',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'VPS' }],
  }]);
  assert.equal(coincide2Stated.computed.askingTotalCny, 100);
  assert.equal(coincide2Stated.computed.extraFee, 10);
  assert.equal(coincide2Stated.computed.includedFeeCny, null);
  assert.equal(coincide2Stated.computed.pushFeeStatus, 'buyer_pays');

  // Contrast: explicit single-line 3-term buyer outlay equation (Push + residual + premium = total) still folds Push cleanly even with "买家出PUSH"
  const [explicitOutlayEq] = evaluatePost('【预出】VMISS US.LA\n买家出PUSH（5CAD，约23.19元）\n剩余价值约：8.5元\n溢价：30元\n买家实付：23.19+8.5+30=61.69元', [{
    pricing: { price_mode: 'total', amount: 61.69, currency: 'CNY', stated_residual_cny: 8.5, stated_premium: 30, stated_premium_currency: 'CNY' },
    extra_buyer_fee: 23.19,
    extra_buyer_fee_currency: 'CNY',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'VMISS US.LA' }],
  }]);
  assert.equal(explicitOutlayEq.computed.askingTotalCny, 61.69);
  assert.equal(explicitOutlayEq.computed.includedFeeCny, 23.19);
  assert.equal(explicitOutlayEq.computed.machinePriceCny, 38.5);
  assert.equal(explicitOutlayEq.computed.extraFee, null);
  assert.equal(explicitOutlayEq.computed.pushFeeStatus, 'included');

  // P0-3: Explicit "成交价：168元" beats trailing "年付 99 已出", and "年付 99 已出" alone never becomes ¥99 sale price
  const [labeledSold] = evaluatePost('出 VPS 年付 99 已出\n成交价：168元', [{
    pricing: { price_mode: 'total', amount: 168, currency: 'CNY' },
    servers: [{ label: 'VPS', billing: { renew_price: 99, currency: 'CNY', cycle: 'annual', price_source: 'post' } }],
  }]);
  assert.equal(labeledSold.computed.askingTotalCny, 168);

  const [renewTrail] = evaluatePost('出 VPS 年付 99 已出', [{
    pricing: { price_mode: 'unknown' },
    servers: [{ label: 'VPS', billing: { renew_price: 99, currency: 'CNY', cycle: 'annual', price_source: 'post' } }],
  }]);
  assert.equal(renewTrail.computed.askingTotalCny, null);

  // P1-1: Multi-item catalog validation must NOT cross-contaminate across distinct models
  const [catA, catB] = evaluatePost('收 A 10刀款 或 B 30刀款', [
    { title: 'A 10刀款', pricing: { price_mode: 'unknown' }, servers: [{ label: 'A 10刀款', spec_source: 'catalog', specs: { cpu: '1C' }, billing: { renew_price: 10, currency: 'USD', cycle: 'annual', price_source: 'catalog' } }] },
    { title: 'B 30刀款', pricing: { price_mode: 'unknown' }, servers: [{ label: 'B 30刀款', spec_source: 'catalog', specs: { cpu: '2C' }, billing: { renew_price: 30, currency: 'USD', cycle: 'annual', price_source: 'catalog' } }] },
  ], 'buy');
  assert.equal(catA.servers[0].computed.renewPrice, 10);
  assert.equal(catA.servers[0].specs.cpu, '1C');
  assert.equal(catB.servers[0].computed.renewPrice, 30);
  assert.equal(catB.servers[0].specs.cpu, '2C');

  const [candMulti] = evaluatePost('收 A 10刀款 或 B 30刀款', [{
    is_alternatives: true,
    pricing: { price_mode: 'unknown' },
    servers: [
      { label: 'A 10刀款', spec_source: 'catalog', specs: { cpu: '1C' }, billing: { renew_price: 10, currency: 'USD', cycle: 'annual', price_source: 'catalog' } },
      { label: 'B 30刀款', spec_source: 'catalog', specs: { cpu: '2C' }, billing: { renew_price: 30, currency: 'USD', cycle: 'annual', price_source: 'catalog' } },
    ],
  }], 'buy');
  assert.equal(candMulti.servers[0].computed.renewPrice, 10);
  assert.equal(candMulti.servers[1].computed.renewPrice, 30);

  // P1-2: Slash duration "20刀/30 天" must NOT be mistaken for ¥30 CNY alternative
  const [slashDays] = evaluatePost('出 VPS，20刀/30 天', [{
    pricing: { price_mode: 'total', amount: 20, currency: 'USD' },
    servers: [{ label: 'VPS' }],
  }]);
  assert.equal(slashDays.computed.askingTotalCny, 133.84);

  const [slashCny] = evaluatePost('出机 100u/700r', [{
    pricing: { price_mode: 'total', amount: 100, currency: 'USDT' },
    servers: [{ label: 'VPS' }],
  }]);
  assert.equal(slashCny.computed.askingTotalCny, 700);

  // P1-3: OP reply filter drops pure upgrade diff chatter while keeping explicit active sale/repricing offers
  const promptOut = api.buildUserPrompt({
    title: '出 VPS',
    bodyText: '详见回复',
    opReplies: [
      { floor: '2', text: '补差价60欧' },
      { floor: '3', text: '升级后现在总价200元出' },
      { floor: '4', text: '成本价120元出' },
      { floor: '5', text: '已升级，现价85元' },
    ],
  }, '2026-12-14');
  assert.doesNotMatch(promptOut, /补差价60欧/);
  assert.match(promptOut, /升级后现在总价200元出/);
  assert.match(promptOut, /成本价120元出/);
  assert.match(promptOut, /已升级，现价85元/);
});

test('0.10.0 pre-release hardening: prefixed route/unlock tags, structured seller-claim guard, reasoning_content replay, notice filter, key masking, and modal isolation', async (t) => {
  // P1-1: Carrier-prefixed route tags & unlock affixes normalize cleanly without dropping items or bypassing plain-backbone guard
  const triOpt = api.normalizeStructuredSpecs({
    route_tier: 'optimized',
    route_tags: ['电信CN2 GIA', '联通9929', '移动CMIN2'],
  });
  assert.equal(triOpt.route, 'CN2 GIA / 9929 / CMIN2');
  assert.equal(triOpt.routeTier, 'optimized');
  assert.equal(triOpt.routeKind, 'route');

  const triPlain = api.normalizeStructuredSpecs({
    route_tier: 'optimized',
    route_tags: ['电信163', '联通4837', '移动CMI'],
  });
  assert.equal(triPlain.routeTier, 'direct');
  assert.equal(triPlain.route, '普通直连(163/4837/CMI)');
  assert.equal(triPlain.routeKind, null);

  const tri4837 = api.normalizeStructuredSpecs({ route_tags: ['三网4837'] });
  assert.equal(tri4837.route, '三网4837');
  assert.equal(tri4837.routeKind, 'route');

  const multiUnmatched = api.normalizeStructuredSpecs({ route_tags: ['NTT', 'Cogent'] });
  assert.equal(multiUnmatched.route, 'NTT / Cogent');

  const unlockAffix = api.normalizeStructuredSpecs({ unlock_platforms: ['Netflix解锁', 'ChatGPT解锁'] });
  assert.equal(unlockAffix.unlock, 'NF/GPT');

  const unlockNeg = api.normalizeStructuredSpecs({ unlock_platforms: ['Netflix未解锁', 'ChatGPT可用'] });
  assert.equal(unlockNeg.unlock, 'GPT · Netflix未解锁');

  // P1-2: Structured ip_note="卖家称" downgrades IP & unlock even when post has a billing screenshot (imageCount: 1)
  const claimedEv = api.evaluateTradeAnalysis(
    {
      trade_type: 'sell',
      deals: [{
        pricing: { price_mode: 'total', amount: 100, currency: 'CNY' },
        servers: [{
          label: 'TestVPS',
          specs: {
            ip_flags: ['原生IP', '家宽'],
            ip_risk: 'low',
            ip_note: '卖家称',
            unlock_platforms: ['全解锁'],
          },
        }],
      }],
    },
    '2026-12-14',
    FX,
    '',
    { reportTypes: [], imageCount: 1, postText: '100出TestVPS，卖家称原生家宽全解锁' }
  );
  const claimedSpecs = claimedEv.deals[0].servers[0].specs;
  assert.equal(claimedSpecs.ipClaimPrefix, '卖家称');
  assert.equal(claimedSpecs.ipChips.some((c) => c.kind === 'good'), false);
  assert.equal(claimedSpecs.ipChips.some((c) => c.text === '卖家称' && c.kind === 'muted'), true);
  assert.equal(claimedSpecs.unlock, '全解锁');
  assert.equal(claimedSpecs.unlockKind, null);

  // P1-4: Assistant tool-call message preserves reasoning_content and extra_content across multi-turn tool calls
  const tcMsg = api.buildAssistantToolCallMessage(
    { content: '', reasoning_content: 'check specs via web_search', extra_content: { thought_signature: 'sig-1' } },
    [{ id: 'call_1', type: 'function', function: { name: 'web_search', arguments: '{"query":"test"}' } }]
  );
  assert.equal(tcMsg.reasoning_content, 'check specs via web_search');
  assert.deepEqual(tcMsg.extra_content, { thought_signature: 'sig-1' });
  const plainTcMsg = api.buildAssistantToolCallMessage({ content: '' }, []);
  assert.equal('reasoning_content' in plainTcMsg, false);

  const sentBodies = [];
  const fakeSecret = 'sk-test-secret-key-9876543210';
  let callNum = 0;
  globalThis.GM_xmlhttpRequest = (opts) => {
    if (opts.url.endsWith('/models')) {
      opts.onload({
        status: 401,
        responseText: JSON.stringify({ error: { message: `Invalid API key provided: ${fakeSecret}` } }),
      });
      return;
    }
    if (opts.url.includes('/search/')) {
      opts.onload({
        status: 200,
        responseText: JSON.stringify({ results: [{ title: 'Spec', url: 'https://example.com', snippet: '2C2G' }] }),
      });
      return;
    }
    sentBodies.push(JSON.parse(opts.data));
    callNum++;
    if (callNum === 1) {
      opts.onload({
        status: 200,
        responseText: JSON.stringify({
          choices: [{
            message: {
              content: '',
              reasoning_content: 'need web search for specs',
              extra_content: { thought_signature: 'abc' },
              tool_calls: [{ id: 'tc_1', type: 'function', function: { name: 'web_search', arguments: '{"query":"demo vps"}' } }],
            },
          }],
        }),
      });
    } else {
      opts.onload({
        status: 200,
        responseText: JSON.stringify({
          choices: [{ message: { content: '{"is_trade_post":true,"trade_type":"sell","deals":[]}' } }],
        }),
      });
    }
  };
  t.after(() => { delete globalThis.GM_xmlhttpRequest; });

  // End-to-end verify P1-4 replay in second API turn
  await api.callOpenAiCompatibleApi({
    config: { ...api.DEFAULT_CONFIG, apiBaseUrl: 'https://relay.example.com/v1', apiKey: fakeSecret, useWebSearch: true, thinkingMode: 'low' },
    systemPrompt: 'json',
    userText: 'parse',
    images: [],
    allowWebSearch: true,
  });
  assert.equal(sentBodies.length, 2);
  const replayedAssistant = sentBodies[1].messages.find((m) => m.role === 'assistant');
  assert.equal(replayedAssistant.reasoning_content, 'need web search for specs');
  assert.deepEqual(replayedAssistant.extra_content, { thought_signature: 'abc' });

  // P2-3: fetchAvailableModels masks echoed API Key on HTTP error
  await assert.rejects(
    api.fetchAvailableModels({ apiBaseUrl: 'https://relay.example.com/v1', apiKey: fakeSecret }),
    (err) => {
      assert.doesNotMatch(err.message, new RegExp(fakeSecret));
      assert.match(err.message, /\[已隐藏\]/);
      return true;
    }
  );

  // P2-1: Rule notice title filter skips moderator notices without false-positive skipping real trade posts
  for (const realTrade of [
    '置顶出两台搬瓦工',
    '【置顶】剩余价值出DMIT',
    '说明一下，降价500出DMIT',
    '规则看清楚再来，100收台小鸡',
  ]) {
    assert.equal(api.isTradeRuleNoticeTitle(realTrade), false, `should NOT skip trade title: ${realTrade}`);
  }
  for (const notice of [
    '【公告】交易版块新规试行',
    '[版规] 交易区发帖规范与防骗指南',
    '交易版块规定：禁止无明盘',
    '中介索引与防骗指南',
  ]) {
    assert.equal(api.isTradeRuleNoticeTitle(notice), true, `should skip rule notice: ${notice}`);
  }

  // P3-1: DeepSeek official preset drops retired deepseek-chat / deepseek-reasoner IDs
  assert.ok(api.PRESETS.deepseek_flash.models.includes('deepseek-flash'));
  assert.equal(api.PRESETS.deepseek_flash.models.includes('deepseek-chat'), false);
  assert.equal(api.PRESETS.deepseek_flash.models.includes('deepseek-reasoner'), false);

  // P1-3, P2-2, P2-4 structural invariants in userscript source
  const src = fs.readFileSync(new URL('../nodeseek-trade-ai.user.js', import.meta.url), 'utf8');
  assert.match(src, /baseInput\.addEventListener\('input', \(\) => syncProvider\(\{ clearKey: false \}\)\)/);
  assert.match(src, /let desiredWebSearch = Boolean\(config\.useWebSearch\)/);
  assert.match(src, /if \(\(!hostEl \|\| state\.detachedModalOnly\) && !mount\(true\)\) \{\s*alert\('未找到主楼正文，请回到帖子第 1 页再解析'\);\s*return;\s*\}/);
  assert.match(src, /mainSlot\.id = 'nsta-main-slot'/);
  assert.match(src, /modalSlot\.id = 'nsta-modal-slot'/);
  assert.match(src, /shadow\?\.getElementById\('nsta-progress-text'\)/);
});

test('100-post live CDP benchmark generalizations: buy 包中介/包中, promo credit balance guard, monthly-equivalent billing, 余额+N出, 三网4837 variants, and v6/dual-stack mutex', () => {
  // 1. Buy posts where OP writes "包中介" / "包中" (single & multi-deal) assign fee_payer=buyer, while "要求卖家包中介" stays seller
  for (const text of ['+1200收dmit corona\n中介交易，包中', '溢价+1200 收corona\n包中介，秒付款']) {
    const [b] = evaluatePost(text, [{
      pricing: { price_mode: 'residual_plus_premium', amount: 1200, currency: 'CNY' },
      escrow: { mentioned: true, fee_payer: 'seller' },
      servers: [{ label: 'DMIT Corona' }],
    }], 'buy');
    assert.equal(b.computed.escrow.payer, 'buyer', text);
    assert.match(b.computed.escrow.label, /买家付中介/);
  }
  const multiBuy = api.evaluateTradeAnalysis({
    is_trade_post: true,
    trade_type: 'buy',
    escrow: { mentioned: true, fee_payer: 'seller' },
    deals: [
      { title: 'G9.5', pricing: { price_mode: 'residual_plus_premium', amount: 800 }, servers: [{ label: 'G9.5' }] },
      { title: 'G11', pricing: { price_mode: 'residual_plus_premium', amount: 700 }, servers: [{ label: 'G11' }] },
    ],
  }, '2026-12-14', FX, '', { postText: '【收800+】netcup G9.5\n【收700+】netcup G11\n包中介' });
  assert.equal(multiBuy.deals[0].computed.escrow.payer, 'buyer');
  assert.equal(multiBuy.deals[1].computed.escrow.payer, 'buyer');

  const [sellerEscrowInBuy] = evaluatePost('+500收机器，要求卖家包中介', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 500, currency: 'CNY' },
    escrow: { mentioned: true, fee_payer: 'seller' },
    servers: [{ label: 'VPS' }],
  }], 'buy');
  assert.equal(sellerEscrowInBuy.computed.escrow.payer, 'seller');

  // 2. Promo/trial credits (e.g. GCP 300 赠金) never inflate accountBalanceCny, without harming real cash balances
  const [gcpPromo] = evaluatePost('出 几个 GCP 300 赠金\n转移结算账号\n180r/个', [{
    account_balance: 300,
    account_balance_currency: 'USD',
    pricing: { price_mode: 'total', amount: 180, currency: 'CNY' },
    servers: [{ label: 'GCP 300 赠金' }],
  }]);
  assert.equal(gcpPromo.computed.accountBalanceCny, null);
  assert.equal(gcpPromo.computed.askingTotalCny, 180);
  assert.equal(gcpPromo.computed.premiumCny, null);

  // 3. Multi-month billing with monthly-equivalent figure ("季付（折合 ¥120 / 月）") scales back to full term (¥360/季)
  const [, irvine] = evaluatePost(
    '1. 商宽 续费 ¥148/月\n2. 家宽 续费：季付（折合 ¥120 / 月，比常规月付划算），2027-02-28 到期（剩 76 天），价格：¥299',
    [
      { pricing: { price_mode: 'total', amount: 145 }, servers: [{ label: '商宽', billing: { cycle: 'monthly', renew_price: 148, currency: 'CNY', price_source: 'post', expire_date: '2027-01-05' } }] },
      { pricing: { price_mode: 'total', amount: 299 }, servers: [{ label: '家宽', billing: { cycle: 'quarterly', renew_price: 120, currency: 'CNY', price_source: 'post', expire_date: '2027-02-28' } }] },
    ]
  );
  // Note: evaluatePost uses refDate '2026-12-13' (77/92 days of ¥360 = ¥301.30)
  assert.equal(irvine.computed.renewDisplay.cycleLabel, '季付');
  assert.equal(irvine.computed.renewDisplay.cny, 360);
  assert.ok(Math.abs(irvine.computed.premiumCny) < 5, `expected near-par premium, got ${irvine.computed.premiumCny}`);

  // 4. "余额+40R 出" on a balance/PAYG host is +¥40 premium over balance, never a ¥40 total
  const [hytron40] = evaluatePost('出 海创，香港 老1折 机，0.43/月\n余额+40R 出 海创 老1折\n账户余额$7.5左右', [{
    account_balance: 7.5,
    account_balance_currency: 'USD',
    pricing: { price_mode: 'total', amount: 40, currency: 'CNY' },
    servers: [{ label: '海创 香港VPS', billing: { billing_model: 'payg', cycle: 'monthly', renew_price: 0.43, currency: 'USD', price_source: 'unknown' } }],
  }]);
  assert.equal(hytron40.computed.priceMode, 'residual_plus_premium');
  assert.equal(hytron40.computed.premiumCny, 40);
  assert.ok(hytron40.computed.askingTotalCny > 85);

  // 5. 三网4837 variants & [仅IPv6, 双栈] mutual exclusion
  for (const tag of ['三网4837优化', '三网 4837', '三网回程 AS4837', '三网回程 AS4837 优化']) {
    const sp = api.normalizeStructuredSpecs({ route_tier: 'optimized', route_tags: [tag] });
    assert.equal(sp.route, '三网4837', tag);
    assert.equal(sp.routeTier, 'optimized', tag);
    assert.equal(sp.routeKind, 'route', tag);
  }
  const [v6Mutex] = evaluatePost('出个v6vps 0.48刀', [{
    servers: [{ label: 'V6VPS LXC', specs: { ip_flags: ['仅IPv6', '双栈'] } }],
  }]);
  assert.deepEqual(v6Mutex.servers[0].specs.ipFlags, ['双栈']);
  const [v6Explicit] = evaluatePost('出 Wawo 香港纯 IPv6', [{
    servers: [{ label: 'Wawo HK only v6', specs: { ip_flags: ['仅IPv6', '双栈'] } }],
  }]);
  assert.deepEqual(v6Explicit.servers[0].specs.ipFlags, ['仅IPv6']);
});

test('universal context & image-gate hardening: OP edit/reply timeline, cross-floor question context, per-host blocked image gate, foreign tier +N buy, historical purchase premium, monthly budget cap, and 组内网', async () => {
  // 1. Timestamp standardization, edit-vs-reply ordering, and reply question summarization (#1121393 & #1128602)
  assert.equal(api.extractStandardTimestamp('Edited 2026-12-13 18:36:29 by pwld2777'), '2026-12-13 18:36:29');
  assert.equal(api.extractStandardTimestamp('2026-12-11T03:48:07.000Z'), '2026-12-11 11:48:07');
  assert.ok(api.parseNodeSeekTimestampMs('Edited 2026-12-13 18:36:29 by op') > api.parseNodeSeekTimestampMs('2026-12-11 11:49:15'));
  assert.equal(api.summarizeReplyQuestion('@george-2025 #1 发布于2026/12/11 11:48:47\n多少？？'), '多少？？');
  assert.equal(api.summarizeReplyQuestion('月付多少啊'), '月付多少啊');
  assert.equal(api.summarizeReplyQuestion('BD'), '');

  const promptWithTimeline = api.buildUserPrompt(
    {
      title: '【出】Datawave HK 续费10元/月',
      categoryText: '交易',
      postTime: '2026-12-11 11:48:07',
      postEditTime: '2026-12-13 18:36:29',
      bodyText: '150包push',
      opReplies: [
        { floor: '3', time: '2026-12-11 11:49:15', beforeMainEdit: true, replyToFloor: '1', replyTo: '多少？？', text: '@george-2025 #1 180' },
        { floor: '5', time: '2026-12-14 14:18:36', beforeMainEdit: false, replyToFloor: '4', replyTo: '月付多少啊', text: '@user #4 20 CAD' },
      ],
    },
    '2026-12-14'
  );
  assert.match(promptWithTimeline, /主楼最后编辑：2026-12-13 18:36:29/);
  assert.match(promptWithTimeline, /\[#3 2026-12-11 11:49:15 早于主楼编辑 \| 回#1问「多少？？」\] 180/);
  assert.match(promptWithTimeline, /\[#5 2026-12-14 14:18:36 \| 回#4问「月付多少啊」\] 20 CAD/);

  // 2. Per-host authorization gate: 3 images on the same blocked host only trigger 1 request instead of 3 serial popups
  let reqCount = 0;
  const sameHostEntries = [1, 2, 3].map((i) => ({ url: `https://unlisted.example.com/img${i}.png`, width: 800, height: 600 }));
  const gateRes = await api.prepareImagesForLlm(sameHostEntries, api.DEFAULT_CONFIG, null, {
    request: async () => {
      reqCount++;
      await new Promise((r) => setTimeout(r, 15));
      const err = new Error('blocked');
      err.blockedHost = 'unlisted.example.com';
      throw err;
    },
  });
  assert.equal(reqCount, 1);
  assert.equal(gateRes.failed, 3);
  assert.deepEqual([...gateRes.blockedHosts], ['unlisted.example.com']);

  // Allowed host still fetches all images concurrently after first probe succeeds
  let okCount = 0;
  const okRes = await api.prepareImagesForLlm(sameHostEntries, api.DEFAULT_CONFIG, null, {
    request: async ({ url }) => {
      okCount++;
      return { status: 200, response: { type: 'image/png', url } };
    },
    resize: async () => 'data:image/png;base64,QUJD',
  });
  assert.equal(okCount, 3);
  assert.equal(okRes.images.length, 3);

  // 3. Leading signed CNY buy premium (+45) wins over a mistakenly copied foreign plan tier (0.6u -> ¥4.01) (#1128518)
  for (const currency of ['USDT', 'CNY']) {
    const [v6Buy] = evaluatePost('[收]+45 v6vps 0.6u 月付年付都可\nrt,500m kvm那个', [{
      pricing: { price_mode: 'total', amount: 0.6, currency },
      servers: [{ label: 'V6VPS 500M KVM' }],
    }], 'buy');
    assert.equal(v6Buy.computed.priceMode, 'residual_plus_premium');
    assert.equal(v6Buy.computed.premiumCny, 45);
    assert.equal(v6Buy.computed.askingTotalCny, null);
  }

  // 4. Historical purchase premium ("溢价+80收的总价170出") is stripped from current sell stated_premium (#1117731)
  const [histBuy] = evaluatePost('(出)绿云 总价¥170出\n剩 323 天，剩余价值 $22.12，约 ¥147.67，溢价+80收的总价170出', [{
    pricing: { price_mode: 'total', amount: 170, currency: 'CNY', stated_residual_cny: 147.67, stated_premium: 80, stated_premium_currency: 'CNY' },
    servers: [{ label: 'GreenCloud', billing: { remaining_days: 323 } }],
  }]);
  assert.equal(histBuy.computed.askingTotalCny, 170);
  assert.equal(histBuy.computed.statedResidualCny, 147.67);
  assert.equal(histBuy.computed.statedPremiumCny, null);

  // Legitimate current seller stated premium ("溢价+80出，总价227.67出") remains intact
  const [currSell] = evaluatePost('出绿云，剩余价值147.67，溢价+80出，总价227.67出', [{
    pricing: { price_mode: 'total', amount: 227.67, currency: 'CNY', stated_residual_cny: 147.67, stated_premium: 80, stated_premium_currency: 'CNY' },
    servers: [{ label: 'GreenCloud' }],
  }]);
  assert.equal(currSell.computed.statedPremiumCny, 80);

  // 5. Periodic monthly budget ceiling ("月5k内，收台机器") is kept as negotiable rate cap, not a one-time ¥5000 buyout (#1128481)
  const [mBudget] = evaluatePost('月5k内，收台机器，价格可以上浮', [{
    pricing: { price_mode: 'total', amount: 5000, currency: 'CNY' },
    escrow: { mentioned: true, fee_payer: 'unknown' },
    servers: [{ label: '独服' }],
  }], 'buy');
  assert.equal(mBudget.computed.priceMode, 'negotiable');
  assert.equal(mBudget.computed.askingTotalCny, null);
  assert.equal(mBudget.computed.rawPriceText, '月5k内');
  assert.equal(mBudget.computed.escrow.feeCny, null);

  // 6. Multi-server buy with "组内网" / "组好内网" preserves bundled buy status (#1128556)
  const [intranetBuy] = evaluatePost('收个raksmart组内网家宽的鸡\n我是想要组好的cn2+双isp那个，打包出的', [{
    is_bundled: true,
    is_alternatives: false,
    servers: [{ label: 'RakSmart CN2' }, { label: 'RakSmart 双ISP' }],
  }], 'buy');
  assert.equal(intranetBuy.computed.isBundled, true);
  assert.equal(intranetBuy.computed.isAlternatives, false);

  // 7. Unlisted image host detection triggers foreground Tampermonkey permission flow (like custom gateway test)
  assert.equal(api.hasUnlistedImageHosts([{ url: 'https://cdn.nodeimage.com/a.webp' }], api.DEFAULT_CONFIG), false);
  assert.equal(api.hasUnlistedImageHosts([{ url: 'https://432199.xyz/card.svg' }], api.DEFAULT_CONFIG), true);
  assert.equal(api.hasUnlistedImageHosts([{ url: 'https://432199.xyz/card.svg' }], { ...api.DEFAULT_CONFIG, includeImages: false }), false);
  const src = fs.readFileSync(new URL('../nodeseek-trade-ai.user.js', import.meta.url), 'utf8');
  assert.match(src, /id="nsta-skip-images"/);
  assert.match(src, /未获准访问图床/);
});

test('single-counting invariants: Push fee dedup, foreign fee-inclusive outlay, standalone 40push line, balance-extended expiry dedup, copied stated_premium, mixed-currency formula, and tcpquality.org', () => {
  // 1a. #1120522: "残值+1 刀push 出" -> 0 net premium with matching fee or explicit fee wording
  for (const extra_buyer_fee of [1, null]) {
    const [shandun1] = evaluatePost(extra_buyer_fee === null ? "残值+1 刀push费出" : '（已出）残值+1 刀push 出个闪盾 de 9929\n残值+1 刀push 出个闪盾 de 9929，12.29到期', [{
      pricing: { price_mode: 'residual_plus_premium', amount: 1, currency: 'USD' },
      extra_buyer_fee,
      extra_buyer_fee_currency: 'USD',
      extra_buyer_fee_type: 'push_fee',
      push_fee_status: 'buyer_pays',
      transfer_method: '官方Push',
      servers: [{ label: '闪盾 DE 9929', billing: { cycle: 'monthly', renew_price: 3, currency: 'USD', expire_date: '2026-12-28', price_source: 'post' } }],
    }]);
    assert.equal(shandun1.computed.priceMode, 'residual_only');
    assert.equal(shandun1.computed.premiumCny, 0);
    assert.equal(shandun1.computed.extraFee, 1);
    assert.match(shandun1.computed.transferDisplay, /不包Push.*\$1/);
  }
  // Counterexample: "剩余价值+500元 push出 DMIT" (transfer method push, NOT a ¥500 Push fee!) must keep +¥500 premium
  const [dmitPrem500] = evaluatePost('【出】剩余价值+500元 push出 DMIT Corona', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 500, currency: 'CNY' },
    push_fee_status: 'unknown',
    transfer_method: '官方Push',
    servers: [{ label: 'DMIT Corona', billing: { cycle: 'annual', renew_price: 49.9, currency: 'USD', expire_date: '2027-06-14', price_source: 'post' } }],
  }]);
  assert.equal(dmitPrem500.computed.priceMode, 'residual_plus_premium');
  assert.equal(dmitPrem500.computed.premiumCny, 500);
  assert.equal(dmitPrem500.computed.extraFee, null);

  // 1b. #1128782: "需要 USD 3 push 费了，算上剩余价值一共 52 CNY 原价亏本出了" -> $3 Push fee already folded into ¥52 total outlay
  const [ppf52] = evaluatePost('[慢出]上午刚收的 ppflight lift s3 月付 6美元\n还有 25 天到期，不出邮箱 push 的话第二次转移需要 USD 3 push 费了，算上剩余价值一共 52 CNY 原价亏本出了。', [{
    pricing: { price_mode: 'total', amount: 52, currency: 'CNY' },
    extra_buyer_fee: 3,
    extra_buyer_fee_currency: 'USD',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'PPFlight LIFT S3', billing: { cycle: 'monthly', renew_price: 6, currency: 'USD', remaining_days: 25, price_source: 'post' } }],
  }]);
  assert.equal(ppf52.computed.askingTotalCny, 52);
  assert.ok(ppf52.computed.includedFeeCny > 19 && ppf52.computed.includedFeeCny < 21);
  assert.equal(ppf52.computed.extraFee, null);
  assert.equal(ppf52.computed.pushFeeStatus, 'included');
  assert.ok(ppf52.computed.premiumCny < 0); // genuine slight loss as stated ("原价亏本出了")

  // 1c. #1099177: standalone line "40push" on a sell post is ¥40 sale quote, not unpriced + ¥40 Push fee
  const [tyyun40] = evaluatePost('【出】tyyun美国一区4C+4G+80G，准备放生\n12月5日到期，月续费20\n40push', [{
    pricing: { price_mode: 'unknown' },
    extra_buyer_fee: 40,
    extra_buyer_fee_currency: 'CNY',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'tyyun美国一区', billing: { cycle: 'monthly', renew_price: 20, currency: 'CNY', expire_date: '2026-12-05', price_source: 'post' } }],
  }]);
  assert.equal(tyyun40.computed.askingTotalCny, 40);
  assert.equal(tyyun40.computed.extraFee, null);
  assert.equal(tyyun40.computed.pushFeeStatus, 'unknown');

  // 2. #1128810: Balance already converted into extended expire_date ("还有33.15美元算是2027/02/13到期，剩余价值：$65.23") is NOT double-counted
  const [gomami1800] = evaluatePost('(卖家委托)溢价1400改邮出狗妈 GoMami HKG Pulse 33刀\n月付33美元，账号里还有33.15美元算是2027/02/13到期\n剩余价值：$65.23\n取整1800，买家付中介', [{
    account_balance: 33.15,
    account_balance_currency: 'USD',
    pricing: { price_mode: 'total', amount: 1800, currency: 'CNY', stated_premium: 1400, stated_premium_currency: 'CNY' },
    servers: [{ label: 'GoMami HKG Pulse', billing: { cycle: 'monthly', renew_price: 33, currency: 'USD', expire_date: '2027-02-13', price_source: 'post' } }],
  }]);
  assert.equal(gomami1800.computed.accountBalanceCny, null);
  assert.ok(gomami1800.computed.premiumCny > 1350 && gomami1800.computed.premiumCny < 1380);

  // Contrast (#1119520): separate balance + machine residual summing to seller's stated 200RMB is preserved!
  const [megabox2200] = evaluatePost('【出】溢价2000+剩余价值 改邮箱出NODESEEK-MEGABOX-PRO\nAvailable Credit Balance: $4.32 USD\nRenew 2027-07-07\nAnnually: $45.68\n剩余+余额 按照 30刀算 = 200RMB\n共计 2200RMB', [{
    account_balance: 4.32,
    account_balance_currency: 'USD',
    pricing: { price_mode: 'total', amount: 2200, currency: 'CNY' },
    servers: [{ label: 'MEGABOX-PRO', billing: { cycle: 'annual', renew_price: 45.68, currency: 'USD', expire_date: '2027-07-07', price_source: 'post' } }],
  }]);
  assert.ok(megabox2200.computed.accountBalanceCny > 28);

  // 3. #1128558: Asking total copied into stated_premium ("听说还能溢价，那就40元出吧") is cleared when residual > 1
  const [rn40] = evaluatePost('(交易中)改邮出一台RN DC02 $18.66 USD\n听说还能溢价，那就40元出吧', [{
    pricing: { price_mode: 'total', amount: 40, currency: 'CNY', stated_premium: 40, stated_premium_currency: 'CNY' },
    servers: [{ label: 'RN DC02', billing: { cycle: 'annual', renew_price: 18.66, currency: 'USD', expire_date: '2027-01-15', price_source: 'post' } }],
  }]);
  assert.equal(rn40.computed.askingTotalCny, 40);
  assert.equal(rn40.computed.statedPremiumCny, null);
  assert.equal(rn40.computed.statedPremiumDiffCny, null);

  // 4. #1119070: Mixed-currency additive formula ("47.98 欧元（...） × 实时汇率 + 2200 元") is preserved intact instead of truncating to ¥2200
  const [ovhMixed] = evaluatePost('出 OVH KS-STOR\n| 售价 | 47.98 欧元（23.99 首月 + 23.99 安装费） × 实时汇率 + 2200 元 |', [{
    pricing: { price_mode: 'total', amount: 2200, currency: 'CNY' },
    servers: [{ label: 'OVH KS-STOR' }],
  }]);
  assert.equal(ovhMixed.computed.priceMode, 'negotiable');
  assert.equal(ovhMixed.computed.askingTotalCny, null);
  assert.match(ovhMixed.computed.rawPriceText, /47\.98\s*欧元.*2200\s*元/);

  // 5. #1110063: tcpquality.org is pre-approved and its /r/<token>/svg/*.svg URLs are recognized
  assert.equal(api.hasUnlistedImageHosts([{ url: 'https://tcpquality.org/r/de85ebb702c0/svg/ipv4.svg' }], api.DEFAULT_CONFIG), false);
  const tqOrg = api.extractReportUrls('', ['https://tcpquality.org/r/de85ebb702c0f38be0c237c20c9a9d17']);
  assert.equal(tqOrg.tq.length, 1);
  assert.equal(tqOrg.tq[0].token, 'de85ebb702c0f38be0c237c20c9a9d17');
});

test('matching machine residual does not absorb a separate balance', () => {
  const [d] = evaluatePost('总价180元，机器残值100元，另有余额50元', [{
    pricing: { price_mode:'total', amount:180, stated_residual_cny:100 },
    account_balance:50, account_balance_currency:'CNY',
    servers:[{billing:{cycle:'monthly', renew_price:200, remaining_days:15, currency:'CNY', price_source:'post'}}],
  }]);
  assert.equal(d.computed.accountBalanceCny, 50);
  assert.equal(d.computed.premiumCny, 30);
});

test('a transfer method cannot erase a distinct fee or premium', () => {
  for (const amount of [3, 500]) {
    const [d] = evaluatePost('剩余价值+500元 push出，买家另付'+amount+'美元push费', [{
      pricing:{price_mode:'residual_plus_premium',amount:500,currency:'CNY'},
      extra_buyer_fee:amount, extra_buyer_fee_currency:'USD', extra_buyer_fee_type:'push_fee',
      push_fee_status:'buyer_pays', servers:[{}],
    }]);
    assert.equal(d.computed.premiumCny,500);
    assert.equal(d.computed.extraFee,amount);
    assert.equal(d.computed.extraFeeCurrency,'USD');
  }
});

test('mixed-currency costs do not replace a current sale or match numeric prefixes', () => {
  for (const line of ['成本 10美元+220元','10美元+2200元','原价10美元+220.5元','10美元+220元']) {
    const [d] = evaluatePost('总价220元出\n'+line,[{pricing:{price_mode:'total',amount:220},servers:[{}]}]);
    assert.equal(d.computed.askingTotalCny,220);
  }
});

test('unsigned buy budgets preserve independent specs and do not match routes or premium terms', () => {
  function bid(text,disk,label=null) {
    return evaluatePost(text,[{pricing:{price_mode:'negotiable',raw_price_text:'接受溢价'},servers:[{label,specs:{disk}}]}],'buy')[0];
  }
  assert.equal(bid('100收一台年付7刀款\n接受溢价').computed.askingTotalCny,100);
  assert.equal(bid('收 DMIT 年付36.9刀 300收').computed.askingTotalCny,300);
  assert.equal(bid('1188元收 PO0 华东 1188',null,'PO0 华东 1188').computed.askingTotalCny,1188);
  assert.equal(bid('收机器\n2C 6G 40收一台','40G').servers[0].specs.disk,null);
  assert.equal(bid('40元收 2C 6G 40GB','40G').servers[0].specs.disk,'40G');
  for (const [s,lbl] of [
    ['9929 收一台',null],
    ['4837收',null],
    ['溢价 50收',null],
    ['溢价最高 100 收',null],
    ['剩余价值 50 收',null],
    ['年付以内 100 收',null],
    ['USD 50 收',null],
    ['$ 50 收',null],
    ['收 PO0 华东 1188 收一台，带价PM','PO0 华东 1188'],
    ['2G收',null],
    ['年付 50收',null],
    ['+50收',null],
  ]) {
    assert.notEqual(bid(s,null,lbl).computed.priceMode,'total',s);
  }
});

test('a residual answer alone does not offer the machine at par', () => {
  for (const mode of ['residual_only', 'total', 'quote', 'seller_quote']) {
    const data = {trade_type:'sell',deals:[{pricing:{price_mode:mode,amount:mode==='residual_only'?null:40,stated_residual_cny:40,raw_price_text:'¥40'},servers:[{}]}]};
    const run = (title,replyText='¥40') => api.evaluateTradeAnalysis(data,'2026-12-14',FX,'',{postText:title+'\n'+replyText,opReplies:[{replyTo:'剩余价值多少',text:replyText}]}).deals[0].computed;
    assert.equal(run('已出').priceMode,'unknown',mode);
    assert.equal(run('已出').askingTotalCny,null,mode);
    assert.equal(run('已出').rawPriceText,null,mode);
    assert.equal(run('已出').statedResidualCny,40,mode);
    assert.equal(run('已出','剩10天，40元').priceMode,'unknown',mode);
    assert.equal(run('剩余价值出').priceMode,mode==='residual_only'?'residual_only':mode);
  }
  // Explicit sale price in main post is never erased even if equal to residual reply
  const explicitSale = api.evaluateTradeAnalysis(
    {trade_type:'sell',deals:[{pricing:{price_mode:'total',amount:40,stated_residual_cny:40},servers:[{}]}]},
    '2026-12-14',FX,'',{postText:'40出小鸡\n¥40',opReplies:[{replyTo:'剩余价值多少',text:'¥40'}]}
  ).deals[0].computed;
  assert.equal(explicitSale.askingTotalCny,40);
});

test('sold premium marker preserves a corroborated cash sale', () => {
  const r = api.evaluateTradeAnalysis({trade_type:'sell',deals:[{pricing:{price_mode:'residual_plus_premium',amount:20},servers:[{}]}]},'2026-12-14',FX,'',{postText:'[已+20出] 年付套餐\n之前月付 现在年付 剩余价值32 52出 包push'});
  assert.equal(r.deals[0].computed.askingTotalCny,52);
  assert.equal(r.deals[0].computed.statedPremiumCny,20);
  assert.equal(r.tradeStatus,'sold');
});

test('unit price is independent of fixed quantity, duplicates require attribution', () => {
  const item = {quantity:2,pricing:{price_mode:'total',amount:250},servers:[{}]};
  const [a] = evaluatePost('收面板\n250/套 一套两套都可以',[item],'buy');
  assert.equal(a.computed.priceLabel,'预算单价');
  assert.equal(a.computed.quantity,null);
  const [b] = evaluatePost('收两套，每套250',[item],'buy');
  assert.equal(b.computed.quantity,2);
  assert.ok(b.computed.isUnitPrice);
  // Unrelated "每台" spec/renewal or cross-deal "/个" must NEVER keep isUnitPrice on a bundled or fixed-price deal
  const [bundled] = evaluatePost('出两台机器，每台年付100元，一共300元出',[{is_bundled:true,quantity:2,is_unit_price:true,pricing:{price_mode:'total',amount:300},servers:[{},{}]}]);
  assert.equal(bundled.computed.isUnitPrice,false);
  assert.equal(bundled.computed.quantity,null);
  assert.equal(bundled.computed.priceLabel,'总价');
  const multi = evaluatePost('A机 300出；B号 50/个',[
    {title:'A',is_unit_price:true,quantity:1,pricing:{price_mode:'total',amount:300},servers:[{label:'A'}]},
    {title:'B',is_unit_price:true,quantity:1,pricing:{price_mode:'total',amount:50},servers:[{label:'B'}]},
  ]);
  assert.deepEqual(multi.map(d=>[d.computed.isUnitPrice,d.computed.priceLabel]),[[false,'总价'],[true,'单价']]);
  for (const [text,expected] of [['收A和B，买10台',null],['收A和B，买十台',null],['收A和B，每款10台',10]]) {
    const items = ['A','B'].map(title=>({title,quantity:10,pricing:{price_mode:'unknown'},servers:[{label:title}]}));
    assert.deepEqual(evaluatePost(text,items,'buy').map(d=>d.computed.quantity),[expected,expected]);
  }
  // Shared quantity in an OP reply before a later main-post edit is still deduplicated
  const editedShared = api.evaluateTradeAnalysis(
    {trade_type:'buy',deals:['B','C'].map(title=>({title,quantity:10,pricing:{price_mode:'unknown'},servers:[{label:title}]}))},
    '2026-12-14',FX,'',{postText:'收云途 B和C',opReplies:[{beforeMainEdit:true,text:'我要买10台'}]}
  );
  assert.deepEqual(editedShared.deals.map(d=>d.computed.quantity),[null,null]);
  assert.deepEqual(editedShared.requirements,['共10台，分配待确认']);
  assert.equal(evaluatePost('出可选8ID，99~188元',[{...item,quantity:8}])[0].computed.quantity,null);
  assert.equal(evaluatePost('收首发6折机器，99~188元',[{...item,quantity:6}],'buy')[0].computed.quantity,null);
});

test('image markers follow the images actually submitted', async () => {
  const entries=['icon.svg','one.png','two.png','three.png'].map((url,index)=>({url:'https://example.com/'+url,domIndex:index}));
  const res = await api.prepareImagesForLlm(entries,{...api.DEFAULT_CONFIG,imageMode:'url',maxImages:2});
  assert.deepEqual(res.imageIndices,[1,2]);
});

test('payer alone is not proof of a fee amount', () => {
  const [d] = evaluatePost('剩余价值+500元 push出', [{
    pricing:{price_mode:'residual_plus_premium',amount:500,currency:'CNY'},
    push_fee_status:'buyer_pays', servers:[{}],
  }]);
  assert.equal(d.computed.premiumCny,500);
  assert.equal(d.computed.extraFee,null);
});

test('an absent fee currency cannot establish a matching CNY transfer fee', () => {
  const [d] = evaluatePost('剩余价值+125元 push出', [{
    pricing:{price_mode:'residual_plus_premium',amount:125,currency:'CNY'},
    extra_buyer_fee:125,extra_buyer_fee_type:'push_fee',push_fee_status:'buyer_pays',servers:[{}],
  }]);
  assert.equal(d.computed.premiumCny,125);
});

test('a failed image download leaves the next submitted image at position one', async () => {
  const entries = ['missing','ok'].map((url,i)=>({url,domIndex:i+2}));
  const res = await api.prepareImagesForLlm(entries,api.DEFAULT_CONFIG,null,{
    request:async ({url})=>({status:url==='ok'?200:404,response:{type:'image/png'}}),
    resize:async ()=>'data:image/png;base64,QUJD',
  });
  assert.equal(res.failed,1);
  assert.deepEqual(res.imageIndices,[3]);
});

test('P0-1 regression: per-machine spec or renewal numbers and equal-amount sibling deals never multiply explicit bundle totals', () => {
  for (const unitFlag of [false, true]) {
    const [bundleDisk] = evaluatePost('出两台机器，每台100G硬盘，打包总价100元出，走中介', [{
      is_bundled: true,
      quantity: 2,
      is_unit_price: unitFlag,
      escrow: { mentioned: true, fee_payer: 'buyer' },
      pricing: { price_mode: 'total', amount: 100, currency: 'CNY', explicit_total: true },
      servers: [{ label: 'VPS 1' }, { label: 'VPS 2' }],
    }]);
    assert.equal(bundleDisk.computed.isUnitPrice, false);
    assert.equal(bundleDisk.computed.quantity, null);
    assert.equal(bundleDisk.computed.askingTotalCny, 100);
    assert.equal(bundleDisk.computed.priceLabel, '总价');
    assert.equal(bundleDisk.computed.escrow.feeCny, 5);
  }

  const [bundleRenew] = evaluatePost('出两台机器，每台100元/年，100元打包出', [{
    is_bundled: true,
    is_unit_price: false,
    pricing: { price_mode: 'total', amount: 100, currency: 'CNY' },
    servers: [{ label: 'VPS 1' }, { label: 'VPS 2' }],
  }]);
  assert.equal(bundleRenew.computed.isUnitPrice, false);
  assert.equal(bundleRenew.computed.askingTotalCny, 100);

  const sameAmtSiblings = evaluatePost('A机300出；B号300/个', [
    { title: 'A机', is_unit_price: false, pricing: { price_mode: 'total', amount: 300, currency: 'CNY' }, servers: [{ label: 'A机' }] },
    { title: 'B号', is_unit_price: true, pricing: { price_mode: 'total', amount: 300, currency: 'CNY' }, servers: [{ label: 'B号' }] },
  ]);
  assert.deepEqual(sameAmtSiblings.map(d => [d.computed.isUnitPrice, d.computed.priceLabel]), [[false, '总价'], [true, '单价']]);
});

test('P1-1 regression: residual answer guard never deletes main-post prices or matches day counts', () => {
  for (const [mainBody, replyText, expectedPrice] of [
    ['价格：40元，包push', '¥40', 40],
    ['40元包push', '¥40', 40],
    ['明盘40.00元', '¥40', 40],
    ['价格：10元，包push', '剩10天，40元', 10],
  ]) {
    const r = api.evaluateTradeAnalysis(
      {
        trade_type: 'sell',
        deals: [{ pricing: { price_mode: 'total', amount: expectedPrice, currency: 'CNY', stated_residual_cny: 40 }, servers: [{}] }],
      },
      '2026-12-14',
      FX,
      '',
      {
        postText: `出小鸡\n${mainBody}\n${replyText}`,
        opReplies: [{ replyTo: '剩余价值多少', text: replyText }],
      }
    );
    assert.equal(r.deals[0].computed.priceMode, 'total', mainBody);
    assert.equal(r.deals[0].computed.askingTotalCny, expectedPrice, mainBody);
  }
});

test('P1-2 regression: main-post quantity takes precedence over pre-edit replies and preserves zero-text image quantities', () => {
  const mkDeals = (qty) => ['A', 'B'].map(title => ({
    title,
    quantity: qty,
    is_unit_price: true,
    pricing: { price_mode: 'total', amount: title === 'A' ? 70 : 80, currency: 'CNY' },
    servers: [{ label: title }],
  }));

  // 1. Main post "一共10台" + pre-edit reply "我要买10台" must NOT double-count into [10, 10] (20 total)
  const rSame = api.evaluateTradeAnalysis(
    { trade_type: 'buy', deals: mkDeals(10) },
    '2026-12-14',
    FX,
    '',
    {
      postText: '收A、B，一共10台，A 70/台，B 80/台',
      opReplies: [{ beforeMainEdit: true, text: '我要买10台' }],
    }
  );
  assert.deepEqual(rSame.deals.map(d => d.computed.quantity), [null, null]);
  assert.deepEqual(rSame.requirements, ['共10台，分配待确认']);

  // 2. Main post updated to "共5台" overrides stale pre-edit reply "我要买10台"
  const rUpdated = api.evaluateTradeAnalysis(
    { trade_type: 'buy', deals: mkDeals(10) },
    '2026-12-14',
    FX,
    '',
    {
      postText: '收A、B，共5台',
      opReplies: [{ beforeMainEdit: true, text: '我要买10台' }],
    }
  );
  assert.deepEqual(rUpdated.deals.map(d => d.computed.quantity), [null, null]);
  assert.deepEqual(rUpdated.requirements, ['共5台，分配待确认']);

  // 3. Zero quantity mentions in text (e.g. extracted from screenshot table) preserves per-deal quantities
  const rImage = api.evaluateTradeAnalysis(
    { trade_type: 'sell', deals: mkDeals(2) },
    '2026-12-14',
    FX,
    '',
    { postText: '按图分出 A 和 B', imageCount: 1 }
  );
  assert.deepEqual(rImage.deals.map(d => d.computed.quantity), [2, 2]);
});

test('P1-3 regression: spec-suffixed server labels do not veto unsigned CNY bids, while Chinese/ISO foreign currencies are excluded', () => {
  const evalBid = (postText, label, disk = null) =>
    evaluatePost(postText, [{
      pricing: { price_mode: 'unknown' },
      servers: [{ label, specs: { disk } }],
    }], 'buy')[0];

  const b100 = evalBid('年付7刀 100收一台', 'VPS 100G', '100G');
  assert.equal(b100.computed.askingTotalCny, 100);

  const b40 = evalBid('收一台zouter\n2C 6G 40收一台', '2C 6G 40G', '40G');
  assert.equal(b40.computed.askingTotalCny, 40);
  assert.equal(b40.servers[0].specs.disk, null);

  for (const fxBid of ['美元 50 收', '欧元 50 收', 'AUD 50 收', 'CA$ 50 收']) {
    const d = evalBid(fxBid, '普通机型');
    assert.notEqual(d.computed.priceMode, 'total', fxBid);
  }
});

test('final boundary tightening: renewal-per-unit prefix, space-separated equal-price siblings, independent OP sale reply, >=20 qty update, and range prefix guard', () => {
  // 1. "续费100元/台，100元打包出" never multiplies bundle total by 2
  const [bundleRenewUnit] = evaluatePost('出两台机器，续费100元/台，100元打包出', [{
    title: 'VPS',
    quantity: 2,
    is_unit_price: false,
    is_bundled: true,
    escrow: { mentioned: true, fee_payer: 'buyer' },
    pricing: { price_mode: 'total', currency: 'CNY', amount: 100 },
    servers: [{ label: 'VPS1' }, { label: 'VPS2' }],
  }]);
  assert.equal(bundleRenewUnit.computed.isUnitPrice, false);
  assert.equal(bundleRenewUnit.computed.askingTotalCny, 100);
  assert.equal(bundleRenewUnit.computed.escrow.feeCny, 5);

  // 2. Space-separated equal-price sibling deals preserve per-deal unit evidence / model judgment
  const spaceSiblings = evaluatePost('A机300出 B号300/个', [
    { title: 'A机', is_unit_price: false, pricing: { price_mode: 'total', amount: 300, currency: 'CNY' }, servers: [{ label: 'A机' }] },
    { title: 'B号', is_unit_price: true, pricing: { price_mode: 'total', amount: 300, currency: 'CNY' }, servers: [{ label: 'B号' }] },
  ]);
  assert.deepEqual(spaceSiblings.map(d => [d.computed.isUnitPrice, d.computed.priceLabel]), [[false, '总价'], [true, '单价']]);

  // 3. Independent OP sale reply ("40元包push") is never deleted when another OP reply answers residual ("¥40")
  const saleAndResReplies = api.evaluateTradeAnalysis(
    { trade_type: 'sell', deals: [{ pricing: { price_mode: 'total', amount: 40, price_evidence: '40元包push' }, servers: [{}] }] },
    '2026-12-14',
    FX,
    '',
    {
      postText: '出 VPS\n40元包push\n¥40',
      opReplies: [
        { replyTo: '多少出', text: '40元包push' },
        { replyTo: '剩余价值多少', text: '¥40' },
      ],
    }
  );
  assert.equal(saleAndResReplies.deals[0].computed.askingTotalCny, 40);

  // 4. Main post updated quantity >= 20 ("共20台") supersedes stale pre-edit reply ("我要买10台")
  const qty20 = api.evaluateTradeAnalysis(
    {
      trade_type: 'buy',
      deals: ['A', 'B'].map((t, i) => ({
        title: t,
        quantity: 10,
        is_unit_price: true,
        pricing: { price_mode: 'total', amount: i ? 80 : 70, currency: 'CNY' },
        servers: [{ label: t }],
      })),
    },
    '2026-12-14',
    FX,
    '',
    { postText: '收A、B，共20台', opReplies: [{ beforeMainEdit: true, text: '我要买10台' }] }
  );
  assert.deepEqual(qty20.deals.map(d => d.computed.quantity), [null, null]);
  assert.deepEqual(qty20.requirements, ['共20台，分配待确认']);

  // 5. Range bid branch shares full foreign-currency and premium-modifier prefix protection
  for (const rangeStr of ['USD 50~80 收', '溢价最高 100~200收']) {
    const [d] = evaluatePost(rangeStr, [{ pricing: { price_mode: 'unknown' }, servers: [{ label: 'VPS' }] }], 'buy');
    assert.equal(d.computed.askingTotalCny, null, rangeStr);
  }

  // 6. Per-unit scope ("每台总价235元" / "每台235元全包") is never intercepted by whole-order total/bundle rules
  for (const phrase of ['每台总价235元', '每台235元全包']) {
    const [u] = evaluatePost(`出两台，可单出，${phrase}`, [{
      title: '同款',
      quantity: 2,
      is_unit_price: true,
      escrow: { mentioned: true, fee_payer: 'buyer' },
      pricing: { price_mode: 'total', currency: 'CNY', amount: 235, price_evidence: phrase },
      servers: [{ label: '同款' }],
    }]);
    assert.equal(u.computed.isUnitPrice, true, phrase);
    assert.equal(u.computed.quantity, 2, phrase);
    assert.equal(u.computed.escrow.feeCny, 23.5, phrase);
  }

  // 7. Joint-sale "合售" equal to per-unit renewal is preserved as bundle total
  const [joint] = evaluatePost('出两台同款，续费235元/台，235元合售', [{
    title: '同款',
    quantity: 2,
    is_unit_price: false,
    is_bundled: true,
    escrow: { mentioned: true, fee_payer: 'buyer' },
    pricing: { price_mode: 'total', currency: 'CNY', amount: 235 },
    servers: [{ label: '同款1' }, { label: '同款2' }],
  }]);
  assert.equal(joint.computed.isUnitPrice, false);
  assert.equal(joint.computed.askingTotalCny, 235);
  assert.equal(joint.computed.escrow.feeCny, 11.75);
});

test('relative expiry year calibration anchors to content timestamp, respects explicit full years, and skips multi-deal ambiguity', () => {
  // 1. #1129255: Dec 2026 post saying "明年12月3号过期" corrects model's 2026-12-03 to 2027-12-03
  const r2026 = api.evaluateTradeAnalysis(
    {
      trade_type: 'sell',
      deals: [{
        pricing: { price_mode: 'total', amount: 160, currency: 'CNY' },
        servers: [{ label: 'mhyidc DE 9929', billing: { cycle: 'annual', renew_price: 143.92, currency: 'CNY', expire_date: '2026-12-03', price_source: 'post' } }],
      }],
    },
    '2026-12-14',
    FX,
    '',
    {
      postTime: '2026-12-14 19:02:50',
      postEditTime: '2026-12-14 19:09:15',
      mainText: '已出 首发款 mhyidc\n明年12月3号过期\n总价160',
      postText: '已出 首发款 mhyidc\n明年12月3号过期\n总价160',
    }
  );
  assert.equal(r2026.deals[0].servers[0].computed.expireDate, '2027-12-03');
  assert.equal(r2026.deals[0].servers[0].computed.isExpired, false);
  assert.ok(r2026.deals[0].computed.residualCny > 135);

  // 2. Archived Dec 2025 post viewed in Dec 2026 keeps 2026-12-03 ("明年" relative to 2025 postTime = 2026)
  const r2025 = api.evaluateTradeAnalysis(
    {
      trade_type: 'sell',
      deals: [{
        pricing: { price_mode: 'total', amount: 160, currency: 'CNY' },
        servers: [{ label: 'VPS', billing: { cycle: 'annual', renew_price: 143.92, currency: 'CNY', expire_date: '2026-12-03', price_source: 'post' } }],
      }],
    },
    '2026-12-14',
    FX,
    '',
    {
      postTime: '2025-12-20 10:00:00',
      mainText: '出机器\n明年12月3号过期\n总价160',
      postText: '出机器\n明年12月3号过期\n总价160',
    }
  );
  assert.equal(r2025.deals[0].servers[0].computed.expireDate, '2026-12-03');

  // 3. Cross-New-Year title edit (created 2026-12-28, edited 2027-01-02 to mark sold) does NOT push 2027-12-03 to 2028
  const rCrossYear = api.evaluateTradeAnalysis(
    {
      trade_type: 'sell',
      deals: [{
        pricing: { price_mode: 'total', amount: 160, currency: 'CNY' },
        servers: [{ label: 'VPS', billing: { cycle: 'annual', renew_price: 143.92, currency: 'CNY', expire_date: '2027-12-03', price_source: 'post' } }],
      }],
    },
    '2027-01-02',
    FX,
    '',
    {
      postTime: '2026-12-28 20:00:00',
      postEditTime: '2027-01-02 09:00:00',
      mainText: '已出 机器\n明年12月3号过期\n总价160',
      postText: '已出 机器\n明年12月3号过期\n总价160',
    }
  );
  assert.equal(rCrossYear.deals[0].servers[0].computed.expireDate, '2027-12-03');

  // 4. OP reply relative date uses reply's own timestamp
  const rReply = api.evaluateTradeAnalysis(
    {
      trade_type: 'sell',
      deals: [{
        pricing: { price_mode: 'total', amount: 100, currency: 'CNY' },
        servers: [{ label: 'VPS', billing: { cycle: 'annual', renew_price: 120, currency: 'CNY', expire_date: '2026-05-10', price_source: 'post' } }],
      }],
    },
    '2027-01-03',
    FX,
    '',
    {
      postTime: '2026-12-30 12:00:00',
      postEditTime: '2027-01-03 08:00:00',
      mainText: '已出 100出小鸡',
      opReplies: [{ time: '2026-12-30 12:05:00', beforeMainEdit: true, text: '明年5月10日到期' }],
      postText: '已出 100出小鸡',
    }
  );
  assert.equal(rReply.deals[0].servers[0].computed.expireDate, '2027-05-10');

  // 5. Explicit 4-digit year in text always wins
  const rExplicit = api.evaluateTradeAnalysis(
    {
      trade_type: 'sell',
      deals: [{
        pricing: { price_mode: 'total', amount: 50, currency: 'CNY' },
        servers: [{ label: 'VPS', billing: { cycle: 'annual', renew_price: 100, currency: 'CNY', expire_date: '2026-12-03', price_source: 'post' } }],
      }],
    },
    '2026-12-14',
    FX,
    '',
    { postTime: '2026-12-14 10:00:00', mainText: '2026-12-03到期，明年12月3号前不续了', postText: '2026-12-03到期，明年12月3号前不续了' }
  );
  assert.equal(rExplicit.deals[0].servers[0].computed.expireDate, '2026-12-03');
});

test('false range upper bound is cleared only when amounts belong to split clauses, preserving legitimate ranges', () => {
  // 1. #1123109: "剩余价值-200收618以下的" clears hallucinated amount_max: 618
  const [falseRange] = evaluatePost('收PQS\n日本CN2 剩余价值-200收618以下的', [{
    trade_type: 'buy',
    pricing: { price_mode: 'residual_minus_discount', amount: 200, amount_max: 618, currency: 'CNY', price_evidence: '剩余价值-200收618以下的' },
    servers: [{ label: '日本CN2 VPS' }],
  }], 'buy');
  assert.equal(falseRange.computed.premiumCny, -200);
  assert.equal(falseRange.computed.premiumMaxCny, null);

  // 2. Legitimate ranges (~ / 至 / 到 / 最低...最高) are all preserved
  for (const expr of ['预算 100~200 收', '预算 100至200 收', '预算 100到200 收', '预算最低100，最高200']) {
    const [ok] = evaluatePost(expr, [{
      trade_type: 'buy',
      pricing: { price_mode: 'total', amount: 100, amount_max: 200, currency: 'CNY', price_evidence: expr },
      servers: [{ label: 'VPS' }],
    }], 'buy');
    assert.deepEqual([ok.computed.askingTotalCny, ok.computed.askingTotalMaxCny], [100, 200], expr);
  }
});

test('Chinese "N元一个 / NCNY一个" unit pricing recognizes unit scope while excluding monthly billing and bundle totals', () => {
  for (const phrase of ['40CNY一个', '40元一个', '¥40一个']) {
    const [gv] = evaluatePost(`出Google Voice号码，${phrase}，批发可便宜`, [{
      pricing: { price_mode: 'total', amount: 40, currency: 'CNY', price_evidence: phrase },
      servers: [{ label: 'Google Voice' }],
    }]);
    assert.equal(gv.computed.isUnitPrice, true, phrase);
    assert.equal(gv.computed.priceLabel, '单价', phrase);
    assert.equal(gv.computed.quantityUnit, '个', phrase);
  }

  // Must NOT match "40元一个月" (1 month) or "续费40元一个" or "总价40元，一台"
  for (const nonUnit of ['出小鸡，租金40元一个月，40出', '出账号，续费40元一个，打包总价40元', '总价40元，一台小鸡']) {
    const [d] = evaluatePost(nonUnit, [{
      pricing: { price_mode: 'total', amount: 40, currency: 'CNY' },
      servers: [{ label: 'VPS' }],
    }]);
    assert.equal(d.computed.isUnitPrice, false, nonUnit);
    assert.equal(d.computed.priceLabel, '总价', nonUnit);
  }
});

test('transfer-method tiered quotes reconcile duplicated amounts under 1-to-1 bijection while preserving premium vs total semantics', () => {
  // 1. #1109877: "溢价2500+剩余价值收个改邮...\n如果原邮4000收，改邮2500" corrects duplicated [2500, 2500] -> [+4000, +2500]
  const bwg = evaluatePost(
    '【帖在就还收】溢价2500+剩余价值收个改邮搬瓦工667有人出吗\n如果原邮4000收，改邮2500，有人愿意出吗',
    [
      {
        title: '收搬瓦工667 原邮',
        trade_type: 'buy',
        transfer_method: '原邮',
        requirements: ['原邮交付', '溢价2500+剩余价值'],
        pricing: { price_mode: 'residual_plus_premium', amount: 2500, stated_premium: 2500, currency: 'CNY', raw_price_text: '原邮4000收' },
        servers: [{ label: '搬瓦工 667' }],
      },
      {
        title: '收搬瓦工667 改邮',
        trade_type: 'buy',
        transfer_method: '改邮',
        requirements: ['改邮交付', '溢价2500+剩余价值'],
        pricing: { price_mode: 'residual_plus_premium', amount: 2500, currency: 'CNY' },
        servers: [{ label: '搬瓦工 667' }],
      },
    ],
    'buy'
  );
  assert.deepEqual(bwg.map(d => d.computed.premiumCny), [4000, 2500]);
  assert.ok(!bwg[0].requirements.some(r => r.includes('2500')));

  // 2. Total-budget tiers keep price_mode === 'total'
  const totTiers = evaluatePost(
    '收台小鸡，原邮400收，改邮300收',
    [
      { title: '原邮', trade_type: 'buy', transfer_method: '原邮', pricing: { price_mode: 'total', amount: 300, currency: 'CNY' }, servers: [{}] },
      { title: '改邮', trade_type: 'buy', transfer_method: '改邮', pricing: { price_mode: 'total', amount: 300, currency: 'CNY' }, servers: [{}] },
    ],
    'buy'
  );
  assert.deepEqual(totTiers.map(d => [d.computed.priceMode, d.computed.askingTotalCny]), [['total', 400], ['total', 300]]);

  // 3. Already-distinct model amounts are left untouched
  const distinct = evaluatePost(
    '收台小鸡，原邮400收，改邮300收',
    [
      { title: '原邮', trade_type: 'buy', transfer_method: '原邮', pricing: { price_mode: 'total', amount: 400, currency: 'CNY' }, servers: [{}] },
      { title: '改邮', trade_type: 'buy', transfer_method: '改邮', pricing: { price_mode: 'total', amount: 300, currency: 'CNY' }, servers: [{}] },
    ],
    'buy'
  );
  assert.deepEqual(distinct.map(d => d.computed.askingTotalCny), [400, 300]);
});

test('collapsed and history sold status labels follow per-deal trade direction (已收 / 已租 / 已出)', () => {
  assert.equal(api.formatSoldStatusLabel('buy'), '已收');
  assert.equal(api.formatSoldStatusLabel('rent'), '已租');
  assert.equal(api.formatSoldStatusLabel('sell'), '已出');
  const src = fs.readFileSync(new URL('../nodeseek-trade-ai.user.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /d\.status === 'sold' \? '\(已出\)'/);
});

test('relative dates need an expiry label, independent of purchase or transfer dates', () => {
  const expiry = (text, expire_date = null) => {
    const postText = '出VPS，年付120元，总价160，' + text;
    const billing = { cycle: 'annual', renew_price: 120, currency: 'CNY', price_source: 'post', expire_date };
    const deal = { pricing: { price_mode: 'total', amount: 160 }, servers: [{ billing }] };
    const result = api.evaluateTradeAnalysis({ trade_type: 'sell', deals: [deal] }, '2026-12-14', FX, '',
      { postText, mainText: postText, postTime: '2026-12-14 12:00:00' });
    return result.deals[0].servers[0].computed.expireDate;
  };
  assert.equal(expiry('今年11月25日买的', '2027-11-25'), '2027-11-25');
  assert.equal(expiry('明年3月1日开放Push'), null);
  assert.equal(expiry('明年3月1日交付，到期时间：明年9月5日'), '2027-09-05');
  assert.equal(expiry('到期日：后年2/29'), '2028-02-29');
  assert.equal(expiry('明年3.1到期'), '2027-03-01');
});

function transferTiers(first, second, requirements = []) {
  return [first, second].map((pricing, i) => ({
    transfer_method: i ? '改邮' : '原邮', servers: [{}], requirements: i ? [] : requirements,
    pricing: { price_mode: 'total', currency: 'CNY', ...pricing },
  }));
}

test('transfer tiers never infer CNY from foreign, image or range quotes', () => {
  for (const [text, first] of [
    ['原邮100 USD，改邮80 USD', { currency: 'USD' }],
    ['原邮100收，改邮80收', { currency: 'USD' }],
    ['原邮100收，改邮80收', { price_source: 'image' }],
    ['原邮100 美元，改邮80 美元', {}],
    ['原邮100 - 150收，改邮80收', {}],
  ]) {
    const deals = transferTiers({ amount: 100, ...first }, { price_mode: 'unknown' });
    const [, second] = evaluatePost('收VPS，' + text, deals, 'buy');
    assert.equal(second.computed.askingTotalCny, null, text);
  }
  const [range] = evaluatePost('收VPS，原邮400 - 500收，改邮300收',
    transferTiers({ amount: 300, amount_max: 500 }, { amount: 300 }), 'buy');
  assert.equal(range.computed.askingTotalMaxCny, 500);
});

test('transfer price reconciliation preserves unrelated requirements with the same number', () => {
  const requirements = ['带宽至少300Mbps', '续费300元/年', '预算300元'];
  const [first] = evaluatePost('收VPS，原邮400收，改邮300收，带宽至少300Mbps，续费300元/年',
    transferTiers({ amount: 300 }, { amount: 300 }, requirements), 'buy');
  assert.equal(first.computed.askingTotalCny, 400);
  assert.deepEqual(first.requirements, requirements.slice(0, 2));
});

test('generated price text cannot validate a range contradicted by the post', () => {
  const pricing = { price_mode: 'residual_minus_discount', amount: 200, amount_max: 618,
    currency: 'CNY', raw_price_text: '折价200~618', price_evidence: '200至618' };
  const run = (text, source) => evaluatePost(text, [{
    pricing: { ...pricing, price_source: source }, servers: [{}],
  }], 'buy')[0].computed;
  const single = run('剩余价值-200收618以下的', 'post');
  assert.equal(single.premiumCny, -200);
  assert.equal(single.premiumMaxCny, null);
  assert.equal(single.rawPriceText, null);
  assert.equal(run('剩余价值-200收618以下的', 'image').premiumMaxCny, -618);
  assert.equal(run('折价200~618收，年付618', 'post').premiumMaxCny, -618);
});

test('non-numeric "预算有限" and retail "官网现价" do not disable signed-premium or sum-equation reconciliation', () => {
  // 1. #1129534: "+200收" in title with OP reply "预算有限" restores +¥200 target premium
  const [bero200] = evaluatePost('[收]+200收bero十周年49o剩余时长最高一年\nrt\n剩余太多两年的吃不下预算有限', [{
    trade_type: 'buy',
    pricing: { price_mode: 'total', amount: 200, currency: 'CNY' },
    servers: [{ label: 'Bero Host 十周年 49o' }],
  }], 'buy');
  assert.equal(bero200.computed.priceMode, 'residual_plus_premium');
  assert.equal(bero200.computed.premiumCny, 200);
  assert.equal(bero200.computed.askingTotalCny, null);

  // Reverse: explicit numeric "预算至6000" (#1118576) still blocks signedOffer from overriding total: 6000
  const [fontana6000] = evaluatePost('【已收】：+6000 DMIT的活动鸡Fontana\n加预算至6000收一台', [{
    trade_type: 'buy',
    pricing: { price_mode: 'total', amount: 6000, currency: 'CNY' },
    servers: [{ label: 'DMIT Fontana' }],
  }], 'buy');
  assert.equal(fontana6000.computed.priceMode, 'total');
  assert.equal(fontana6000.computed.askingTotalCny, 6000);

  // 2. #1129551: "剩余价值 57 + 30 = ¥87" with "官网现价 $13/月" preserves explicit ¥87 total
  const [tamago87] = evaluatePost(
    '【出】Tamago 香港 WTT NAT 1000M（ 月付 $8 / 剩余价值 57 + 30 = ¥87 / NS邮箱Push出 ）\n官网现价 $13/月 缺货\n售价公式：剩余价值 ¥57.00 + 溢价 ¥30.00 = ¥87',
    [{
      pricing: { price_mode: 'residual_plus_premium', amount: 30, currency: 'CNY' },
      servers: [{ label: 'Tamago WTT NAT', billing: { cycle: 'monthly', renew_price: 8, currency: 'USD', expire_date: '2027-01-16', price_source: 'post' } }],
    }]
  );
  assert.equal(tamago87.computed.priceMode, 'total');
  assert.equal(tamago87.computed.askingTotalCny, 87);
  assert.equal(tamago87.computed.statedPremiumCny, 30);
});

test('multi-deal signed buy "+N收" applies to buy items inside mixed exchange+buy posts', () => {
  // #1122509: "[换/收机] +100 JCloud High 01 换 Ryzen 01\n或者+330r收Ryzen 01"
  const deals = evaluatePost('[换/收机] +100 JCloud High 01 换 Ryzen 01\n或者+330r收Ryzen 01', [
    {
      title: 'JCloud High 01 换 Ryzen 01',
      trade_type: 'exchange',
      pricing: { price_mode: 'residual_plus_premium', amount: 100, currency: 'CNY' },
      servers: [{ label: 'JCloud High 01' }],
    },
    {
      title: '+330r 收 Ryzen 01',
      trade_type: 'buy',
      pricing: { price_mode: 'total', amount: 330, currency: 'CNY' },
      servers: [{ label: 'Ryzen 01' }],
    },
  ], 'exchange');
  assert.equal(deals[0].computed.premiumCny, 100);
  assert.equal(deals[1].computed.priceMode, 'residual_plus_premium');
  assert.equal(deals[1].computed.premiumCny, 330);
  assert.equal(deals[1].computed.askingTotalCny, null);
});

test('joint total "共N元" without trailing 出 restores total while ignoring cost/renewal totals', () => {
  // #1122379: "[已出]+230出JCLOUD KVM HIGH 01\n12月24日到期，共242元，官方push"
  const [jcloud242] = evaluatePost('[已出]+230出JCLOUD KVM HIGH 01\n12月24日到期，共242元，官方push', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 230, currency: 'CNY' },
    servers: [{ label: 'JCLOUD KVM HIGH 01' }],
  }]);
  assert.equal(jcloud242.computed.priceMode, 'total');
  assert.equal(jcloud242.computed.askingTotalCny, 242);
  assert.equal(jcloud242.computed.statedPremiumCny, 230);

  // Reverse: "原价共300元" or "续费共100元" never triggers jointTotal
  const [costOnly] = evaluatePost('出小鸡\n两年续费共100元，带价来', [{
    pricing: { price_mode: 'unknown' },
    servers: [{ label: 'VPS' }],
  }]);
  assert.equal(costOnly.computed.askingTotalCny, null);
});

test('same-sentence "剩余价值 + push费，N块" folds Push fee into total outlay across multi-item posts', () => {
  // #1122200: "1、ppflight lite s2，月付5.5刀（可转年付49刀），还剩12天，剩余价值2刀+3刀push费，34块。"
  const deals = evaluatePost(
    '[已出]摸完了，出🐔\n1、ppflight lite s2，月付5.5刀（可转年付49刀），还剩12天，剩余价值2刀+3刀push费，34块。\n2、shandun三网优化，21收的原价出。',
    [
      {
        title: 'ppflight lite s2',
        status: 'sold',
        pricing: { price_mode: 'total', amount: 34, currency: 'CNY' },
        extra_buyer_fee: 3,
        extra_buyer_fee_currency: 'USD',
        extra_buyer_fee_type: 'push_fee',
        push_fee_status: 'buyer_pays',
        transfer_method: '官方Push',
        servers: [{ label: 'ppflight lite s2', billing: { cycle: 'monthly', renew_price: 5.5, currency: 'USD', remaining_days: 12, price_source: 'post' } }],
      },
      {
        title: 'shandun三网优化',
        status: 'sold',
        pricing: { price_mode: 'total', amount: 21, currency: 'CNY' },
        servers: [{ label: 'shandun' }],
      },
    ]
  );
  assert.equal(deals[0].computed.askingTotalCny, 34);
  assert.ok(deals[0].computed.includedFeeCny > 19 && deals[0].computed.includedFeeCny < 21);
  assert.equal(deals[0].computed.extraFee, null);
  assert.equal(deals[0].computed.pushFeeStatus, 'included');
});

test('leading "已租" title marker sets sold completion status and preserves "已租" badge label', () => {
  // #1122822: "已租 收台RFC HK BF或者39.9"
  const r = api.evaluateTradeAnalysis(
    {
      trade_type: 'buy',
      trade_status: 'active',
      deals: [
        { title: '收 RFC HK BF', trade_type: 'buy', status: 'active', pricing: { price_mode: 'residual_plus_premium', amount: 20, currency: 'CNY' }, servers: [{}] },
        { title: '收 39.9 套餐', trade_type: 'buy', status: 'active', pricing: { price_mode: 'residual_plus_premium', amount: 350, currency: 'CNY' }, servers: [{}] },
      ],
    },
    '2026-12-14',
    FX,
    '',
    { postText: '已租 收台RFC HK BF或者39.9\nBF +20收\n39.9 +350收' }
  );
  assert.equal(r.tradeStatus, 'sold');
  assert.equal(r.soldStatusLabel, '已租');
});

test('relative month expiry ("下个月D号到期" / "本月D日到期") resolves from content timestamp and requires expiry label', () => {
  const resolveExp = (line, postTime = '2026-12-14 21:23:45') => {
    const postText = '[出] ByteVirt\n' + line;
    const r = api.evaluateTradeAnalysis(
      {
        trade_type: 'sell',
        deals: [{
          pricing: { price_mode: 'total', amount: 30, currency: 'CNY' },
          servers: [{ label: 'ByteVirt', billing: { cycle: 'monthly', renew_price: 4, currency: 'USD', expire_date: null, price_source: 'post' } }],
        }],
      },
      '2026-12-14',
      FX,
      '',
      { postTime, mainText: postText, postText }
    );
    return r.deals[0].servers[0].computed.expireDate;
  };
  assert.equal(resolveExp('下个月13号到期'), '2027-01-13');
  assert.equal(resolveExp('下月5日过期', '2026-05-20 10:00:00'), '2026-06-05');
  assert.equal(resolveExp('本月28号到期'), '2026-12-28');
  assert.equal(resolveExp('下个月13号开放Push'), null);
});

test('verb-less "共N元" sums of balance, renewal, or fees never upgrade unpriced posts to sale totals', () => {
  for (const line of [
    '账户余额共300元，带价来',
    '两台机器每年续费100元，一共200元，带价来',
    '已交了两年的费用，共300元，售价私聊',
    '账户里有余额和赠金，合计90元，带价来',
    '中介费和过户费合计50元，带价来',
  ]) {
    const [d] = evaluatePost('出VPS\n' + line, [{
      trade_type: 'sell',
      pricing: { price_mode: 'unknown', amount: null, currency: 'CNY' },
      servers: [{ label: 'VPS' }],
    }]);
    assert.equal(d.computed.priceMode, 'unknown', line);
    assert.equal(d.computed.askingTotalCny, null, line);
  }
});

test('explicit "另付...push费" takes strict precedence over arithmetic fee-inclusion coincidences', () => {
  for (const [line, fee, cur] of [
    ['A 剩余价值100元+溢价20元，120元，另付20元push费。', 20, 'CNY'],
    ['A 剩余价值100元+20元，120元，另付push费20元。', 20, 'CNY'],
    ['A 剩余价值100元+20元，120元，另付3刀push费。', 3, 'USD'],
    ['A 剩余价值100元+溢价20元，120元，push费20元自理。', 20, 'CNY'],
  ]) {
    const deals = evaluatePost(`出两台\n${line}\nB 50出`, [
      {
        title: 'A',
        pricing: { price_mode: 'total', amount: 120, currency: 'CNY', stated_residual_cny: 100 },
        extra_buyer_fee: fee,
        extra_buyer_fee_currency: cur,
        extra_buyer_fee_type: 'push_fee',
        push_fee_status: 'buyer_pays',
        servers: [{ label: 'A' }],
      },
      {
        title: 'B',
        pricing: { price_mode: 'total', amount: 50, currency: 'CNY' },
        servers: [{ label: 'B' }],
      },
    ]);
    assert.equal(deals[0].computed.askingTotalCny, 120, line);
    assert.equal(deals[0].computed.includedFeeCny, null, line);
    assert.equal(deals[0].computed.extraFee, fee, line);
  }
});

test('mixed exchange+buy posts never bleed exchange "+N换" onto same-amount buy budgets, and budget caps protect totals', () => {
  for (const txt of [
    '+100 换B，另收C，出价100元',
    'A +100元换B，另收C，100元以内',
    'A +100元换B，另收C，价格100元',
  ]) {
    const deals = evaluatePost(txt, [
      { trade_type: 'exchange', pricing: { price_mode: 'residual_plus_premium', amount: 100, currency: 'CNY' }, servers: [{ label: 'A' }] },
      { trade_type: 'buy', pricing: { price_mode: 'total', amount: 100, currency: 'CNY' }, servers: [{ label: 'C' }] },
    ], 'exchange');
    assert.equal(deals[0].computed.priceMode, 'residual_plus_premium', txt);
    assert.equal(deals[1].computed.priceMode, 'total', txt);
    assert.equal(deals[1].computed.askingTotalCny, 100, txt);
  }

  for (const capLine of ['预算最多200元，含剩余价值', '预算不超过200元，含剩余价值', '预算200元，含剩余价值']) {
    const [d] = evaluatePost(`+200收台VPS\n${capLine}`, [{
      trade_type: 'buy',
      pricing: { price_mode: 'total', amount: 200, currency: 'CNY' },
      servers: [{ label: 'VPS' }],
    }], 'buy');
    assert.equal(d.computed.priceMode, 'total', capLine);
    assert.equal(d.computed.askingTotalCny, 200, capLine);
  }
});

test('relative month expiry corrects wrong model month when day-of-month matches', () => {
  for (const wrongExp of ['2026-12-13', '2027-02-13', null]) {
    const r = api.evaluateTradeAnalysis(
      {
        trade_type: 'sell',
        deals: [{
          pricing: { price_mode: 'total', amount: 50, currency: 'CNY' },
          servers: [{ label: 'VPS', billing: { cycle: 'monthly', renew_price: 50, currency: 'CNY', expire_date: wrongExp, price_source: 'post' } }],
        }],
      },
      '2026-12-14',
      FX,
      '',
      { postTime: '2026-12-14 21:23:45', mainText: '出VPS\n下个月13号到期', postText: '出VPS\n下个月13号到期' }
    );
    assert.equal(r.deals[0].servers[0].computed.expireDate, '2027-01-13', String(wrongExp));
  }
});

test('Push fee inclusion is isolated from escrow self-pay, sibling-item Push fees, and negated "不用另付"', () => {
  for (const [lineA, lineB] of [
    ['A 剩余价值100元+20元push费，120元，中介费自理。', 'B 50出'],
    ['A 剩余价值100元+20元push费，120元，不包中介费。', 'B 50出'],
    ['A 剩余价值100元+20元push费，120元。', 'B 50出，另付10元push费'],
    ['A 剩余价值100元+20元push费，120元，不用另付push费。', 'B 50出'],
  ]) {
    const deals = evaluatePost(`出两台\n${lineA}\n${lineB}`, [
      {
        title: 'A',
        pricing: { price_mode: 'total', amount: 120, currency: 'CNY', stated_residual_cny: 100 },
        extra_buyer_fee: 20,
        extra_buyer_fee_currency: 'CNY',
        extra_buyer_fee_type: 'push_fee',
        push_fee_status: 'buyer_pays',
        transfer_method: '官方Push',
        servers: [{ label: 'A' }],
      },
      {
        title: 'B',
        pricing: { price_mode: 'total', amount: 50, currency: 'CNY' },
        servers: [{ label: 'B' }],
      },
    ]);
    assert.equal(deals[0].computed.includedFeeCny, 20, lineA);
    assert.equal(deals[0].computed.extraFee, null, lineA);
  }
});

test('negated residual phrases ("不含剩余价值" / "不包残值") do not lock a "+N收" premium into a buyout total', () => {
  for (const neg of ['不含剩余价值，剩余另算', '不包残值']) {
    const [d] = evaluatePost(`+200收台VPS\n${neg}`, [{
      trade_type: 'buy',
      pricing: { price_mode: 'total', amount: 200, currency: 'CNY' },
      servers: [{ label: 'VPS' }],
    }], 'buy');
    assert.equal(d.computed.priceMode, 'residual_plus_premium', neg);
    assert.equal(d.computed.premiumCny, 200, neg);
  }
  const [inc] = evaluatePost('+200收台VPS\n含剩余价值', [{
    trade_type: 'buy',
    pricing: { price_mode: 'total', amount: 200, currency: 'CNY' },
    servers: [{ label: 'VPS' }],
  }], 'buy');
  assert.equal(inc.computed.priceMode, 'total');
  assert.equal(inc.computed.askingTotalCny, 200);
});

test('cross-comma balance or historical renewal sums on the same line do not overwrite a "+N出" premium', () => {
  for (const line of ['账户余额200元，赠金50元，合计250元', '去年续费两次，一共300元', '账户余额共300元']) {
    const [d] = evaluatePost(`溢价30出VPS\n${line}`, [{
      pricing: { price_mode: 'residual_plus_premium', amount: 30, currency: 'CNY' },
      servers: [{ label: 'VPS' }],
    }]);
    assert.equal(d.computed.priceMode, 'residual_plus_premium', line);
    assert.equal(d.computed.premiumCny, 30, line);
  }
  for (const okLine of [
    '残值100元，共130元',
    '12月24号到期，共130元，包push',
    '年付100元，残值80元，溢价30元，共110元',
    '月付100元，12月24号到期，共130元，包push',
    '年付100元。残值80元，溢价30元，共110元',
  ]) {
    const [d] = evaluatePost(`溢价30出VPS\n${okLine}`, [{
      pricing: { price_mode: 'residual_plus_premium', amount: 30, currency: 'CNY' },
      servers: [{ label: 'VPS' }],
    }]);
    assert.equal(d.computed.priceMode, 'total', okLine);
    assert.ok(d.computed.askingTotalCny >= 110, okLine);
  }
});

test('final seal:不包含/未包含 negation substring and equal-amount sibling Push fee isolation', () => {
  for (const neg of ['不包含剩余价值', '未包含残值']) {
    const [d] = evaluatePost(`+200收台VPS\n${neg}`, [{
      trade_type: 'buy',
      pricing: { price_mode: 'total', amount: 200, currency: 'CNY' },
      servers: [{ label: 'VPS' }],
    }], 'buy');
    assert.equal(d.computed.priceMode, 'residual_plus_premium', neg);
    assert.equal(d.computed.premiumCny, 200, neg);
  }

  for (const lineB of ['B 120元出，另付20元push费', 'B 120元出，push费自理']) {
    const deals = evaluatePost(`出两台\nA 剩余价值100元+20元push费，120元。\n${lineB}`, [
      {
        pricing: { price_mode: 'total', amount: 120, currency: 'CNY', stated_residual_cny: 100 },
        extra_buyer_fee: 20,
        extra_buyer_fee_currency: 'CNY',
        extra_buyer_fee_type: 'push_fee',
        push_fee_status: 'buyer_pays',
        transfer_method: '官方Push',
        servers: [{ label: 'A' }],
      },
      {
        pricing: { price_mode: 'total', amount: 120, currency: 'CNY', stated_residual_cny: 100 },
        extra_buyer_fee: 20,
        extra_buyer_fee_currency: 'CNY',
        extra_buyer_fee_type: 'push_fee',
        push_fee_status: 'buyer_pays',
        transfer_method: '官方Push',
        servers: [{ label: 'B' }],
      },
    ]);
    assert.equal(deals[0].computed.includedFeeCny, 20, lineB);
    assert.equal(deals[0].computed.extraFee, null, lineB);
    assert.equal(deals[1].computed.includedFeeCny, null, lineB);
    assert.equal(deals[1].computed.extraFee, 20, lineB);
  }
});

test('Step1 Pillar 1: explicit cash total priority ("总金额/总共/转让成交价"), date-vs-days circuit breaker, edit-time buy total, and echoed residual-balance dedup', () => {
  // 1. #1119950: "总金额144元（44元剩余+100溢价）" with contradictory 9d vs 2027-12-19 (370d) halts bogus ¥1,900 estimate
  const ganbeiRes = api.evaluateTradeAnalysis(
    {
      trade_type: 'sell',
      deals: [{
        escrow: { mentioned: true, fee_payer: 'buyer' },
        pricing: { price_mode: 'residual_plus_premium', amount: 100, currency: 'CNY', stated_residual_cny: 44 },
        servers: [{ label: '干杯云 148月付', billing: { cycle: 'monthly', renew_price: 148, currency: 'CNY', expire_date: '2027-12-19', remaining_days: 9, price_source: 'post' } }],
      }],
    },
    '2026-12-14',
    FX,
    '',
    { postText: '【已出】+100 出干杯云 特价版148月付\n续费价格：148 CNY/月付\n剩余天数：9天（2027-12-19 到期）\n剩余价值：44元\n总金额144元（44元剩余+100溢价）' }
  );
  const [ganbei144] = ganbeiRes.deals;
  assert.equal(ganbei144.computed.priceMode, 'total');
  assert.equal(ganbei144.computed.askingTotalCny, 144);
  assert.equal(ganbei144.computed.machineResidualCny, null);
  assert.equal(ganbei144.computed.statedResidualCny, 44);
  assert.equal(ganbei144.computed.escrow.feeCny, 7.2);
  assert.ok(ganbeiRes.pitfalls.some(p => /到期/.test(p)));

  // 2. #1116054 & #1109288: "转让成交价 ¥217.07" and "总共263" override title "+N出" dynamic proration
  const [dart217] = evaluatePost('217出 Dartnode\n+50 push转移出。\n转让成交价\t¥ 217.07', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 50, currency: 'CNY' },
    servers: [{ label: 'Dartnode', billing: { cycle: 'annual', renew_price: 24.99, currency: 'USD', expire_date: '2027-12-01', price_source: 'post' } }],
  }]);
  assert.equal(dart217.computed.askingTotalCny, 217.07);

  const [vmiss263] = evaluatePost('US.LA.TRI.Basic，剩余价值加130出包PUSH\n|总共263，push 需要30天', [{
    pricing: { price_mode: 'residual_plus_premium', amount: 130, currency: 'CNY' },
    servers: [{ label: 'Vmiss', billing: { cycle: 'annual', renew_price: 45, currency: 'CAD', expire_date: '2027-07-23', price_source: 'post' } }],
  }]);
  assert.equal(vmiss263.computed.askingTotalCny, 263);

  // 3. #1089456: Edited buy title "总价1800 收ovh..." overrides stale pre-edit reply "总价1500"
  const ovh1800 = api.evaluateTradeAnalysis(
    {
      trade_type: 'buy',
      deals: [{ trade_type: 'buy', pricing: { price_mode: 'total', amount: 1500, currency: 'CNY' }, servers: [{ label: 'OVH KS-LE-6' }] }],
    },
    '2026-12-14',
    FX,
    '',
    {
      postText: '总价1800 收ovh ie ks-le-6 2*1.92T Nvme rbx/gra\n如题，诚心收法国区',
      opReplies: [{ beforeMainEdit: true, text: '总价1500 收ovh ie ks-le-6 2*1.92T Nvme rbx/gra' }],
    }
  );
  assert.equal(ovh1800.deals[0].computed.askingTotalCny, 1800);

  // 4. #1118551: Stated residual 41.88 echoed into account_balance without any balance wording is cleared (with or without stated_residual_cny)
  for (const statedRes of [41.88, null]) {
    const [lightlayer] = evaluatePost('「交易中」+50出台lightlayer sjc 4.9\n剩余价值约41.88元', [{
      account_balance: 41.88,
      account_balance_currency: 'CNY',
      pricing: { price_mode: 'total', amount: 91, currency: 'CNY', stated_residual_cny: statedRes, stated_premium: 50 },
      servers: [{ label: 'LightLayer' }],
    }]);
    assert.equal(lightlayer.computed.accountBalanceCny, null);
  }
});

test('Step1 Pillar 2: foreign included Push fee ("56R包3刀push费用"), 3-term included Push conservation, split Push fee, and escrow-extraFee dedup', () => {
  // 1. #1129614: "56R包3刀push费用" converts $3 Push fee (~¥20.06) instead of deducting ¥3 CNY
  const [ppf56] = evaluatePost('【已出】ppf glide s1 4.5$/月\n剩余7天，56R包3刀push费用', [{
    pricing: { price_mode: 'total', amount: 56, currency: 'CNY', included_fee_cny: 3 },
    push_fee_status: 'included',
    transfer_method: '官方Push',
    servers: [{ label: 'PPFlight Glide S1', billing: { cycle: 'monthly', renew_price: 4.5, currency: 'USD', remaining_days: 7, price_source: 'post' } }],
  }]);
  assert.equal(ppf56.computed.askingTotalCny, 56);
  assert.ok(ppf56.computed.includedFeeCny > 19 && ppf56.computed.includedFeeCny < 21);
  assert.ok(ppf56.computed.machinePriceCny > 35 && ppf56.computed.machinePriceCny < 37);

  // 2. #1129664: "明盘 246 包 push（剩余 226.5 + 溢价 10 + 10r push费）" deducts ¥10 Push fee before computing net premium
  const [isvoro246] = evaluatePost('【已出】246包push 出 isvoro USLA Pro Mini 年付249款\n明盘 246 包 push（剩余 226.5 + 溢价 10 + 10r push费）', [{
    pricing: { price_mode: 'total', amount: 246, currency: 'CNY', stated_premium: 10 },
    extra_buyer_fee: 10,
    extra_buyer_fee_currency: 'CNY',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'included',
    transfer_method: '官方Push',
    servers: [{ label: 'isvoro USLA Pro Mini', billing: { cycle: 'annual', renew_price: 249, currency: 'CNY', expire_date: '2027-11-10', price_source: 'post' } }],
  }]);
  assert.equal(isvoro246.computed.includedFeeCny, 10);
  assert.equal(isvoro246.computed.machinePriceCny, 236);
  assert.ok(isvoro246.computed.premiumCny > 9.5 && isvoro246.computed.premiumCny < 11.5);

  // 3. #1120281: "剩余价值+push费（1刀）平分" renders "费用平摊" without charging full $1 buyer Push fee
  const [shandunSplit] = evaluatePost('【已出】 push出闪盾shandun 9929 GTT 3刀款\n剩余价值+push费（1刀）平分', [{
    pricing: { price_mode: 'negotiable', raw_price_text: '剩余价值+push费（1刀）平分' },
    extra_buyer_fee: 1,
    extra_buyer_fee_currency: 'USD',
    extra_buyer_fee_type: 'push_fee',
    push_fee_status: 'buyer_pays',
    transfer_method: '官方Push',
    servers: [{ label: 'shandun 9929 GTT' }],
  }]);
  assert.equal(shandunSplit.computed.pushFeeStatus, 'split');
  assert.equal(shandunSplit.computed.extraFee, null);
  assert.match(shandunSplit.computed.transferDisplay, /费用平摊/);

  // 4. #1117834: Escrow fee echoed into extra_buyer_fee ("other") is deduplicated
  const [dupEscrow] = evaluatePost('出机器，总价266，买家付中介13.30', [{
    escrow: { mentioned: true, fee_payer: 'buyer' },
    extra_buyer_fee: 13.3,
    extra_buyer_fee_currency: 'CNY',
    extra_buyer_fee_type: 'other',
    pricing: { price_mode: 'total', amount: 266, currency: 'CNY' },
    servers: [{ label: 'VPS' }],
  }]);
  assert.equal(dupEscrow.computed.escrow.feeCny, 13.3);
  assert.equal(dupEscrow.computed.extraChargeDisplay, null);
});

test('Step1 Pillar 3: "--/–" ranges, stated_premium-only ranges, body "+N收", shared "+N收 A或B", per-deal "+N出", "N+剩余出", and HKD renewal-only', () => {
  // 1. #1120038 ("接受溢价200--600") & #1115940 (stated_premium: 100 on "溢价50-100") & #1111902 ("【收】加40-80")
  const [jp200_600] = evaluatePost('【收】接受溢价\n接受溢价200--600', [{
    trade_type: 'buy',
    pricing: { price_mode: 'residual_plus_premium', amount: 200, currency: 'CNY' },
    servers: [{ label: 'JP VPS' }],
  }], 'buy');
  assert.deepEqual([jp200_600.computed.premiumCny, jp200_600.computed.premiumMaxCny], [200, 600]);

  const multiPrem = evaluatePost('收hostdzire\n印度荷兰溢价50-100，SFO lax溢价150左右', [
    { trade_type: 'buy', pricing: { price_mode: 'residual_plus_premium', amount: null, stated_premium: 100, currency: 'CNY' }, servers: [{ label: '印度/荷兰' }] },
    { trade_type: 'buy', pricing: { price_mode: 'residual_plus_premium', amount: 150, currency: 'CNY' }, servers: [{ label: 'SFO/LAX' }] },
  ], 'buy');
  assert.deepEqual([multiPrem[0].computed.premiumCny, multiPrem[0].computed.premiumMaxCny], [50, 100]);

  const [add40_80] = evaluatePost('【收】加40-80 NovixLink cogent 活动款年付\n直接私信带价来', [{
    trade_type: 'buy',
    pricing: { price_mode: 'negotiable', raw_price_text: '直接私信带价来' },
    servers: [{ label: 'NovixLink' }],
  }], 'buy');
  assert.deepEqual([add40_80.computed.premiumCny, add40_80.computed.premiumMaxCny], [40, 80]);

  // 2. #1117542: Body "+400收..." when title has no price
  const [hd400] = evaluatePost('参考下上一个成交记录收48刀的hostdzire印度咖喱机\n+400收48刀的印度咖喱机 带原油', [{
    trade_type: 'buy',
    pricing: { price_mode: 'total', amount: 400, currency: 'CNY' },
    servers: [{ label: 'HostDzire 48刀' }],
  }], 'buy');
  assert.equal(hd400.computed.priceMode, 'residual_plus_premium');
  assert.equal(hd400.computed.premiumCny, 400);

  // 3. #1129484: Shared "+200 收 A 或者 B" across split deals
  const jcloudShared = evaluatePost('【收】+200 收JCloud ECO 01或者HIGH 01', [
    { trade_type: 'buy', pricing: { price_mode: 'residual_plus_premium', amount: 200, currency: 'CNY' }, servers: [{ label: 'JCloud ECO 01' }] },
    { trade_type: 'buy', pricing: { price_mode: 'total', amount: 200, currency: 'CNY' }, servers: [{ label: 'JCloud HIGH 01' }] },
  ], 'buy');
  assert.deepEqual(jcloudShared.map(d => d.computed.priceMode), ['residual_plus_premium', 'residual_plus_premium']);

  // 4. #1119859: Mixed flat totals + "+1500出" in multi-sell (and mixed sell+buy) post
  const dmit4 = evaluatePost('预出一号双机 megabox pro + the dc9 plan, 2200+950\n另外 +1500出 corona\n顺便收一个 dc9 plan 自己用', [
    { trade_type: 'sell', pricing: { price_mode: 'total', amount: 2200, currency: 'CNY' }, servers: [{ label: 'megabox pro' }] },
    { trade_type: 'sell', pricing: { price_mode: 'total', amount: 950, currency: 'CNY' }, servers: [{ label: 'the dc9 plan' }] },
    { trade_type: 'sell', pricing: { price_mode: 'total', amount: 1500, currency: 'CNY' }, servers: [{ label: 'corona' }] },
    { trade_type: 'buy', pricing: { price_mode: 'negotiable', raw_price_text: '收一个 dc9 plan 自己用' }, servers: [{ label: 'dc9 plan' }] },
  ]);
  assert.deepEqual(dmit4.map(d => d.computed.priceMode), ['total', 'total', 'residual_plus_premium', 'negotiable']);

  // 5. #1129584: Reverse "40+剩余出"
  const [zouter40] = evaluatePost('「出🐔」 40+剩余出 zouter JP BGP Global Plus', [{
    pricing: { price_mode: 'unknown' },
    servers: [{ label: 'zouter JP' }],
  }]);
  assert.equal(zouter40.computed.priceMode, 'residual_plus_premium');
  assert.equal(zouter40.computed.premiumCny, 40);

  // 6. #1119293: "280HKD/年" without bid is suppressed by isRenewalOnly
  const [poyun] = evaluatePost('[已收]破云/艾云 洛杉矶 CN2GIA 800G 280HKD/年\n现在重新收个280HK年付的', [{
    trade_type: 'buy',
    pricing: { price_mode: 'total', amount: 280, currency: 'HKD' },
    servers: [{ label: '破云', billing: { cycle: 'annual', renew_price: 280, currency: 'HKD', price_source: 'post' } }],
  }], 'buy');
  assert.equal(poyun.computed.askingTotalCny, null);
});

test('Step1 Pillar 4: vendor anti-pollution (RakSmart vs RackNerd), leading closed titles ("不收了/不出/暂停出"), and "push和中介我出"', () => {
  // 1. #1117330 & #1114504: RakSmart in post is never replaced by hallucinated RackNerd
  const [rak] = evaluatePost('【已出】总价30出 raksmart isp 2.07', [{
    pricing: { price_mode: 'total', amount: 30, currency: 'CNY' },
    servers: [{ label: 'RackNerd ISP 2.07', provider: 'RackNerd' }],
  }]);
  assert.equal(rak.servers[0].provider, 'RakSmart');
  assert.equal(rak.servers[0].label, 'RakSmart ISP 2.07');

  // Alias BWH <-> 搬瓦工 is preserved without clobbering
  const [bwh] = evaluatePost('出 BWH DC6 一台，总价500', [{
    pricing: { price_mode: 'total', amount: 500, currency: 'CNY' },
    servers: [{ label: '搬瓦工 DC6', provider: '搬瓦工' }],
  }]);
  assert.equal(bwh.servers[0].label, '搬瓦工 DC6');

  // 2. #1113677 / #1098671 / #1116054: Leading closed/paused title markers
  for (const title of ['不收了wawo年付17.5 onlyv6机 带价来', '不出 MK 沪港 IXP', '暂停出 Dartnode 休斯敦']) {
    const r = api.evaluateTradeAnalysis(
      { trade_type: 'sell', trade_status: 'active', deals: [{ pricing: { price_mode: 'unknown' }, servers: [{}] }] },
      '2026-12-14',
      FX,
      '',
      { postText: title }
    );
    assert.equal(r.tradeStatus, 'closed', title);
  }
  // Must NOT close "不出邮箱，走Push"
  const rNotEmail = api.evaluateTradeAnalysis(
    { trade_type: 'sell', trade_status: 'active', deals: [{ pricing: { price_mode: 'total', amount: 50 }, servers: [{}] }] },
    '2026-12-14',
    FX,
    '',
    { postText: '不出邮箱 50出小鸡' }
  );
  assert.equal(rNotEmail.tradeStatus, 'active');

  // 3. #1119759: "带价来，push和中介我出" on a buy post assigns buyer as escrow payer (never "卖家包中介")
  const [akileBuy] = evaluatePost('【已收】Akile 台湾HINET\n带价来，push和中介我出。', [{
    trade_type: 'buy',
    escrow: { mentioned: true, fee_payer: 'seller' },
    pricing: { price_mode: 'residual_plus_premium', amount: 15, currency: 'CNY' },
    servers: [{ label: 'Akile' }],
  }], 'buy');
  assert.equal(akileBuy.computed.escrow.payer, 'buyer');
});

test('a calendar year before Push is not a competing quote', () => {
  const item = amount => ({ pricing: { price_mode: 'total', amount }, servers: [{label:'VPS'}] });
  assert.equal(evaluatePost('【已出】185出 VPS\n到期时间 Oct 29, 2027 PUSH出', [item(185)])[0].computed.askingTotalCny, 185);
  assert.equal(evaluatePost('2027元 Push出 VPS', [item(2027)])[0].computed.askingTotalCny, 2027);
  assert.equal(evaluatePost('2028 Push出 VPS', [{pricing:{price_mode:'unknown'}}])[0].computed.askingTotalCny, 2028);
});

test('day numbers and account identifiers are not stock counts', () => {
  const unit = {pricing:{price_mode:'total',amount:400}, is_unit_price:true, quantity:14, escrow:{mentioned:true}};
  for (const quantity of [14, null]) {
    const [d] = evaluatePost('收14号晚或者15号早上到期的账号，400/个', [{...unit, quantity}], 'buy');
    assert.equal(d.computed.quantity, null);
    assert.equal(d.computed.isUnitPrice, true);
    assert.notEqual(d.computed.escrow?.feeCny, 280);
  }
  const [real] = evaluatePost('14号收3个，400/号', [{...unit, quantity:3}], 'buy');
  assert.equal(real.computed.quantity, 3);
  assert.equal(real.computed.isUnitPrice, true);
});

test('ordinal groups keep real per-item quotes without multiplying day numbers', () => {
  const ds = [2,4,5].map(n=>({title:n+'号',pricing:{price_mode:'total',amount:700},quantity:n}));
  const cards=evaluatePost('700一个，2号1个 4号2个 5号4个',ds);
  assert.deepEqual(cards.map(d => d.computed.quantity), [null, 2, 4]);
  assert.ok(cards.every(d=>d.computed.isUnitPrice));
});

test('per-currency rates cannot produce balance discounts or escrow totals', () => {
  const items = [0.07,0.05].map((amount,i)=>({title:'额度'+i, account_balance:2300, account_balance_currency:'USD',
    pricing:{price_mode:'total',amount}, escrow:{mentioned:true}}));
  const ds = evaluatePost('额度0：0.07R/刀，有2300刀\n额度1：0.05元/U，有2300U',items);
  for (const [i,d] of ds.entries()) {
    assert.equal(d.computed.askingTotalCny,null);
    assert.equal(d.computed.premiumCny,null);
    assert.match(d.computed.rawPriceText, i ? /0\.05元\/U/ : /0\.07R\/刀/);
    assert.ok(!d.computed.escrow?.feeCny);
  }
});

test('exchange terms preserve original units and leave explicit fixed totals alone', () => {
  const item = amount => ({pricing:{price_mode:'total',amount}});
  for (const [text,amount,term] of [['6.7收22u',6.7,'6.7收22u'],['1:7出礼品卡，各种额度都有，20刀卖140',140,'1:7']]) {
    const [d]=evaluatePost(text,[item(amount)],text.includes('收')?'buy':'sell');
    assert.equal(d.computed.askingTotalCny,null);
    assert.ok(d.computed.rawPriceText.includes(term));
  }
  for (const text of ['出20刀礼品卡，汇率1:7，总价140元','14:30交付，140出','6.7收一台VPS','6.7收22U年付的主机']) {
    const n=text.startsWith('6.7')?6.7:140;
    assert.equal(evaluatePost(text,[item(n)])[0].computed.askingTotalCny,n);
  }
});

test('group subscriptions use the seat price without machine residual calculations', () => {
  const [d]=evaluatePost('拼车25元/月，下月7日到期',[{pricing:{price_mode:'total',amount:25},
    servers:[{billing:{cycle:'monthly',renew_price:25,remaining_days:23,price_source:'post'}}]}],'group_buy');
  assert.equal(d.computed.askingTotalCny,25);
  assert.equal(d.computed.residualCny,null);
  assert.equal(d.computed.premiumCny,null);
});

test('closed tags must be complete and bracketed', () => {
  for (const [title,expected] of [['（无了）出售','closed'],['【无】出售','closed'],['【无手续费】出售','active'],['无门槛出售','active']]) {
    assert.equal(api.evaluateTradeAnalysis({trade_type:'sell',trade_status:'active',deals:[{pricing:{price_mode:'unknown'}}]},
      '2026-12-13',FX,'',{postText:title}).tradeStatus,expected);
  }
});

test('a standalone euro tier in the title can invalidate conflicting catalog data', () => {
  const catalog = () => ({servers:[{label:'Cloud 9.90o',plan_name:'9.9 EUR',spec_source:'catalog',specs:{cpu:'6C'},
    billing:{price_source:'catalog',currency:'EUR',cycle:'monthly',renew_price:9.9}}]});
  const [d]=evaluatePost('630出 Cloud 69o\n官方Push',[catalog()]);
  assert.equal(d.computed.renewDisplay,null);
  assert.ok(!d.servers[0].specs.cpu);
  assert.equal(d.servers[0].label, 'Cloud 69o');
  assert.equal(d.servers[0].planName, '69o');
  assert.ok(evaluatePost('69元出 Cloud 9.9o',[catalog()])[0].computed.renewDisplay);
});

test('matching amounts in different deals do not broadcast a currency rate', () => {
  const [rate, fixed] = evaluatePost('A 5元/刀，B 5元出', ['A 5元/刀', 'B 5元出'].map(price_evidence => ({
    pricing: { price_mode: 'total', amount: 5, price_evidence },
  })));
  assert.equal(rate.computed.askingTotalCny, null);
  assert.equal(fixed.computed.askingTotalCny, 5);
});

test('noncash points never turn into cash discounts, even if the screenshot has more precision', () => {
  const item = { account_balance: 2755.47, account_balance_currency: 'USD', pricing: { price_mode: 'total', amount: 150 } };
  for (const unit of ['点数', '积分', 'CU', 'credits', 'tokens']) {
    const [d] = evaluatePost('150出订阅，2755' + unit, [item]);
    assert.equal(d.computed.accountBalanceCny, null, unit);
    assert.equal(d.computed.premiumCny, null);
    assert.equal(d.computed.askingTotalCny, 150);
  }
  const [cash] = evaluatePost('150出，剩余80积分，另有账户余额$20', [{ ...item, account_balance: 20 }]);
  assert.equal(cash.computed.accountBalanceCny, 133.84);
});

test('selling currency at a quoted rate does not price the entire balance as a single unit', () => {
  for (const [text, balance, amount] of [['出U 200U 6.66', 200, 6.66], ['6.7出账户余额还剩70u多点，打包6.6', 70, 6.6]]) {
    const item = { account_balance: balance, account_balance_currency: 'USDT', pricing: { price_mode: 'total', amount } };
    const [d] = evaluatePost(text, [item]);
    assert.equal(d.computed.askingTotalCny, null);
    assert.equal(d.computed.premiumCny, null);
    assert.ok(d.computed.rawPriceText.includes(String(amount)));
    const [fixed] = evaluatePost(text + '，总价450元', [{ ...item, pricing: { price_mode: 'total', amount: 450 } }]);
    assert.equal(fixed.computed.askingTotalCny, 450);
  }
});

test('service capacity and approximate stock do not multiply quotes or escrow', () => {
  for (const [text, quantity] of [['100接5单', 5], ['100元，限两人', 2], ['100一个，就两三个', 3], ['找渠道需要几十个', 30]]) {
    const [d] = evaluatePost(text, [{ quantity, is_unit_price: true, escrow: { mentioned: true }, pricing: { price_mode: 'total', amount: 100 } }]);
    assert.equal(d.computed.quantity, null, text);
    assert.equal(d.computed.escrow.feeCny, 5);
  }
  const [real] = evaluatePost('100元/台，收3台', [{quantity: 3, pricing: {price_mode: 'total', amount: 100}, escrow: {mentioned: true}}], 'buy');
  assert.equal(real.computed.escrow.feeCny, 15);
});

test('explicit completion in a title supersedes stale trading states without closing partial sales', () => {
  for (const [title, expected] of [['【已出】25出主机','sold'], ['[有了]收邀请码','sold'], ['已找到 求服务','sold'],
    ['[出完了] 余额','sold'], ['(没了)6.7出余额','closed'], ['有了预算收机','trading'], ['已出一台还剩两台','trading']]) {
    const ev = api.evaluateTradeAnalysis({trade_type: 'sell', trade_status: 'trading', deals: [{status: 'trading', pricing: {price_mode: 'unknown'}}]},
      '2026-12-15', FX, '', {postText: title + '\n交易中'});
    assert.equal(ev.tradeStatus, expected, title);
    assert.equal(ev.deals[0].status, expected, title);
  }
});

test('a quoted U amount overrides a wrong model currency and is never stock', () => {
  const [d] = evaluatePost('6.7出余额还剩70u多点，打包6.6', [{
    quantity: 70, account_balance: 70, account_balance_currency: 'USD',
    pricing: { price_mode: 'total', amount: 6.6 },
  }]);
  assert.equal(d.computed.premiumCny, null);
  assert.equal(d.computed.accountBalanceCurrency, 'USDT');
  assert.equal(d.computed.quantity, null);
});

test('reply truncation and both chat formats preserve valid surrogate pairs', () => {
  const prefix = '字'.repeat(499);
  assert.equal(api.truncateText(prefix + '👉x', 500), prefix);
  assert.equal(api.truncateText(prefix + '👉x', 501), prefix + '👉');
  for (const images of [[], [{url: 'data:image/png;base64,AAAA'}]]) {
    const {messages} = api.buildChatPayload({config: {}, userText: '👉\ud800', systemPrompt: '\udc00🙂', images});
    assert.equal(messages[0].content, '�🙂');
    assert.equal(images.length ? messages[1].content[0].text : messages[1].content, '👉�');
  }
});

test('cash balance must have support in the post, separate from noncash allowances', () => {
  const deal = {account_balance: 100, account_balance_currency: 'USD', pricing: {price_mode: 'total', amount: 30}};
  for (const text of ['出100亿账号', '100刀 API Key 额度', '流量额度余额100', '余额100万 tokens', '无余额，100刀调用额度']) {
    const [d] = evaluatePost(text, [deal]);
    assert.equal(d.computed.accountBalanceCny, null, text);
    assert.equal(d.computed.premiumCny, null);
  }
  for (const text of ['账上100刀','账户有$100','balance $100','另有5万积分，账户余额100刀']) {
    assert.equal(evaluatePost(text, [deal])[0].computed.accountBalanceCny, 669.2, text);
  }
});

test('recruitment and available stock never inflate unit price or escrow', () => {
  const item = {quantity: 3, is_unit_price: true, escrow:{mentioned:true}, pricing:{price_mode:'total', amount:80}};
  for (const [text,type] of [['招3人，80/人','group_buy'], ['80元/个，剩3个','sell'], ['库存3个 80元/个','sell'], ['今日出3个特价号，80一个','sell']]) {
    const [d] = evaluatePost(text, [item], type);
    assert.equal(d.computed.quantity, null, text);
    assert.equal(d.computed.escrow.feeCny, 4);
  }
  assert.equal(evaluatePost('库存3个，3个起售，80元/个', [item])[0].computed.escrow.feeCny, 12);
});

test('token exchange quotes survive missing amounts without swallowing server or fixed prices', () => {
  for (const [text,amount] of [['bybit 6.7收20',6.7],['6.6出小红卡12.88u',6.6],['6.8收USDT 10-100',6.8],['6.7出点u',null]]) {
    const [d] = evaluatePost(text, [{pricing:{price_mode:amount ? 'total':'unknown', amount}}], text.includes('收')?'buy':'sell');
    assert.equal(d.computed.askingTotalCny, null, text);
    assert.ok(d.computed.rateQuote?.includes(String(amount || 6.7)), text);
  }
  for (const text of ['6.7出机器，支持USDT','6.7出1U服务器','总价6.7出小红卡']) {
    assert.equal(evaluatePost(text,[{pricing:{price_mode:'total',amount:6.7}}])[0].computed.askingTotalCny, 6.7, text);
  }
});

test('clear at-cost sales and signed bids are symmetric without overriding explicit asking prices', () => {
  for (const text of ['原价买的原价出','平价出 VPS','零溢价出']) {
    assert.equal(evaluatePost(text,[{pricing:{price_mode:'unknown'}}])[0].computed.priceMode,'residual_only',text);
  }
  for (const text of ['原价代买','不原价出','原价代充']) {
    assert.equal(evaluatePost(text,[{pricing:{price_mode:'unknown'}}])[0].computed.priceMode,'unknown',text);
  }
  assert.equal(evaluatePost('原价出，明盘250元',[{pricing:{price_mode:'total',amount:250}}])[0].computed.askingTotalCny,250);
  for (const text of ['［收］＋＋加356收主机','加356收主机']) {
    const [d] = evaluatePost(text,[{pricing:{price_mode:'total',amount:356}}],'buy');
    assert.equal(d.computed.premiumCny,356,text);
  }
});

test('other balances or model-generated titles cannot turn API allowances into cash', () => {
  const item = {title:'账户余额100刀', account_balance:100, pricing:{price_mode:'total',amount:50}};
  for (const text of ['余额5刀，100刀API额度', '100刀 API 额度，余额看截图', '余额100刀调用额度']) {
    assert.equal(evaluatePost(text,[item])[0].computed.accountBalanceCny,null,text);
  }
  const [quota,real] = evaluatePost('A 接口额度100刀；B 余额5刀', [item,{...item,title:'B 余额', account_balance:5}]);
  assert.equal(quota.computed.accountBalanceCny,null);
  assert.equal(real.computed.accountBalanceCny,33.46);
});

test('a later historical aside does not erase an at-cost sale, and at-cost history is ignored', () => {
  const item = {pricing:{price_mode:'negotiable',raw_price_text:'原价买的原价出'}};
  assert.equal(evaluatePost('原价买的原价出 之前用过几天',[item])[0].computed.priceMode,'residual_only');
  assert.equal(evaluatePost('之前原价出，现在再议',[item])[0].computed.priceMode,'negotiable');
});

test('renewal-only checks separate handling fees, line breaks and independent prices', () => {
  const run = (text, amount) => evaluatePost(text, [{pricing:{price_mode:'total',amount}}], 'buy')[0].computed;
  assert.equal(run('一年285 + 150的手续费435元',435).askingTotalCny,435);
  for (const text of ['收主机 年付10刀\n收主机 年付10刀','月付10元 收一台','续费 10 收机器','年付10\n总价\n10']) {
    assert.equal(run(text,10).askingTotalCny,null,text);
  }
  for (const text of ['年付10刀\n10 元 收一台','月付10元，预算10元','年付10刀\n110收，10收另一台']) {
    assert.equal(run(text,10).askingTotalCny,10,text);
  }
});

test('per-year bids retain the unit on their own tier without a lump sum', () => {
  const text = '收云账号\n不足一年300收，二至三年按200/年收，三年以上按180元/年收';
  const bids = [300,200,180].map((amount,i) => ({pricing:{price_mode:'total',amount,price_evidence:text.split('，')[i]}}));
  const [flat,...annual] = evaluatePost(text,bids,'buy');
  assert.equal(flat.computed.askingTotalCny,300);
  annual.forEach(({computed:c},i)=>{
    assert.equal(c.askingTotalCny,null);
    assert.equal(c.priceMode,'negotiable');
    assert.match(c.rawPriceText,new RegExp([200,180][i]+'元?/年收'));
  });
  const [a,b] = evaluatePost('A预算200，B按200/年收',['A预算200','B按200/年收'].map(price_evidence =>
    ({pricing:{price_mode:'total',amount:200,price_evidence}})),'buy');
  assert.equal(a.computed.askingTotalCny,200);
  assert.equal(b.computed.rawPriceText,'按200/年收');
});

test('positive cash evidence includes a currency or a balance label on the preceding line', () => {
  const run=(text,currency='CNY')=>evaluatePost(text,[{account_balance:125,account_balance_currency:currency,pricing:{price_mode:'total',amount:80}}])[0].computed.accountBalance;
  for (const line of ['含125元','内含125元','附带125元','余额：\n125','余额\n125元','卡内125元']) assert.equal(run(line),125,line);
  assert.equal(run('含125里拉','TRY'),125);
  for(const line of ['含125元剩余价值','含125元额度','含125元买流量','含125元充值','含125元续费','含125元月租','含125元保号','不含125元','余额\n\n125','含125','含125港币']) {
    assert.equal(run(line),null,line);
  }
});

test('item descriptions authorize matching cash only within the correct product', () => {
  const make=(title,amount,account_balance)=>({title, account_balance,account_balance_currency:'HKD',pricing:{price_mode:'total',amount,price_evidence:title+'（'+amount+'元）'}});
  const text='蓝卡（140元）内含100港币余额，充值50港币延长半年。白卡（60元）自带50港币余额';
  const accounts=(x,y)=>evaluatePost(text,[make('蓝卡',140,x),make('白卡',60,y)]).map(d=>d.computed.accountBalance);
  assert.deepEqual(accounts(100,50),[100,50]);
  assert.deepEqual(accounts(50,50),[null,50]);
  assert.deepEqual(accounts(100,100),[100,null]);
});

test('a rejected renewal-only budget cannot survive as a misleading requirement', () => {
  const d = {requirements:['年付','预算 10 刀','预算可谈'],pricing:{price_mode:'total',amount:10,currency:'USD'}};
  const [r] = evaluatePost('收主机 年付10刀\n收主机 年付10刀',[d],'buy');
  assert.equal(r.computed.askingTotalCny,null);
  assert.deepEqual(r.requirements,['年付','续费 10 刀','预算可谈']);
  const [approx] = evaluatePost('年付10刀', [{...d,requirements:['预算约10刀/年']}], 'buy');
  assert.deepEqual(approx.requirements, ['续费约10刀/年']);
  const [real] = evaluatePost('收主机 年付10刀\n预算10刀',[d],'buy');
  assert.ok(real.requirements.includes('预算 10 刀'));
});

test('bare sold prefixes do not reprice routes, specs or independent body prices', () => {
  const price = (title, body, amount=23) => evaluatePost(title+'\n'+body, [
    {pricing:amount ? {price_mode:'total',amount} : {price_mode:'unknown'}}
  ])[0].computed.askingTotalCny;
  for (const id of [9929,4837,10099,163]) {
    assert.equal(price('已出'+id, '23 出美国回程 '+id),23);
    assert.equal(price('成交'+id, '线路资料',null),null);
  }
  assert.equal(price('已出512','内存512MB',null),null);
  assert.equal(price('已出680','23元出主机'),23);
  for (const title of ['已出：163','成交¥163','已出163块','163已出']) assert.equal(price(title,'23元出主机'),163,title);
});

test('approximate inventory never multiplies a price even in bundled listings', () => {
  const item = {title:'标准版',quantity:30,is_unit_price:true,escrow:{mentioned:true},pricing:{price_mode:'total',amount:100}};
  for (const qty of ['30多个','约30个','大概有30台','大约 30 套']) {
    const [d,other] = evaluatePost('打包出\n标准版'+qty+'，每个100元\n新版3台，每台120元',
      [item,{...item,title:'新版',quantity:3,pricing:{price_mode:'total',amount:120}}]);
    assert.equal(d.computed.quantity,null,qty);
    assert.equal(d.computed.priceLabel,'单价');
    assert.equal(d.computed.escrow.feeCny,5);
    assert.equal(other.computed.quantity,3);
  }
  assert.equal(evaluatePost('30台打包，每台100元，约30元运费',[item])[0].computed.quantity,30);
});

test('exchange unit prices survive a missing token balance and Chinese unit labels', () => {
  const get=(text,amount)=>evaluatePost(text,[{pricing:{price_mode:'total',amount}}],'buy')[0].computed;
  for (const text of ['收30U 6.9','收12USDT 6.9','6.9rmb一刀收','6.9元每美元','6.9元1刀收']) {
    assert.equal(get(text,6.9).askingTotalCny,null,text);
    assert.match(get(text,6.9).rateQuote,/6\.9/);
  }
  assert.equal(get('收1U 6.9/月',6.9).rateQuote,null);
  for (const text of ['收30U 总价201元','收1U 6.9元服务器','收20U 6.9折','收20U 6.9，预算总价138元']) {
    const amount = text.includes('201') ? 201 : text.includes('138') ? 138 : 6.9;
    assert.equal(get(text,amount).askingTotalCny,amount,text);
  }
});

test('only unambiguous shared transfer terms apply to same-direction offers', () => {
  const a={title:'甲',push_fee_status:'buyer_pays',transfer_method:'改邮'};
  const get=(text,type='buy')=>evaluatePost(text,[a,{...a,title:'乙',trade_type:type}],'buy').map(d=>d.computed.transferDisplay);
  for (const x of get('收甲或乙\n过户费：卖家出')) assert.match(x,/卖家付过户费/);
  for (const x of get('甲过户费卖家出，乙过户费买家出')) assert.doesNotMatch(x,/卖家付过户费/);
  for (const x of get('收甲出乙\n过户费卖家出','sell')) assert.doesNotMatch(x,/卖家付过户费/);
});

test('carried cash requires matching units and positive evidence', () => {
  const get=(text,currency)=>evaluatePost(text,[{account_balance:135,account_balance_currency:currency,pricing:{price_mode:'total',amount:75}}])[0].computed;
  assert.equal(get('账号带135里拉').accountBalanceCurrency,'TRY');
  assert.equal(get('账号带135里拉','TRY').accountBalance,135);
  for (const text of ['不带135里拉','不自带135里拉','带135里拉额度','带135里拉续费','带135元']) {
    assert.equal(get(text,'TRY').accountBalance,null,text);
  }
});

test('explicit two-part title totals respect currency, later repricing and confirmed sales', () => {
  const price=text=>evaluatePost(text,[{pricing:{price_mode:'total',amount:65}}])[0].computed.askingTotalCny;
  assert.equal(price('总价65+32出主机'),97);
  assert.equal(price('总价 65元＋2.5元 出'),67.5);
  assert.equal(price('总价65+32出\n改价80出'),80);
  assert.equal(price('总价65+32出\n成交价：90元'),90);
  assert.equal(price('总价65+32刀出'),65);
});

test('whole-title sale and pause markers override stale trading states only', () => {
  for (const [postText,want] of [['账号（已售）','sold'],['账号(已出)','sold'],['【+90先不出等赔偿】卖主机','closed'],
    ['【不收咯】收主机','closed'],['甲（已出）乙仍在','trading'],['先不出租','trading'],['先不出吗','trading']]) {
    const ev=api.evaluateTradeAnalysis({trade_type:'sell',trade_status:'trading',deals:[{status:'trading'}]},'2026-12-15',FX,'',{postText});
    assert.equal(ev.tradeStatus,want,postText);
    assert.equal(ev.deals[0].status,want,postText);
  }
});

test('catalog ranks specific plans and rejects wrong family, location, currency, cycle and price', () => {
  const target = {vendor:'DMIT',model:'LAX.AN4.EB.CORONA',renewalCycle:'年付',renewalAmount:'49.90',currency:'USD 美元'};
  const bad = [
    {model:'LAX.AN4.Pro.MALIBU'}, {model:'HKG.AS3.EB.CORONA'}, {vendor:'VMISS'},
    {renewalCycle:'月付'}, {renewalAmount:9.9}, {currency:'CAD'},
  ].map(x => ({...target,...x}));
  const title = '出 DMIT 洛杉矶 LAX.AN4.EB.CORONA 49.9刀/年';
  assert.deepEqual(api.rankCatalogRecords(title,'',bad),[]);
  assert.deepEqual(api.rankCatalogRecords(title,'',[...bad,target,{...target,id:2}]),[target]);
  assert.deepEqual(api.rankCatalogRecords('出 DMIT','',[target]),[]);
  assert.deepEqual(api.rankCatalogRecords('收 DMIT CORONA 69o','',[{...target, currency:'EUR 欧元',renewalAmount:9.9}]),[]);
  assert.deepEqual(api.rankCatalogRecords('出 DMIT LA CORONA','手续费 10美元，售价200元',[target]),[target]);
});

test('catalog aliases and Top 4 retain the strongest matches even at the end', () => {
  const records = ['OSA','TKY','TYO','HK','SG','SGP','LAX'].map(region=>({vendor:'VMISS', model:region+'.TRI.Basic'}));
  assert.deepEqual(api.rankCatalogRecords('VMISS 东京 TRI','',records),records.slice(1,3));
  assert.deepEqual(api.rankCatalogRecords('VMISS JP TRI','',records),records.slice(0,3));
  assert.deepEqual(api.rankCatalogRecords('VMISS 新加坡 TRI','',records),records.slice(4,6));
  assert.deepEqual(api.rankCatalogRecords('VMISS HKG TRI','',records),[records[3]]);
  const ranked = api.rankCatalogRecords('VMISS TRI','',records);
  assert.equal(ranked.length,4);
  const named = {vendor:'VMISS',model:'TRI'};
  assert.equal(api.rankCatalogRecords('VMISS TRI','',[...records,named])[0],named);
  assert.deepEqual(api.rankCatalogRecords('DMIT 香港','VMISS 洛杉矶 TRI',records),[records.at(-1)]);
});

test('advertised routing is scoped by vendor and family without assuming individual carrier paths', () => {
  for (const [text, label] of [
    ['DMIT LAX.AN4.EB.CORONA','Eyeball 对华优化'], ['DMIT HKG.AS3.Pro.MINI','含 CN2 GIA'],
    ['DMIT TYO.AS3.T1','Tier 1 国际线路'], ['vmiss US.LA.TRI.Basic','三网优化'],
    ['VMISS JP.TKY.IIJ','IIJ'], ['HostDare JSSD2','软银'], ['搬瓦工 CN2 GIA-E','CN2 GIA'],
    ['其他商家 LAX.AN5.Pro',null], ['DMIT Pro',null], ['搬瓦工 DC9',null],
    ['DMIT LA Pro + VMISS TRI',null], ['VMISS TRIAGE',null],
  ]) assert.equal(api.advertisedRoute(text),label,text);
});

function routeTestCard(text, specs, reports=[], extra={}, trade_type='sell') {
  const ctx = {postText:text, reportTypes:reports.map(r=>r.type), routeEvidence:api.reportRouteEvidence(reports),imageCount:0,...extra};
  return api.evaluateTradeAnalysis({trade_type,deals:[{servers:[{specs}]}]},'2026-12-15',FX,'',JSON.parse(JSON.stringify(ctx))).deals[0].servers[0].specs;
}

test('route provenance requires matching route evidence, including after a cache round trip', () => {
  const claim = {route_tags:['CN2 GIA'],route_source:'report'};
  const genuine = [{type:'TQ',text:'回程线路：电信 CN2 GIA，联通 AS9929'}];
  const measured = routeTestCard('出美国服务器',claim,genuine);
  assert.equal(api.routeDisplay(measured),'CN2 GIA · 实测');
  assert.equal(measured.routeKind,'route');
  for(const fake of [
    {type:'Check.Place',text:'回程线路 CN2 GIA'}, {type:'NQ',text:'IP质量 NF 美国解锁'},
    {type:'TQ',text:'回程测试失败，卖家称 CN2 GIA'}, {type:'NQ',text:'联通回程 AS9929'}
  ]) {
    const sp = routeTestCard('卖家称 CN2 GIA',claim,[fake]);
    assert.equal(api.routeDisplay(sp),'CN2 GIA · 卖家称');
    assert.equal(sp.routeKind,null);
  }
  assert.equal(api.routeDisplay(routeTestCard('收 CN2 GIA',claim,genuine,{},'buy')),'CN2 GIA');
  assert.equal(api.routeDisplay(routeTestCard('出机器',claim)),null);
  assert.equal(api.routeDisplay(routeTestCard('出机器',{route:'实测：CN2 GIA'},[],{imageCount:1})),'CN2 GIA · 参考');
});

test('local family fallback never supplies IP or unlock flags and never overwrites a real route', () => {
  const sp = routeTestCard('DMIT LAX.AN5.Pro.MINI',{});
  assert.equal(api.routeDisplay(sp),'含 CN2 GIA · 官方');
  assert.deepEqual(sp.ipFlags,[]);
  assert.equal(sp.unlock,null);
  assert.equal(api.routeDisplay(routeTestCard('DMIT LAX.AN5.Pro.MINI',{route_source:'report',route_tier:'direct',route_tags:['4837']},
    [{type:'NQ',text:'三网回程 联通 AS4837'}])), '普通直连(4837) · 实测');
});

test('missing dimensions drive search hints even for long posts with IP-only reports', () => {
  const post = {title:'VPS 2C4G 50G SSD 100Mbps',bodyText:'详细说明'.repeat(120)};
  const ip = [{type:'Check.Place',text:'IP质量 低风险'}];
  const route = [{type:'TQ',text:'回程 联通 AS9929'}];
  const gap = api.missingDimensions(post,[],ip);
  assert.deepEqual(gap,['线路']);
  assert.match(api.buildUserPrompt(post,'2026-12-15',[],ip,gap),/仍缺线路.*web_search/);
  assert.deepEqual(api.missingDimensions(post,[],route),[]);
  assert.deepEqual(api.missingDimensions({title:'VPS'},[],route),['硬件配置']);
  assert.deepEqual(api.missingDimensions({title:'VPS'},[{model:'US.LA.9929',cpu:'1C',memory:'2G',disk:'10G'}],ip),[]);
  assert.doesNotMatch(api.buildUserPrompt(post,'2026-12-15',[],ip,[]),/web_search/);
});

test('TQ summarizes full carrier tables, preserves loss and retransmission, and splits dual-stack UDP', () => {
  const table = '三网概览 电信 / 联通 / 移动 ';
  const text = api.compactTqHtmlReport([
    '<nav>IPv4回程 IPv4大包回程 IPv6回程 UDP回程</nav>',
    '<section>IPv4回程 统计摘要：零丢包 90 ' + table + '甲 CN2GIA 30ms 0% / CN2GIA 40ms 0% / CN2GIA 56ms 0% '.repeat(100),
    '乙 CN2GIA 45ms 0% / CN2GIA -1ms 100% / CMI 67ms 2% ● 图例：失败</section>',
    '<section>IPv4大包回程 统计摘要：零重传 3 ' + table + '甲 9929 51ms 0% / 9929 41ms 0% / 9929 60ms 0%</section>',
    '<section>IPv6回程 统计摘要：零丢包 3 ' + table + '甲 163 51ms 0% / 4837 41ms 0% / CMI 60ms 0%</section>',
    '<section>UDP回程 三网概览 IPv4 IPv6 / 电信 联通 移动 电信 联通 移动 甲 CMIN2 CMIN2 CMIN2 IIJ IIJ IIJ / 报告时间：今天</section>',
  ].join(''));
  assert.ok(text.length <= 4500);
  assert.match(text, /IPv4回程 .*电信：CN2GIA×101 30–45ms .*移动：CN2GIA×100\/CMI×1/);
  assert.match(text, /IPv4大包回程 .*零重传/);
  assert.doesNotMatch(text, /-1ms|图例/);
  assert.match(text, /UDP回程 IPv4 .*CMIN2.*\nUDP回程 IPv6 .*IIJ/);
  const reports = [{type:'TQ',text}];
  assert.deepEqual(api.reportRouteEvidence(reports), [['CN2 GIA','CMI'],['9929'],['4837','CMI','163'],['CMIN2'],['IIJ']]);
  const mixed = routeTestCard('VPS',{route_tags:['CN2 GIA','9929','CMIN2'],route_source:'report'},reports);
  assert.notEqual(mixed.routeSource,'report');
  assert.ok(api.buildUserPrompt({title:'VPS'},'2026-12-16',[],reports).includes(text));
});

test('TQ preserves unfamiliar tables without certifying mixed UDP columns', () => {
  const text = api.compactTqHtmlReport('IPv4回程 三网概览 ' + '延迟 '.repeat(2000) +
    'UDP回程 三网概览 IPv4 IPv6 / 电信 联通 移动 电信 联通 移动 新格式 9929 CMIN2');
  assert.ok(text.length <= 4500);
  assert.match(text,/UDP回程.*新格式/);
  assert.deepEqual(api.reportRouteEvidence([{type:'TQ',text}]),[]);
});

test('NQ budgets late hardware, unlock and return sections independently by family and protocol', () => {
  const text = api.compactNqReportText([
    '硬件质量体检报告：IPv4', '三、CPU测评', 'CPU：测试 ' + '跑分'.repeat(5000), '六、硬盘测评', '硬盘：容量 32G',
    'IP质量体检报告：IPv4', '四、风险因子', '明细'.repeat(5000), '五、流媒体解锁检测', '服务商： NF', '状态： 解锁',
    'IP质量体检报告：IPv6', '五、流媒体解锁检测', '服务商： NF', '状态： 屏蔽',
    '网络质量体检报告：IPv4', '二、本地策略', '明细'.repeat(5000), '五、三网回程路由',
    '北京TCP：电信 CN2GIA', '北京UDP：联通 9929', '上海TCP：移动 CMIN2',
    '网络质量体检报告：IPv6', '五、三网回程路由', '北京TCP：联通 AS4837', '北京UDP：移动 CMI',
  ].join('\n'));
  assert.ok(text.length <= 6500);
  assert.match(text,/CPU：测试[\s\S]+硬盘：容量 32G/);
  assert.match(text,/IPv4[\s\S]+状态： 解锁[\s\S]+IPv6[\s\S]+状态： 屏蔽/);
  assert.deepEqual(api.reportRouteEvidence([{type:'NQ',text}]),[['CN2 GIA','CMIN2'],['9929'],['4837'],['CMI']]);
});

function fioSample(read = '49.7MB/s', write = '49.7MB/s', random = '5MB/s') {
  return [
    '硬件质量体检报告：IPv4', '六、硬盘测评', '硬盘：数量 1, 总容量 200G',
    'Fio测试： RND4K/Q1 IOPS||RND4K/Q32 IOPS||SEQ1M/Q1 IOPS||SEQ1M/Q8 IOPS',
    '读取： 5.38MB/s 1.4k||4.37MB/s 1.1k||' + read + ' 49||41MB/s 41',
    '写入： ' + random + ' 1.3k||2.03MB/s 520||' + write + ' 49||41MB/s 40',
  ].join('\r\n');
}

function fioCard(raw, deal = {}, text = '出 VPS', trade = 'sell') {
  const sources = JSON.parse(JSON.stringify({reportTypes:['NQ'], nqFio:api.parseNqFio(raw)}));
  return api.evaluateTradeAnalysis({trade_type:trade, deals:[{servers:[{specs:{disk:'200GB'}}], ...deal}]},
    '2026-12-16', FX, '', {...sources, postText:text});
}

test('NQ Fio uses Q1 headers and speeds, independently of IOPS, column order and report budget', () => {
  const table = fioSample('49700KB/s', '0.0497GB/s').replace('Fio测试', '\x1b[32mFio测试\x1b[0m');
  const raw = '跑分\n'.repeat(3000) + table.replace(/(： )([^|\n]+)\|\|([^|\n]+)\|\|([^|\n]+)\|\|/g,'$1$4||$3||$2||');
  assert.deepEqual(api.parseNqFio(raw), {seqRead:49.7, seqWrite:49.7, randRead:5.38, randWrite:5});
  assert.match(fioCard(raw).pitfalls[0], /^钻石盘.*49\.7/);
});

test('NQ Fio requires both directions and separates severe and moderate slowdowns', () => {
  assert.match(fioCard(fioSample('60MB/s','60MB/s','10MB/s')).pitfalls[0], /^钻石盘/);
  assert.match(fioCard(fioSample('60MB/s','60MB/s','10.1MB/s')).pitfalls[0], /^硬盘性能偏低/);
  assert.match(fioCard(fioSample('100MB/s','91MB/s')).pitfalls[0], /^硬盘性能偏低/);
  assert.deepEqual(fioCard(fioSample('49MB/s','101MB/s')).pitfalls, []);
  for (const bad of ['0MB/s','-1MB/s','N/A','50Mbps','40 IOPS']) {
    assert.equal(api.parseNqFio(fioSample(bad)), null);
  }
  for (const raw of [fioSample().split('写入：')[0], fioSample().replace('RND4K/Q1','RND4K/Q8'),
    fioSample() + '\n' + fioSample(), fioSample().replace('数量 1','数量 2')]) {
    assert.equal(api.parseNqFio(raw), null);
  }
});

test('NQ Fio avoids HDD, buy and ambiguous machines and preserves unrelated pitfalls', () => {
  const raw = fioSample();
  for (const text of ['出 2TB HDD', '出售机械硬盘 VPS', '出大盘鸡']) assert.deepEqual(fioCard(raw,{},text).pitfalls,[]);
  assert.deepEqual(fioCard(raw,{servers:[{specs:{disk:'2TB HDD'}}]}).pitfalls,[]);
  assert.deepEqual(fioCard(raw,{},'收 VPS','buy').pitfalls,[]);
  assert.deepEqual(fioCard(raw,{servers:[{},{}]}).pitfalls,[]);
  const deals = [{servers:[{}]}, {servers:[{}]}];
  const multi = api.evaluateTradeAnalysis({trade_type:'sell',deals}, '2026-12-16', FX, '',
    {postText:'分别出两台', nqFio:api.parseNqFio(raw)});
  assert.equal(multi.fioWarning,null);
  const cached = api.evaluateTradeAnalysis({trade_type:'sell',deals:deals.slice(0,1)}, '2026-12-16', FX, '',
    {postText:'出 VPS', reportTypes:['NQ']});
  assert.equal(cached.fioWarning,null);
  const result = fioCard(raw,{pitfalls:['硬盘性能差','钻石盘','硬盘故障待处理']});
  assert.equal(result.pitfalls.length,2);
  assert.ok(result.pitfalls.includes('硬盘故障待处理'));
  assert.ok(result.pitfalls.some(p=>p.startsWith('钻石盘')));
});

test('TQ carrier table validates all plain networks and rejects unrelated hosts and partial matches', () => {
  const table = {type:'TQ',url:'https://tcpquality.org/r/sample',text:'IPv4回程 三网概览 电信 / 联通 / 移动 北京 163 250ms 0% / 4837 215ms 0% / CMI 237ms 3%'};
  const specs = {route_tags:['163','4837','CMI'],route_tier:'direct',route_source:'report'};
  const result = routeTestCard('VPS',specs,[table]);
  assert.equal(api.routeDisplay(result),'普通直连(163/4837/CMI) · 实测');
  assert.equal(result.routeKind,null);
  assert.deepEqual(api.reportRouteEvidence([{...table,url:'https://example.org/r/sample'}]),[]);
  assert.notEqual(routeTestCard('VPS',specs,[{...table,text:'回程联通 AS4837'}]).routeSource,'report');
});

test('multiple machines cannot inherit a single report and cached claims cannot self-certify', () => {
  const specs = {route_tags:['9929'],route_source:'report'};
  const servers = [{specs},{specs}];
  const ctx = {postText:'两台 VPS',reportTypes:['NQ'],routeEvidence:[['9929']]};
  const result = api.evaluateTradeAnalysis({trade_type:'sell',deals:[{servers}]},'2026-12-15',FX,'',ctx);
  for (const server of result.deals[0].servers) assert.equal(api.routeDisplay(server.specs),'9929 · 参考');
  const legacy = routeTestCard('VPS',specs,[],{routeEvidence:undefined,reportTypes:['TQ']});
  assert.equal(api.routeDisplay(legacy),'9929 · 参考');
});

test('route evidence accepts bracketed 163 and longer carrier sections without certifying bare numbers', () => {
  const paths = text => api.reportRouteEvidence([{type:'NQ',text}]).flat();
  assert.ok(paths('回程 联通 AS4837\n' + ' '.repeat(300) + '[ 163 ]').includes('163'));
  assert.ok(paths('三网回程 电信 (上海) 163 联通 AS4837').includes('163'));
  for (const text of ['回程 电信 163ms','回程 电信 163.10.0.1','回程 电信 163.com','IP风险 163']) {
    assert.ok(!paths(text).includes('163'),text);
  }
});

test('partial ordinary backbone matches preserve the route and limit the measured claim to one report', () => {
  const specs = {route_source:'report',route_tier:'detour',route_tags:['163','4837','CMI']};
  const partial = routeTestCard('服务器',specs,[{type:'NQ',text:'回程 联通 AS4837 移动 CMI'}]);
  assert.equal(partial.routeSource,'report');
  assert.match(api.routeDisplay(partial),/绕路.*实测仅 4837\/CMI$/);
  const split = routeTestCard('服务器',specs,[{type:'NQ',text:'回程 AS4837'},{type:'TQ',text:'回程 CMI'}]);
  assert.equal(split.routeSource,'reference');
  assert.ok(split.route);
  const opt = routeTestCard('服务器',{...specs,route_tags:['163','4837','CMI','CMIN2']},
    [{type:'TQ',text:'回程 电信163 联通4837 移动CMI'}]);
  assert.equal(opt.routeSource,'reference');
  assert.equal(opt.routeKind,null);
  assert.notEqual(routeTestCard('服务器',{...specs,route_tags:['绕路']},[{type:'NQ',text:'回程 CMI'}]).routeSource,'report');
});

test('bulk stock and MOQ stay independent, including Chinese and scaled counts', () => {
  const deal = {is_unit_price:true,pricing:{price_mode:'total',amount:5},escrow:{mentioned:true}};
  for (const [label,quantity] of [['一万',10000],['1w',10000],['2千',2000],['三百',300],['一千两百',1200],['几千',3000],['300',300]]) {
    const c=evaluatePost('批量出'+label+'个，5块钱一个，十个起批',[{...deal,quantity}])[0].computed;
    assert.equal(c.quantity,null,label);
    assert.equal(c.quantityUnit,'个');
    assert.equal(c.priceLabel,'单价');
    assert.equal(c.escrow.feeCny,3);
  }
  for(const [text,count] of [['库存三百个，三百个起售',300],['库存300个，10个起售',null],['库存3个，打包',3]]) {
    const c=evaluatePost(text+'，5元/个',[{...deal,quantity:count || 300}])[0].computed;
    assert.equal(c.quantity,count,text);
  }
});

test('traffic rates do not create totals, residual discounts or fees, including separate tiers', () => {
  const item = amount => ({pricing:{price_mode:'total',amount},escrow:{mentioned:true}});
  for(const [price,amount] of [['1元 / 10GB',1],['390/t',390],['0.5刀／GB',0.5]]) {
    const c=evaluatePost('流量单价 '+price,[item(amount)])[0].computed;
    assert.equal(c.askingTotalCny,null);
    assert.equal(c.priceMode,'negotiable');
    assert.equal(c.rawPriceText,price);
    assert.equal(c.premiumCny,null);
  }
  for (const text of ['100元出 2C/10GB','总价100，流量100元/T','100出，超量100元/T','总价100元/10GB','100/100Mbps','100元/台']) {
    assert.equal(evaluatePost(text,[item(100)])[0].computed.askingTotalCny,100,text);
  }
  assert.equal(evaluatePost('100元/月',[item(100)])[0].computed.rateQuote,null);
  const tiers = ['1元/10G','1元/位'].map(raw_price_text=>({pricing:{...item(1).pricing,raw_price_text}}));
  const [usage,slot]=evaluatePost('1元/10G 或 1元/位',tiers,'group_buy');
  assert.equal(usage.computed.askingTotalCny,null);
  assert.equal(slot.computed.askingTotalCny,1);
});

test('cash balance offers accept bare foreign currency on the next line without treating credit or bills as cash', () => {
  for(const [unit,currency] of [['cad','CAD'],['加元','CAD'],['加币','CAD'],['AUD','AUD'],['澳元','AUD'],['SGD','SGD'],['新币','SGD']]){
    const deal={account_balance:15.71,account_balance_currency:currency,pricing:{price_mode:'total',amount:50}};
    const c=evaluatePost('折价出售账户余额\n邮箱转移，15.71'+unit+'，50元出',[deal])[0].computed;
    assert.equal(c.accountBalance,15.71);
    assert.equal(c.accountBalanceCurrency,currency);
    assert.equal(c.askingTotalCny,50);
    for(const text of ['出售API额度余额\n15.71','出售余额\n续费15.71','出售余额\n15.71'+unit+'额度','出售账号\n15.71']){
      assert.equal(evaluatePost(text+unit,[deal])[0].computed.accountBalance,null,text);
    }
  }
});

test('catalog keeps an exact foreign plan for approximate yuan conversions only when the cycle agrees', () => {
  const model='LAX.AN4.EB.CORONA';
  const plan={vendor:'DMIT',model,renewalCycle:'年付',renewalAmount:49.9,currency:'USD'};
  assert.deepEqual(api.rankCatalogRecords('DMIT '+model,'续费约350元/年',[plan]),[plan]);
  assert.deepEqual(api.rankCatalogRecords('DMIT '+model,'续费约350元/月',[plan]),[]);
  assert.deepEqual(api.rankCatalogRecords('DMIT CORONA','续费约350元/年',[plan]),[]);
});

test('catalog stats count distinct retrieved candidates separately from ranked matches', async () => {
  const records=['LAX.AN4.EB.CORONA','HKG.AS3.Pro.MINI'].map((model,id)=>({vendor:'DMIT',id,model}));
  const old=globalThis.GM_getValue;
  try {
    const cached={fetchedAt:Date.now(),records};
    globalThis.GM_getValue=()=>({dmit:cached,corona:cached});
    const r=await api.lookupMachineCatalog('DMIT CORONA','',{useCatalogLookup:true});
    assert.deepEqual(r.stats,{fetched:2,matched:1});
    assert.deepEqual(r.records,[records[0]]);
    assert.equal((await api.lookupMachineCatalog('DMIT','',{})).stats,null);
  } finally {
    if (old) globalThis.GM_getValue=old;
    else delete globalThis.GM_getValue;
  }
});

test('a billing period attached to a bid cannot consume the next bid', () => {
  const bids = [42, 85].map(amount => ({ pricing: { price_mode: 'total', amount } }));
  for (const text of ['42收月付 85收年付', '42元收 季付 85元收 年付']) {
    assert.deepEqual(evaluatePost(text, bids, 'buy').map(d => d.computed.askingTotalCny), [42, 85]);
  }
  assert.equal(evaluatePost('收月付 42 元的机器', [bids[0]], 'buy')[0].computed.askingTotalCny, null);
});

test('background sales do not override an explicitly single remaining item', () => {
  const item = { quantity: 1, pricing: { price_mode: 'total', amount: 320 } };
  assert.equal(evaluatePost('今天出三台，还有一台，320出', [item])[0].computed.quantity, null);
  assert.equal(evaluatePost('出三台，320元/台', [item])[0].computed.quantity, 3);
});

test('slots and optional bundles do not set the order size or inflate escrow', () => {
  const item = { quantity: 7, is_unit_price: true, pricing: { price_mode: 'total', amount: 90 }, escrow: { mentioned: true } };
  for (const text of ['7个坑位', '7个车位', '手里面有7个号，最好一下打包带走', '手里有7个，可打包', '库存7个，打包便宜']) {
    const c = evaluatePost(text + '，90元一个', [item])[0].computed;
    assert.equal(c.quantity, null, text);
    assert.equal(c.escrow.feeCny, 4.5, text);
    assert.equal(c.isUnitPrice, true, text);
  }
  assert.equal(evaluatePost('库存7个，只打包出，90元一个', [item])[0].computed.quantity, 7);
  const other = { pricing: { price_mode: 'total', amount: 34 } };
  for (const separator of ['，', '。', '\n']) {
    assert.equal(evaluatePost('7个坑位' + separator + '90元一个。另一个服务34元', [item,other])[0].computed.quantity, null);
  }
  assert.equal(evaluatePost('出7台，90元/台。另有7个车位，34元一个', [item,other])[0].computed.quantity, 7);
});

test('first-person escrow statements follow the author role', () => {
  for (const [type,payer,wrong] of [['buy','buyer','seller'],['sell','seller','buyer']]) {
    const d = { pricing: { price_mode: 'total', amount: 200 }, escrow: { mentioned: true, fee_payer: wrong } };
    for (const text of ['我出中介费', '我付中介', '我承担 中介费']) {
      assert.equal(evaluatePost(text, [d], type)[0].computed.escrow.payer, payer);
    }
    assert.equal(evaluatePost('我不付中介费', [d], type)[0].computed.escrow.payer, wrong);
  }
});

test('standalone exchange rates can follow a token quantity on another line', () => {
  const d = { pricing: { price_mode: 'total', amount: 6.8, currency: 'CNY' } };
  for (const text of ['已收 币安内收15u（优先）\n6.8收', '出45 USDT\n6.8出']) {
    const c = evaluatePost(text, [d], text.includes('收') ? 'buy' : 'sell')[0].computed;
    assert.equal(c.askingTotalCny, null);
    assert.match(c.rateQuote, /6\.8/);
  }
  for (const text of ['出2U服务器\n6.8出','出15U年付\n6.8出','出15U\n总价6.8出','收20U\n6.8收一台']) {
    assert.equal(evaluatePost(text, [d])[0].computed.askingTotalCny, 6.8, text);
  }
});

test('only an uploaded image and matching cash claim can corroborate a converted balance', () => {
  const d = { account_balance: 12, account_balance_currency: 'USD', pricing: { price_mode: 'total', amount: 65 } };
  const run = (postText,imageCount=1) => api.evaluateTradeAnalysis({trade_type:'sell',deals:[d]}, '2026-12-15', FX, '', {postText,imageCount}).deals[0].computed;
  assert.equal(run('65出80余额空账号').accountBalanceCny, 80.3);
  assert.equal(run('65出80余额空账号',0).accountBalance, null);
  for (const text of ['65出83余额空账号','65出80余额API额度','65出80余额积分','65出80余额赠金','65出80刀余额','65出180余额']) {
    assert.equal(run(text).accountBalance, null, text);
  }
});

test('RMB distinguishes a sale at renewal price from a metered rate', () => {
  const run = text => evaluatePost(text, [{pricing:{price_mode:'total', amount:79}}])[0].computed;
  assert.equal(run('79RMB出，年付79元').askingTotalCny,79);
  assert.equal(run('年付79RMB').askingTotalCny,null);
  assert.equal(run('79rmb/10GB').rateQuote,'79rmb/10GB');
  assert.equal(run('79RMB/G').askingTotalCny,null);
  assert.equal(run('流量79RMB/G，另一个套餐79RMB出').askingTotalCny,79);
});

test('vendor prices and periodic rates do not replace an explicit premium', () => {
  const run = text => evaluatePost('溢价185出\n'+text, [{pricing:{price_mode:'residual_plus_premium',amount:185}}])[0].computed;
  for (const text of ['官网现价 230 一个月','官方现价230元','官网 现价230元','市场现价230','现价230 元/月','改价到230 每年','现价230 一季度']) {
    assert.equal(run(text).premiumCny,185,text);
  }
  assert.equal(run('官网现价230元，现价190元出').askingTotalCny,190);
  assert.equal(run('现价190元出，月付50').askingTotalCny,190);
});

test('a single summary row for bundled machines is not a pure cash account', () => {
  const d = {account_balance:20,account_balance_currency:'CNY',pricing:{price_mode:'total',amount:120}};
  for (const servers of [[{label:'组合套餐'}],[{label:'甲'},{label:'乙'}]]) {
    const c = evaluatePost('打包120出，账号余额20元',[{...d,is_bundled:true,servers}])[0].computed;
    assert.equal(c.accountBalanceCny,20);
    assert.equal(c.premiumPending,true);
    assert.equal(c.premiumCny,null);
    assert.equal(c.askingTotalCny,120);
  }
  for (const fields of [{servers:[{label:'空号'}]}, {servers:[],is_bundled:true}]) {
    assert.equal(evaluatePost('账号余额20元，120出',[{...d,...fields}])[0].computed.premiumCny,100);
  }
});

test('available units and cumulative sales are not purchase quantities', () => {
  const d = {quantity:4, is_unit_price:true, pricing:{price_mode:'total',amount:100},escrow:{mentioned:true}};
  for (const text of ['100一台，有4台','四台已全出，100元/台','100元/台，4台已售完']) {
    const c = evaluatePost(text,[d])[0].computed;
    assert.equal(c.quantity,null,text);
    assert.equal(c.escrow.feeCny,5,text);
  }
  assert.equal(evaluatePost('有4台，只打包出，100元/台',[d])[0].computed.quantity,4);
  assert.equal(evaluatePost('收4台，100元/台',[d],'buy')[0].computed.quantity,4);
});

test('split transfer fees require a verified full-fee breakdown before deducting them', () => {
  const run = (text,total=170) => evaluatePost(text,[{push_fee_status:'split',transfer_method:'官方Push',
    extra_buyer_fee_type:'push_fee',extra_buyer_fee:5,extra_buyer_fee_currency:'CNY',
    pricing:{price_mode:'total',amount:total,stated_residual_cny:110,stated_premium:50},
    servers:[{billing:{renew_price:110,currency:'CNY',cycle:'monthly',remaining_days:30,cycle_days:30}}]}])[0].computed;
  const c=run('残值110+溢价50+Push费10一人一半，总价170元出');
  assert.equal(c.includedFeeCny,10);
  assert.equal(c.machinePriceCny,160);
  assert.equal(c.extraFeeCny,null);
  assert.match(c.transferDisplay,/平摊/);
  for (const text of ['总价170，Push费10另付，一人一半','总价170，Push费平摊','残值110+溢价50+Push费10刀平摊，总价170']) {
    assert.equal(run(text).includedFeeCny,null,text);
  }
  assert.equal(run('残值110+溢价50+Push费10平摊，总价180出',180).includedFeeCny,null);
});

test('negated email changes retain independent delivery options', () => {
  for (const text of ['邮箱改不了，主邮箱出不了','不可改邮','不支持改油','无法修改邮箱']) {
    assert.equal(api.normalizeTransferMethod('改邮',text,true),null,text);
  }
  assert.equal(api.normalizeTransferMethod('改邮或官方Push','不能改邮，可Push',true),'官方Push');
  assert.equal(api.normalizeTransferMethod('改邮','邮箱不可改，给账密',true),'账密交付');
  assert.equal(api.normalizeTransferMethod('改邮','不支持改邮，账密交付',true),'账密交付');
  assert.equal(api.normalizeTransferMethod('改邮','其他机器不能改邮',false),'改邮');
  assert.equal(api.normalizeTransferMethod('改邮','可改邮',true),'改邮');
});

function evaluateOffers(deals, postText, fields = {}, context = {}) {
  return api.evaluateTradeAnalysis({ trade_type: 'sell', deals, ...fields },
    '2026-12-16', FX, '', { postText, ...context });
}

test('forum email Push appears once even when screenshot terms contradict generic Push', () => {
  const deal = { transfer_method: '官方Push', requirements: ['论坛邮箱PUSH', '限老用户'],
    servers: [{ pitfalls: ['NS邮箱Push', '需实名'] }], pitfalls: ['论坛邮箱Push'] };
  const ev = evaluateOffers([deal], '明盘', { pitfalls: ['论坛邮箱Push'] }, { imageCount: 1 });
  assert.equal(ev.transferMethod, 'NS邮箱Push');
  assert.equal(ev.deals[0].computed.transferDisplay, 'NS邮箱Push');
  assert.deepEqual(ev.pitfalls, ['需实名']);
  assert.deepEqual(ev.deals[0].requirements, ['限老用户']);
});

test('forum Push evidence is scoped and does not erase fees or an explicit denial', () => {
  const deal = { transfer_method: '官方Push', push_fee_status: 'buyer_pays', servers: [{}] };
  const single = text => evaluateOffers([deal], text).deals[0].computed.transferDisplay;
  assert.match(single('明盘，论坛邮箱 PUSH'), /^NS邮箱Push.*不包Push/);
  assert.match(single('不支持论坛邮箱Push，官方Push'), /^官方Push/);
  const ev = evaluateOffers([{ ...deal, requirements: ['论坛邮箱Push'] }, deal], '两款分别出售');
  assert.match(ev.deals[0].computed.transferDisplay, /^NS邮箱Push/);
  assert.match(ev.deals[1].computed.transferDisplay, /^官方Push/);
});

test('transferring a mailbox differs from rebinding it, and host node names are not IP quality', () => {
  const deal = { transfer_method: '改邮', servers: [{ specs: { ip_note: 'AMS-BLUE-7', ip_flags: ['原生IP'] } }] };
  const ev = evaluateOffers([deal], '带邮箱转让');
  assert.equal(ev.transferMethod, '邮箱转让');
  assert.doesNotMatch(JSON.stringify(ev.deals[0].servers[0].specs), /AMS-BLUE/);
  assert.match(JSON.stringify(ev.deals[0].servers[0].specs), /原生IP/);
  assert.equal(evaluateOffers([deal], '不带邮箱转让，可改邮').transferMethod, '改邮');
});

test('pack summaries require a unique one-to-one match and preserve individual risks', () => {
  const a = { label: '机器甲', pitfalls: ['硬盘通病'] }, b = { label: '机器乙', pitfalls: ['硬盘通病'] };
  const offer = (amount, ...servers) => ({ servers, is_bundled: servers.length > 1,
    pricing: { price_mode: 'total', amount, currency: 'CNY' }, pitfalls: ['硬盘通病未改善'] });
  const first = offer(56, a);
  first.pitfalls.push('续费待核实');
  const ev = evaluateOffers([first, offer(93, b), offer(130, b, a)], '可单卖或打包');
  assert.deepEqual(ev.bundle, { index: 2, sum: 149, saving: 19 });
  assert.deepEqual(ev.pitfalls, ['硬盘通病未改善']);
  assert.deepEqual(ev.deals[0].pitfalls, ['续费待核实']);
  assert.ok(ev.deals.every(d => d.servers.every(s => s.pitfalls.length === 0)));
  assert.equal(evaluateOffers([first, offer(93, b), offer(130, a, a)], '打包').bundle, null);
  assert.equal(evaluateOffers([first, offer(93, b), offer(130, a, { ...b, label: '另一台' })], '打包').bundle, null);
});

test('conflicting panel and estimated expiry suppress prorating even with remaining days', () => {
  const billing = { renew_price: 48, currency: 'USD', cycle: 'annual', price_source: 'post',
    expire_date: '2027-02-12', remaining_days: 58 };
  const deal = { servers: [{ billing }], pricing: { price_mode: 'total', amount: 87, currency: 'CNY' } };
  const ev = evaluateOffers([deal], '面板显示261220到期，实际应该是270212到期');
  assert.equal(ev.deals[0].servers[0].computed.expiryConflict, '2026-12-20 / 2027-02-12');
  assert.equal(ev.deals[0].computed.residualCny, null);
  assert.equal(ev.deals[0].computed.premiumCny, null);
  assert.ok(evaluateOffers([deal], '面板显示270212到期').deals[0].computed.residualCny > 0);
});

test('image renewal requires an actual image, identifiable period and machine', () => {
  const billing = { renew_price: 4, currency: 'USD', cycle: 'monthly', price_source: 'image', expire_date: '2027-01-12' };
  const run = imageCount => evaluateOffers([{ pricing: { price_mode: 'total', amount: 75, currency: 'CNY' }, servers: [{ billing }] }], '明盘', {}, { imageCount }).deals[0].computed;
  assert.equal(run(0).residualCny, null);
  assert.ok(run(1).residualCny > 0);
  billing.cycle = 'unknown';
  assert.equal(run(1).residualCny, null);
});

test('shared risk keeps the detailed outcome while unrelated restrictions survive', () => {
  const ev = evaluateOffers([{ servers: [{ pitfalls: ['硬盘通病'] }], pitfalls: ['硬盘通病，售后未改善', '仅限实名用户'] }],
    '卖家说明', { pitfalls: ['硬盘存在通病，换节点仍未改善，已申请补偿'] });
  assert.deepEqual(ev.pitfalls, ['硬盘存在通病，换节点仍未改善，已申请补偿', '仅限实名用户']);
});
