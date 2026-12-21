  const serviceControls = liveBoard.querySelectorAll('.service-control');
  const serviceReady = () => rig.matches('.service.lid-off:not(.archive, .assembly)') && !screenOpen();
  const serviceSwitch = id => liveBoard.querySelector('#' + id).getAttribute('aria-pressed') === 'true';

  function syncServiceControls() {
    const enabled = rig.matches('.service.lid-off');
    for (const control of serviceControls) {
      if (!control.classList.contains('boot-row')) control.tabIndex = enabled ? 0 : -1;
    }
  }

  function setSwitch(id, on) {
    liveBoard.querySelector('#' + id).setAttribute('aria-pressed', String(on));
  }

  function serviceHint(control, x, y, message) {
    if (!serviceReady()) return;
    const id = control.id;
    const label = id.startsWith('j29')
      ? 'J29 · ' + (serviceSwitch('j29') ? '2–3 BACKUP' : '1–2 PRIMARY')
      : control.getAttribute('aria-label') + (serviceSwitch(id) ? ' · ON' : ' · OFF');
    const action = id.startsWith('j29')
      ? state.powered ? 'Power off to move jumper' : 'Select pins, then power on'
      : id === 'sw3-1' ? 'Power off · confirmation required' : 'Click to switch';
    placeHint({ text: message || label + ' · ' + action }, x, y);
  }

  function selectBios(backup) {
    setSwitch('j29', backup);
    setSwitch('j29-primary', !backup);
    setSwitch('j29-backup', backup);
    return 'J29 · ' + (backup ? '2–3 BACKUP' : '1–2 PRIMARY');
  }

  function pulseSwitch(id, done) {
    setSwitch(id, true);
    window.setTimeout(function () {
      setSwitch(id, false);
      if (done) done();
    }, 1400);
  }

  function flipServiceSwitch(id) {
    if (id.startsWith('j29')) {
      if (state.powered) return 'Power off to move J29';
      const backup = id === 'j29' ? !serviceSwitch(id) : id === 'j29-backup';
      return selectBios(backup) + ' · Power on to boot';
    }
    if (id === 'sw3-1') {
      if (state.powered) return 'Power off to clear CMOS';
      if (serviceSwitch('sw4-1')) return 'Turn off SW4.1 write protection first';
      if (serviceSwitch(id) || !window.confirm('Reset simulated BIOS settings to defaults? Passwords and console data will be kept.')) return;
      nv = { ...cloneNv(NV_DEFAULT), adminPw: nv.adminPw, powerOnPw: nv.powerOnPw };
      bootNext = null;
      saveNv();
      applyNvEffects();
      pulseSwitch(id);
      selAdd('SW3.1 · CMOS defaults restored', 'warn');
      return 'CMOS defaults restored';
    }
    if (id === 'sw3-2') {
      if (rig.matches('.blackout, .init')) return 'BMC unavailable';
      if (serviceSwitch(id)) return;
      rig.classList.remove('identify', 'bmc');
      rig.classList.add('bmc-reset');
      selAdd('SW3.2 · BMC reset', 'warn');
      pulseSwitch(id, function () {
        rig.classList.remove('bmc-reset');
        if (rig.matches('.blackout')) return;
        if (state.powered) rig.classList.add('bmc');
        line('BMC ready · heartbeat restored', 'ok');
      });
      return 'BMC restarting · host unchanged';
    }
    const on = !serviceSwitch(id);
    setSwitch(id, on);
    if (id === 'sw3-3') return 'AC recovery · ' + (on ? 'follow BIOS policy' : 'stay off');
    if (id === 'sw4-1') return 'BIOS writes ' + (on ? 'locked' : 'enabled');
    if (on) disarmWatchdog();
    return 'ME watchdog · ' + (on ? 'disabled' : 'follow BIOS policy');
  }

  for (const control of serviceControls) {
    onBoard(control.id, function () {
      if (!serviceReady()) return;
      sfx('click');
      const message = flipServiceSwitch(control.id);
      if (!message) return;
      line(message, 'warn');
      const rect = control.getBoundingClientRect();
      serviceHint(control, rect.left, rect.top, message);
    });
  }

  async function bootBackup() {
    disarmWatchdog();
    hideLinkHint();
    const dialog = document.createElement('dialog');
    dialog.className = 'backup-bios';
    dialog.setAttribute('aria-label', 'J29 · Backup BIOS');
    dialog.innerHTML = '<header><strong>J29 · BACKUP BIOS</strong><span role="status">Loading first board…</span>' +
      '<button type="button">Return to primary · Esc</button></header><img alt="First board revision">';
    const status = dialog.querySelector('span');
    const image = dialog.querySelector('img');
    const request = new AbortController();
    const { signal } = request;
    const timeout = window.setTimeout(() => request.abort(), 10000);
    function holdKeys(e) {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); exit(); }
    }
    function exit() {
      window.removeEventListener('keydown', holdKeys, true);
      request.abort();
      if (image.src) URL.revokeObjectURL(image.src);
      dialog.close();
      dialog.remove();
      line(selectBios(false) + ' · live board restored', 'ok');
    }
    dialog.querySelector('button').onclick = exit;
    window.addEventListener('keydown', holdKeys, true);
    dialog.oncancel = function (e) { e.preventDefault(); exit(); };
    document.body.appendChild(dialog);
    dialog.showModal();
    try {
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
      if (!dialog.open) return;
      status.textContent = 'First board · ' + first.sha;
      line('Backup BIOS · ' + first.sha, 'ok');
    } catch (err) {
      if (!dialog.open) return;
      status.textContent = 'Archive unavailable. Return to the live board.';
      line('Backup BIOS · archive unavailable', 'warn');
    } finally {
      clearTimeout(timeout);
    }
  }
