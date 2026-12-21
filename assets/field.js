(() => {
  window.loadFirstBoard = async (image, signal) => {
    const index = await fetch('history/index.json', { signal });
    if (!index.ok) throw new Error('Missing history');
    const [first] = await index.json();
    if (!/^[\w-]+\.svg$/.test(first.file) || !/^[a-f0-9]+$/.test(first.sha) ||
        !/^-?\d+ -?\d+ [1-9]\d* [1-9]\d*$/.test(first.viewBox)) throw new Error('Invalid revision');
    const res = await fetch('history/' + first.file, { signal });
    if (!res.ok) throw new Error('Missing board');
    const markup = await res.text();
    if (!markup.includes('<rect')) throw new Error('Invalid board');
    signal.throwIfAborted();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + first.viewBox + '">' +
      '<style>.callout,.fault,.fault-sys,.led-id{display:none}.lp{fill-opacity:.07}</style>' + markup + '</svg>';
    image.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    await image.decode();
    return first.sha;
  };
  const badges = {
    cycle: ['Have you tried turning it off and on again?', 'Restart a running host.'],
    swap: ['Hot Swap', 'Remove and return a fan, drive or power supply while online.'],
    logs: ['Read the Logs', 'Read the system event log (SEL).'],
    uptime: ['Five Nines', 'Restore redundant power without taking the host offline.'],
    archive: ['Archaeologist', 'Boot the first board revision from backup BIOS.'],
    jumper: ['Warranty Void', 'Power down and move the J29 jumper to backup.'],
    dns: ['It Was DNS', 'Resolve bmc.cd93.test in the simulated network.']
  };
  const scores = document.getElementById('scores');
  const dialog = document.getElementById('awards');
  const toast = document.getElementById('earned');
  const ids = Object.keys(badges);
  const key = id => 'cd93.badge.' + id;
  const earned = new Set();
  const icons = {
    cycle: ['M7 1h2v8H7zM4 3h2v2H4v2H3v4h2v2h6v-2h2V7h-1V5h-2V3h2v1h2v2h1v6h-2v2h-2v1H5v-1H3v-2H1V6h1V4h2z', '#94ed62'],
    swap: ['M2 3h9V1h1v1h1v1h1v1h1v1h-1v1h-1v1h-1v1h-1V6H2zM14 10H5V8H4v1H3v1H2v1H1v1h1v1h1v1h1v1h1v-2h9z', '#62edef'],
    logs: ['M3 1h8v1h1v1h1v1h1v11H3zM5 5v1h5V5zM5 8v1h7V8zM5 11v1h5v-1z', '#fff1be'],
    uptime: ['M8 1h4v2h-1v2h-1v1h4v2h-1v1h-1v1h-1v1h-1v1H9v1H8v1H7v1H5v-2h1v-3H2V8h1V7h1V6h1V5h1V4h1V2h1z', '#ffdb42'],
    archive: ['M1 2h12v1h1v1h1v11H1zM4 3v4h8V3h-2v3H8V3zM4 10v4h8v-4z', '#a8afff'],
    jumper: ['M2 3h9v8H2zM4 5v3h2V5zM7 5v3h2V5zM3 11h2v3H3zM8 11h2v3H8zM13 7h2v7h-2z', '#ff985c'],
    dns: ['M6 1h4v4H9v2h5v4h1v4h-4v-4h1V9H4v2h1v4H1v-4h1V7h5V5H6z', '#6ccaff']
  };
  function icon(id) {
    const [shape, color] = icons[id];
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', shape);
    path.setAttribute('fill', color);
    path.setAttribute('fill-rule', 'evenodd');
    svg.append(path);
    return svg;
  }
  const pending = [];
  const duration = 8000;
  toast.style.setProperty('--badge-duration', duration + 'ms');
  async function jingle(badge) {
    if (document.hidden) return;
    const ac = window.rigAudioContext ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state !== 'running') await ac.resume();
    if (pending[0] !== badge || document.hidden) return;
    const notes = badge.complete
      ? [523, 659, 784, 1047, 988, 784, 1175, 1319, 1568]
      : [523, 659, 784, 1047];
    const start = ac.currentTime + (badge.id === 'cycle' && wide.matches ? .5 : .08);
    notes.forEach((hz, i) => {
      const at = start + i * .105;
      const end = at + (i === notes.length - 1 ? .32 : .095);
      const osc = ac.createOscillator();
      const env = ac.createGain();
      osc.type = 'square';
      osc.frequency.value = hz;
      env.gain.setValueAtTime(0, at);
      env.gain.linearRampToValueAtTime(.026, at + .004);
      env.gain.linearRampToValueAtTime(.018, at + .035);
      env.gain.exponentialRampToValueAtTime(.0001, end);
      osc.connect(env).connect(ac.destination);
      osc.start(at);
      osc.stop(end);
    });
  }
  function announce() {
    jingle(pending[0]).catch(() => {});
    requestAnimationFrame(showBadge);
  }
  function showBadge() {
    const { id } = pending[0];
    const label = document.createElement('strong');
    label.textContent = 'Achievement unlocked!';
    const card = document.createElement('div');
    card.append(icon(id), label, badges[id][0]);
    toast.replaceChildren(card);
    toast.showPopover?.();
    setTimeout(() => {
      toast.hidePopover?.();
      toast.replaceChildren();
      pending.shift();
      if (pending.length) announce();
    }, duration);
  }
  function update() {
    const count = earned.size + '/' + ids.length;
    scores.textContent = 'Achievements ' + count;
    dialog.querySelector('h2 span').textContent = count;
    dialog.querySelector('header div').replaceChildren(...ids.map((_, i) => {
      const segment = document.createElement('span');
      segment.classList.toggle('filled', i < earned.size);
      return segment;
    }));
    dialog.querySelector('ol').replaceChildren(...ids.map(id => {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = badges[id][0];
      row.classList.toggle('unlocked', earned.has(id));
      row.append(icon(id), title, badges[id][1]);
      return row;
    }));
  }
  function read() {
    try {
      for (const id of ids) if (localStorage.getItem(key(id))) earned.add(id);
    } catch {
      dialog.querySelector('p').textContent = 'Session only · storage unavailable';
    }
    update();
  }
  window.unlockBadge = id => {
    if (!ids.includes(id) || earned.has(id)) return;
    earned.add(id);
    try { localStorage.setItem(key(id), '1'); } catch {
      dialog.querySelector('p').textContent = 'Session only · storage unavailable';
    }
    update();
    pending.push({ id, complete: earned.size === ids.length });
    if (pending.length === 1) announce();
  };
  read();
  scores.hidden = false;
  scores.onclick = () => {
    read();
    dialog.showModal();
    dialog.querySelector('ol').scrollTop = 0;
    dialog.classList.add('shown');
  };
  function dismiss(e) {
    e.preventDefault();
    if (!dialog.classList.contains('shown')) return;
    dialog.classList.remove('shown');
    const transitions = dialog.getAnimations();
    if (!transitions.length) return dialog.close();
    Promise.allSettled(transitions.map(a => a.finished)).then(() => dialog.close());
  }
  dialog.oncancel = dismiss;
  dialog.querySelector('button').onclick = dismiss;
  window.addEventListener('keydown', e => {
    if (dialog.open) e.stopPropagation();
  }, true);

  const src = document.currentScript.dataset.pocket;
  const wide = matchMedia('(min-width: 821px)');
  function start() {
    if (wide.matches) return;
    wide.removeEventListener('change', start);
    const script = document.createElement('script');
    script.src = src;
    document.head.append(script);
  }
  wide.addEventListener('change', start);
  start();
})();
