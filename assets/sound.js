(() => {
  const button = document.getElementById('sfx-btn');
  const bankUrl = document.currentScript.dataset.bank;
  const wide = matchMedia('(min-width: 821px)');
  let enabled = false;
  try { enabled = localStorage.getItem('sound') === 'on'; } catch {}
  let ac, bus, bank, loading;
  const cues = {
    button: [0, 0.16, .017], tabA: [0.2, 0.09, .013], tabB: [0.33, 0.09, .016],
    release: [0.46, 0.16, .012], latch: [0.66, 0.26, .036], guide: [0.96, 0.55],
    socket: [1.56, 0.19, .039], lever: [1.8, 0.22, .024], rail: [2.07, 0.51],
    stop: [2.63, 0.36, .038], panel: [3.04, 0.38, .048], rattle: [3.47, 0.31, .033],
    withdraw: [3.82, 0.53], relay: [7.08, 0.14, .01], clip: [7.26, 0.13, .01],
    touch: [7.43, 0.19, .018]
  };
  const sound = window.rigSound = {
    get output() { return enabled && !document.hidden && ac?.state === 'running' ? bus : null; },
    get desktop() { return wide.matches; },
    get bank() { return bank; },
    cue, beep
  };
  async function load() {
    const response = await fetch(bankUrl);
    if (!response.ok) return;
    bank = await ac.decodeAudioData(await response.arrayBuffer());
    sound.changed?.();
  }
  function cue(name, when, volume, speed = 1, output = bus) {
    const session = sound.output;
    if (!session) return;
    if (!bank) {
      loading?.then(() => {
        if (bank && session === sound.output && when >= ac.currentTime - .15) {
          cue(name, Math.max(when, ac.currentTime), volume, speed, output);
        }
      });
      return;
    }
    const [offset, duration, attack = 0] = cues[name];
    const src = ac.createBufferSource();
    src.buffer = bank;
    src.playbackRate.value = speed * (.98 + Math.random() * .04);
    const gain = ac.createGain();
    gain.gain.value = volume;
    src.connect(gain).connect(output);
    const latency = (ac.baseLatency || 0) + (ac.outputLatency || 0);
    src.start(Math.max(ac.currentTime, when - latency - attack / src.playbackRate.value), offset, duration);
  }
  function beep(when, volume = 1) {
    if (!sound.output) return;
    const osc = ac.createOscillator();
    osc.type = 'square';
    osc.frequency.value = 1000;
    const filter = ac.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1600;
    const env = ac.createGain();
    env.gain.setValueAtTime(0, when);
    env.gain.linearRampToValueAtTime(.035 * volume, when + .009);
    env.gain.linearRampToValueAtTime(.026 * volume, when + .09);
    env.gain.exponentialRampToValueAtTime(.0001, when + .13);
    osc.connect(filter).connect(env).connect(bus);
    osc.start(when);
    osc.stop(when + .13);
  }
  function disconnect() {
    if (!bus) return;
    bus.disconnect();
    bus = null;
    sound.changed?.();
  }
  function wake(confirm = false) {
    if (!enabled || document.hidden) return;
    const first = !ac;
    if (first) {
      try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
      ac.onstatechange = () => {
        if (ac.state === 'running') sound.changed?.();
      };
    }
    if ((first || confirm) && !bank && !loading) {
      loading = load().catch(() => {}).finally(() => { loading = null; });
    }
    if (!bus) {
      bus = ac.createGain();
      bus.gain.value = .32;
      bus.connect(ac.destination);
    }
    const session = bus;
    ac.resume().then(async () => {
      if (session !== sound.output) return;
      sound.changed?.();
      if (confirm) {
        await loading;
        if (bank && session === sound.output) cue('button', ac.currentTime, .56);
      }
    }).catch(() => {});
  }
  function label() {
    const text = enabled ? 'Mute sound' : 'Enable sound';
    button.setAttribute('aria-pressed', String(enabled));
    button.setAttribute('aria-label', 'Sound');
    button.title = text;
  }
  label();
  button.addEventListener('click', e => {
    if (!enabled && !e.isTrusted) return;
    enabled = !enabled;
    try { localStorage.setItem('sound', enabled ? 'on' : 'off'); } catch {}
    label();
    if (enabled) wake(true);
    else pause();
  });
  function gesture(e) {
    if (!e.isTrusted || !enabled || sound.output || button.contains(e.target)) return;
    wake();
  }
  for (const type of ['pointerdown', 'pointerup', 'keydown', 'click']) document.addEventListener(type, gesture, true);
  function pause() {
    disconnect();
    ac?.suspend().catch(() => {});
  }
  function restore() {
    if (ac) wake();
  }
  document.addEventListener('visibilitychange', () => document.hidden ? pause() : restore());
  window.addEventListener('pagehide', pause);
  window.addEventListener('pageshow', restore);
  wide.addEventListener('change', () => { disconnect(); restore(); });

  function feedback(e) {
    if (!sound.output) return;
    const t = ac.currentTime;
    if (e.type === 'cable' && e.kind !== 'dirt') cue(e.connected ? 'socket' : 'release', t, .46);
    if (e.type === 'replace') cue('lever', t, .46);
    if (e.type === 'power' && e.on) cue('relay', t + .092, .36, .89);
    if (wide.matches) return;
    if (e.type === 'power') cue('button', t, .56);
    if (e.type === 'post') {
      try { if (JSON.parse(localStorage.getItem('rig-nv'))?.quietBoot === 'Enabled') return; } catch {}
      beep(t + .18);
    }
    if (e.type !== 'part') return;
    if (e.kind === 'lid') cue(e.out ? 'panel' : 'rattle', t, .5);
    else if (e.kind === 'dimm') {
      cue('tabA', t, .65);
      cue('tabB', t + .048, .6);
    } else if (e.kind === 'psu' || e.kind === 'disk') {
      const psu = e.kind === 'psu';
      if (e.out) cue(psu ? 'lever' : 'release', t, .52);
      cue(psu ? 'rail' : e.out ? 'withdraw' : 'guide', t + (e.out ? .1 : 0), .19, 1.2);
      if (!e.out) cue(psu ? 'stop' : 'latch', t + .45, .5);
    } else if (e.kind === 'fan') {
      cue(e.out ? 'clip' : 'socket', t, .4);
      cue(e.out ? 'socket' : 'clip', t + .13, e.out ? .25 : .42, 1.15);
    } else if (e.kind === 'cpu') cue('lever', t, .22, 1.15);
    else if (e.kind === 'sink') cue(e.out ? 'touch' : 'stop', t, .28);
    else cue(e.out ? 'release' : 'socket', t, .48);
  }
  for (const name of ['power', 'post', 'cable', 'replace', 'part']) window.lab.on(name, feedback);
})();
