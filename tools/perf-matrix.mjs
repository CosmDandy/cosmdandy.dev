import { local, medians, options } from './perf-local.mjs';

const devices = {
  'phone-slow': { width: 360, height: 800, dpr: 2, mobile: true, cpu: 6, latency: 150, mbps: 1.6 },
  phone: { width: 390, height: 844, dpr: 3, mobile: true, cpu: 4, latency: 150, mbps: 1.6 },
  tablet: { width: 820, height: 1180, dpr: 2, mobile: true, cpu: 2, latency: 60, mbps: 9 },
  laptop: { width: 1440, height: 900, dpr: 2, mobile: false, cpu: 1, latency: 15, mbps: 30 },
  desktop: { width: 1920, height: 1080, dpr: 1, mobile: false, cpu: 1 },
};
const args = options(`node tools/perf-matrix.mjs [--device ${Object.keys(devices).join('|')}]`, ['device']);
if (args.device !== undefined && !Object.hasOwn(devices, args.device)) throw new Error('Invalid --device');

async function visit(context, url, device) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  if (device.mbps) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: device.latency, downloadThroughput: device.mbps * 1024 ** 2 / 8, uploadThroughput: -1,
    });
  }
  if (device.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: device.cpu });
  await page.addInitScript(() => {
    window.lastLcp = null;
    new PerformanceObserver(list => { window.lastLcp = list.getEntries().at(-1).startTime; })
      .observe({ type: 'largest-contentful-paint', buffered: true });
  });
  await page.goto(url, { timeout: 90000 });
  await page.locator(device.mobile ? '.card' : '#rig.ready #board').waitFor({ state: 'visible' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(2000);
  const result = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const entries = [nav, ...performance.getEntriesByType('resource').filter(e => e.name.startsWith(location.origin + '/'))];
    const wire = entries.filter(e => e.transferSize > 0);
    return {
      requests: entries.length, transferred: wire.length,
      bytes: wire.reduce((sum, e) => sum + e.transferSize, 0),
      bodyBytes: wire.reduce((sum, e) => sum + e.encodedBodySize, 0),
      dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd,
      fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
      lcp: window.lastLcp, nodes: document.getElementsByTagName('*').length,
      rigNodes: document.querySelectorAll('#rig, #rig *').length,
      overWire: wire.map(e => new URL(e.name).pathname).sort(),
    };
  });
  await page.close();
  return result;
}

const result = await local(async (newContext, url) => {
  const output = {};
  for (const [name, device] of Object.entries(devices)) {
    if (args.device && name !== args.device) continue;
    const { width, height, dpr, mobile } = device;
    const runs = { cold: [], warm: [] };
    for (let i = 0; i < args.repeat; i++) {
      const context = await newContext({ viewport: { width, height }, deviceScaleFactor: dpr, isMobile: mobile, hasTouch: mobile });
      for (const visits of Object.values(runs)) visits.push(await visit(context, url, device));
      await context.close();
    }
    output[name] = {};
    for (const [state, visits] of Object.entries(runs)) {
      output[name][state] = { ...medians(visits), overWire: [...new Set(visits.flatMap(v => v.overWire))].sort() };
    }
  }
  return output;
});

if (args.json) console.log(JSON.stringify(result, null, 2));
else {
  console.log('Local Brotli + _headers, no validators. Resource Timing estimates; times in ms, LCP sampled 2 s after readiness.');
  for (const [name, rows] of Object.entries(result)) {
    console.log(`${name}, ${args.repeat} run(s)`);
    const table = {};
    for (const [state, { overWire, ...values }] of Object.entries(rows)) {
      table[state] = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v === null ? '-' : +v.toFixed(1)]));
    }
    console.table(table);
    for (const [state, row] of Object.entries(rows)) console.log(`  ${state}: ${row.overWire.join(', ')}`);
  }
}
