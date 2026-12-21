(() => {
  'use strict';
  const L = window.lab;
  const bays = [0, 1, 2, 3, 5];
  const factory = id => L.hw.bay.find(b => b.bay === id);
  const blocks = 1562500000;
  const device = id => '/dev/nvme' + id + 'n1';
  const fresh = generation => ({ generation, unsafe: 0, failed: false, stale: false, detached: false });
  const blank = () => ({ members: [0, 1, 2, 3], disks: bays.map(() => fresh(0)), job: null });
  function valid(s) {
    if (!Array.isArray(s?.members) || s.members.length !== 4 ||
        !s.members.every(id => id === null || bays.includes(id)) || new Set(s.members).size !== 4 ||
        !Array.isArray(s.disks) || s.disks.length !== bays.length || !s.disks.every(d => d &&
          [d.generation, d.unsafe].every(n => Number.isSafeInteger(n) && n >= 0) &&
          [d.failed, d.stale, d.detached].every(b => typeof b === 'boolean'))) return false;
    const j = s.job;
    if (j === null) return true;
    if (!bays.includes(j?.id) || !Number.isInteger(j.slot) || j.slot < 0 || j.slot >= 4 ||
        !(Number.isFinite(j.progress) && j.progress >= 0 && j.progress < 1) || typeof j.online !== 'boolean') return false;
    const target = s.disks[bays.indexOf(j.id)];
    const old = s.members[j.slot];
    return !target.failed && !target.detached && target.stale &&
      (old === null || s.disks[bays.indexOf(old)].stale) && (!s.members.includes(j.id) || old === j.id);
  }
  const stored = L.read('raid', null);
  const data = valid(stored) ? stored : blank();
  const { members } = data;
  const disk = id => data.disks[bays.indexOf(id)];
  const save = () => L.write('raid', data);
  const absent = id => L.host()?.missing.disk.includes(id) ?? false;
  const running = () => !!L.host()?.running;
  const current = id => id !== null && !disk(id).stale && !disk(id).failed && !disk(id).detached;
  const count = () => members.filter(current).length;
  function state() {
    if (count() < 3) return 'failed';
    if (count() === 4) return 'clean';
    return data.job ? 'rebuilding' : 'degraded';
  }
  const factor = () => ({ clean: 1, degraded: 0.62, rebuilding: 0.36, failed: 0 })[state()];
  function drive(id) {
    const d = disk(id);
    if (!d) return null;
    const base = factory(id);
    return {
      serial: d.generation ? `P5800X-B${id}-${String(d.generation).padStart(6, '0')}` : base.serial,
      life: d.failed ? 0 : d.generation ? 100 : base.life,
      power_on_hours: (d.generation ? 0 : base.power_on_hours) + (L.journal?.hours('disk', id) || 0),
      unsafe_shutdowns: (d.generation ? 0 : base.unsafe_shutdowns) + d.unsafe,
      failed: d.failed
    };
  }
  function invalidateMissing() {
    if (count() !== 3 || !running()) return false;
    const id = members.find(id => !current(id));
    if (id === null || disk(id).stale) return false;
    disk(id).stale = true;
    return true;
  }
  function changed(action) {
    invalidateMissing();
    if (data.job && (!running() || count() < 3)) data.job.online = false;
    save();
    const status = state();
    L.emit('raid', { state: status, level: status === 'failed' ? 'err' : status === 'degraded' ? 'warn' : undefined,
      message: `md0: ${action} · ${status}` });
    L.refresh();
  }
  function detach(id) {
    disk(id).detached = true;
    if (data.job?.id === id) data.job = null;
  }
  L.on('part', ({ kind, id, out }) => {
    if (kind !== 'disk' || !bays.includes(id)) return;
    const wrong = out && count() === 3 && current(id) && members.includes(id);
    if (out) detach(id);
    else disk(id).detached = false;
    changed(`bay ${id} ${out ? 'disconnected' : 'connected'}`);
    if (wrong) L.emit('wrong-disk', { id });
  });
  L.on('ready', () => {
    for (const id of bays) if (absent(id)) detach(id);
    invalidateMissing();
    if (data.job) data.job.online = false;
    save();
  });
  L.on('post', ({ ok }) => {
    if (ok) {
      invalidateMissing();
      save();
    }
  });
  L.on('power', ({ on, reason }) => {
    if (on) return;
    if (['ac', 'forced', 'thermal'].includes(reason)) {
      for (const id of bays) if (!absent(id)) disk(id).unsafe++;
    }
    if (data.job) data.job.online = false;
    save();
  });
  function replace(id) {
    if (!absent(id) || (members.includes(id) && !disk(id).stale && count() < 3)) return;
    const old = drive(id).serial;
    const d = fresh(disk(id).generation + 1);
    d.detached = true;
    d.stale = members.includes(id);
    data.disks[bays.indexOf(id)] = d;
    save();
    const serial = drive(id).serial;
    L.emit('replace', { kind: 'disk', id, old, serial, message: `Bay ${id}: replaced ${old} with ${serial}` });
    changed(`new drive in carrier ${id}`);
  }
  function mediaFault(id) {
    if (!running() || absent(id) || disk(id).failed || count() !== 4) return;
    disk(id).failed = disk(id).stale = true;
    changed(`bay ${id} SMART critical warning · media failure`);
  }
  function role(id) {
    if (disk(id).failed) return 'faulty';
    if (data.job?.id === id) return 'rebuilding';
    if (disk(id).detached) return 'offline';
    if (disk(id).stale) return 'stale';
    return members.includes(id) ? 'active sync' : 'spare';
  }
  const percent = () => Math.floor(data.job.progress * 100);
  const progressText = () => `Bay ${data.job.id} · ${percent()}% recovered` +
    (!running() || count() < 3 ? ' · paused' : '');
  L.on('tick', ({ host, dt }) => {
    if (!host.running || !running()) {
      if (data.job?.online) {
        data.job.online = false;
        save();
      }
      return;
    }
    if (invalidateMissing()) save();
    const j = data.job;
    if (!j || count() !== 3 || !Number.isFinite(dt) || dt <= 0) return;
    j.progress += Math.min(dt, 2) / (30 + 30 * host.load);
    if (j.progress < 1 - 1e-10) {
      save();
      const p = document.querySelector('#lab [data-panel="storage"] [data-recovery]');
      if (p) {
        p.textContent = progressText();
        const table = document.querySelector('#lab [data-panel="storage"] pre');
        if (table) table.textContent = detail().join('\n');
      }
      return;
    }
    members[j.slot] = j.id;
    disk(j.id).stale = false;
    data.job = null;
    changed(`recovery complete on bay ${j.id}`);
    L.emit('rebuilt', { online: j.online });
  });
  function mdstat() {
    const list = bays.filter(id => !disk(id).detached).map(id => {
      const index = data.job?.id === id ? data.job.slot : members.indexOf(id);
      const flag = disk(id).failed || (disk(id).stale && data.job?.id !== id) ? '(F)' : index < 0 ? '(S)' : '';
      return `nvme${id}n1[${id}]${flag}`;
    });
    const lines = ['Personalities : [raid5]', `md0 : ${count() < 3 ? 'inactive' : 'active'} raid5 ${list.join(' ')}`,
      `      ${blocks * 3} blocks super 1.2 level 5, 512k chunk, algorithm 2 [4/${count()}] [${members.map(id => current(id) ? 'U' : '_').join('')}]`];
    if (data.job) lines.push('      recovery = ' + percent() + '% (' + Math.floor(blocks * data.job.progress) + '/' + blocks + ')' +
      (!running() || count() < 3 ? ' paused' : ''));
    return [...lines, '', 'unused devices: <none>'];
  }
  function detail() {
    const lines = ['/dev/md0:', '    Raid Level : raid5', '    Array Size : ' + blocks * 3 + ' KiB',
      '  Raid Devices : 4', '         State : ' + state(), 'Active Devices : ' + count(),
      ' Spare Devices : ' + bays.filter(id => role(id) === 'spare').length];
    if (data.job) lines.push('Rebuild Status : ' + progressText());
    lines.push('', 'Slot  State         Device');
    for (const id of bays) {
      const slot = data.job?.id === id ? data.job.slot : members.indexOf(id);
      lines.push(`${slot < 0 ? '-' : slot}     ${role(id).padEnd(14)}${device(id)}`);
    }
    if (members.includes(null)) lines.push(`${members.indexOf(null)}     removed`);
    return lines;
  }
  function manage(op, id) {
    const d = disk(id);
    const slot = members.indexOf(id);
    if (op === 'add' && d.detached && !absent(id) && slot >= 0 && !d.stale && !d.failed) {
      d.detached = false;
      changed(`current member ${id} reattached`);
      return 'reattached ' + device(id);
    }
    if (!running()) return 'host not running';
    if (op === 'fail') {
      if (slot < 0 || !current(id) || count() !== 4) return 'cannot safely fail that device';
      d.stale = true;
      changed(`bay ${id} marked faulty`);
      return 'set ' + device(id) + ' faulty';
    }
    if (op === 'remove') {
      if (slot < 0 || !d.stale || data.job) return 'fail the member first or wait for recovery';
      members[slot] = null;
      changed(`removed bay ${id} from array`);
      return 'removed ' + device(id);
    }
    if (absent(id) || d.failed) return 'device missing or unhealthy';
    if (state() === 'clean' && slot < 0 && (d.detached || d.stale)) {
      d.detached = d.stale = false;
      changed(`bay ${id} assigned as spare`);
      return 'added spare ' + device(id);
    }
    if (state() !== 'degraded' || (slot >= 0 && current(id))) return 'no available recovery slot';
    const target = members.findIndex(id => !current(id));
    if (members[target] !== null) disk(members[target]).stale = true;
    d.detached = false;
    d.stale = true;
    data.job = { id, slot: target, progress: 0, online: true };
    changed(`recovering slot ${target} onto bay ${id}`);
    return 'added ' + device(id);
  }
  function mdadm(args) {
    const a = args.filter(x => x !== '--manage');
    if (a.length === 2 && a.includes('/dev/md0') && (a.includes('--detail') || a.includes('-D'))) return detail();
    if (a.length === 2 && a.includes('--detail') && a.includes('--scan')) return ['ARRAY /dev/md0 level=raid5 num-devices=4'];
    const op = new Map([['--fail', 'fail'], ['-f', 'fail'], ['--remove', 'remove'], ['-r', 'remove'],
      ['--add', 'add'], ['--re-add', 'add'], ['-a', 'add']]).get(a[1]);
    if (a.length !== 3 || a[0] !== '/dev/md0' || !op) return ['mdadm --detail /dev/md0', 'mdadm /dev/md0 --fail|--remove|--add /dev/nvmeNn1'];
    const id = bays.find(id => device(id) === a[2]);
    return ['mdadm: ' + (id === undefined ? 'unknown device' : manage(op, id))];
  }
  L.raid = { state, bootable: () => count() >= 3, factor, drive, mdadm, mdstat };

  let selected = null;
  L.panel('storage', 'Storage', root => {
    const status = state();
    root.append(L.el('h3', `md0 · RAID 5 · ${status}`, status === 'clean' ? 'lab-ok' : 'lab-warn'),
      L.el('p', `${count()}/4 in sync · ${Math.round(factor() * 100)}% IOPS · replicated boot metadata`));
    if (data.job) {
      const progress = L.el('p', progressText());
      progress.dataset.recovery = '';
      root.append(progress);
    }
    const help = {
      clean: 'Standby spares are assigned manually. Simulate a media fault or pull a member to practice recovery.',
      degraded: 'No redundancy. Reinsert a current member or rebuild onto a healthy disk. Replace failed media in the removed carrier.',
      rebuilding: 'Keep all source drives connected. Host load slows recovery; stopping the host pauses it.',
      failed: 'Volume offline. Return the last in-sync disk first. Do not replace it. Stale copies cannot restore quorum.'
    };
    root.append(L.el('p', help[status] + (!running() ? ' Start the host for SMART and reconstruction.' : '')));
    for (const id of bays) {
      const d = disk(id);
      const info = drive(id);
      const out = absent(id);
      const member = members.includes(id);
      const card = L.el('section', '', 'lab-card');
      const row = L.el('div', '', 'lab-row');
      const label = d.detached ? (out ? 'out' : 'offline') + ' · ' +
        (d.failed ? 'faulty' : d.stale ? 'stale' : member ? 'in sync' : 'spare') : role(id);
      card.append(L.el('h4', `Bay ${id} · ${label}`, d.failed || d.stale || out ? 'lab-warn' : ''),
        L.el('p', info.serial), row);
      row.append(L.button(out ? 'Insert' : 'Pull', () => L.part('disk', id)));
      if (out) {
        if ((!member || d.stale || count() >= 3) && (!d.generation || d.failed || d.stale || info.power_on_hours)) {
          row.append(L.button('Fit new SSD', () => replace(id)));
        }
      } else {
        if (running()) row.append(L.button('SMART', () => {
          selected = info.serial;
          L.emit('smart', { id, serial: info.serial });
          L.refresh();
        }));
        if (member && d.detached && !d.stale && !d.failed) {
          row.append(L.button('Reattach', () => manage('add', id)));
        } else if (running() && !d.failed && status === 'degraded' && (!member || !current(id))) {
          row.append(L.button('Rebuild here', () => manage('add', id)));
        } else if (running() && !member && status === 'clean' && (d.stale || d.detached) && !d.failed) {
          row.append(L.button('Assign spare', () => manage('add', id)));
        }
        if (running() && !d.failed && status === 'clean') row.append(L.button('Simulate failure', () => mediaFault(id)));
        if (running() && selected === info.serial) card.append(
          L.el('p', info.failed ? 'SMART FAILED · media error' : 'SMART PASSED', info.failed ? 'lab-warn' : 'lab-ok'),
          L.el('small', `${info.life}% life remaining · ${info.power_on_hours} h · ${info.unsafe_shutdowns} unsafe shutdowns`));
      }
      root.append(card);
    }
    root.append(L.el('h4', 'mdadm --detail /dev/md0'), L.el('pre', detail().join('\n')));
  });
})();
