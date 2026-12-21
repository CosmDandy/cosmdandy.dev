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
  let timeout;
  function update() {
    scores.textContent = `Achievements ${earned.size}/${ids.length}`;
    dialog.querySelector('ol').replaceChildren(...ids.map(id => {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = badges[id][0];
      row.classList.toggle('unlocked', earned.has(id));
      row.append(title, badges[id][1]);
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
    toast.textContent = 'Unlocked · ' + badges[id][0];
    clearTimeout(timeout);
    timeout = setTimeout(() => { toast.textContent = ''; }, 3200);
  };
  read();
  scores.hidden = false;
  scores.onclick = () => { read(); dialog.showModal(); };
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
