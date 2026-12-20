import { local, medians, options } from './perf-local.mjs';

const args = options('node tools/perf-attrib.mjs [--mode idle|service|card] [--window seconds] [--cpu rate] [--quick]',
  ['mode', 'window', 'cpu'], ['quick']);
const mode = args.mode ?? 'idle';
const windowMs = Number(args.window ?? 4) * 1000;
const cpu = Number(args.cpu ?? 1);
if (!['idle', 'service', 'card'].includes(mode)) throw new Error('Invalid --mode');
if (!Number.isFinite(windowMs) || windowMs <= 0) throw new Error('Expected positive seconds for --window');
if (!Number.isFinite(cpu) || cpu < 1) throw new Error('Expected --cpu >= 1');

const result = await local(async (newContext, url) => {
  const card = mode === 'card';
  const context = await newContext({
    viewport: card ? { width: 390, height: 844 } : { width: 1700, height: 1050 },
    deviceScaleFactor: card ? 3 : 2, isMobile: card, hasTouch: card,
  });
  const page = await context.newPage();
  if (!card) await page.addInitScript(() => {
    localStorage.setItem('rig-state', JSON.stringify({ powered: true, visited: true, lid: true }));
  });
  await page.goto(url);
  if (card) {
    await page.locator('.card').waitFor({ state: 'visible' });
  } else {
    await page.locator('#rig.ready.on:not(.assembly):not(.dormant) #board').waitFor({ state: 'visible' });
    await page.locator('#crt.on').waitFor({ state: 'detached' });
    if (mode === 'service') {
      await page.locator('#svc-switch').dispatchEvent('click');
      await page.locator('#rig.service').waitFor({ state: 'attached' });
    }
  }
  await page.waitForTimeout(1500);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));

  async function once() {
    const before = await metrics();
    const frames = await page.evaluate(ms => new Promise(resolve => {
      const times = [];
      function tick(t) {
        times.push(t);
        if (t - times[0] >= ms) resolve(times);
        else requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    }), windowMs);
    const after = await metrics();
    const delta = key => after[key] - before[key];
    const share = key => 100 * delta(key) / delta('Timestamp');
    const gaps = frames.slice(1).map((t, i) => t - frames[i]).sort((a, b) => a - b);
    return {
      fps: 1000 * gaps.length / (frames.at(-1) - frames[0]),
      frame_p50: gaps[Math.floor(gaps.length * 0.5)], frame_p95: gaps[Math.floor(gaps.length * 0.95)],
      main: share('TaskDuration'), style: share('RecalcStyleDuration'),
      layout: share('LayoutDuration'), script: share('ScriptDuration'),
    };
  }

  if (!card) await page.evaluate(() => {
    const wake = () => document.dispatchEvent(new Event('pointermove'));
    wake();
    window.activity = setInterval(wake, 2000);
  });
  const names = await page.evaluate(() => {
    window.perfGroups = () => {
      const groups = new Map();
      for (const a of document.getAnimations()) {
        if (a.playState !== 'running') continue;
        const name = a.animationName ?? a.transitionProperty ?? '(js)';
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(a);
      }
      return groups;
    };
    return [...window.perfGroups().keys()];
  });
  async function measure(name) {
    const paused = await page.evaluate(group => {
      const groups = window.perfGroups();
      window.perfPaused = group === null ? [...groups.values()].flat() : groups.get(group) ?? [];
      for (const a of window.perfPaused) a.pause();
      return window.perfPaused.length;
    }, name);
    await page.waitForTimeout(400);
    const runs = [];
    for (let i = 0; i < args.repeat; i++) runs.push(await once());
    await page.evaluate(isCard => {
      if (!isCard && document.querySelector('#crt.on, #rig.dormant, .chassis.idle')) throw new Error('Board became inactive');
      for (const a of window.perfPaused) if (a.playState === 'paused') a.play();
    }, card);
    return { paused, ...medians(runs) };
  }

  const full = await measure();
  const groups = [];
  if (!args.quick) {
    for (const name of names) {
      const metrics = await measure(name);
      groups.push({ name, ...metrics, gain_fps: metrics.fps - full.fps });
    }
  }
  const floor = await measure(null);
  let quiet;
  if (!card) {
    await page.evaluate(() => clearInterval(window.activity));
    await page.locator('.chassis.idle').waitFor({ state: 'attached', timeout: 10000 });
    const runs = [];
    for (let i = 0; i < args.repeat; i++) runs.push(await once());
    quiet = medians(runs);
  }
  return { mode, cpu, window_ms: windowMs, repeat: args.repeat, full, groups, floor, quiet, loss: 1 - full.fps / floor.fps };
});

if (args.json) console.log(JSON.stringify(result, null, 2));
else {
  console.log(`${mode}, CPU ×${cpu}, ${windowMs} ms × ${args.repeat}; frame gaps in ms, main/style/layout/script in %`);
  console.table([{ name: 'active', ...result.full }, ...result.groups, { name: 'pause all', ...result.floor },
    ...(result.quiet ? [{ name: 'after idle', ...result.quiet }] : [])]
    .map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(2) : v]))));
  console.log(`FPS loss relative to paused: ${(100 * result.loss).toFixed(1)}%`);
}
