  const topProcesses = [
    [843, 'postgres', 'postgres', 0.41, 24576],
    [718, 'root', 'containerd', 0.24, 85236],
    [927, 'www-data', 'nginx', 0.18, 18840],
    [566, 'root', 'kworker/0:1', 0.09, 0],
    [381, 'root', 'systemd-journal', 0.04, 34688],
    [615, 'root', 'sshd', 0.02, 8128],
    [1, 'root', 'systemd', 0.01, 12432],
    [2, 'root', 'kthreadd', 0, 0],
    [3, 'root', 'pool_workqueue_release', 0, 0],
    [4, 'root', 'kworker/R-rcu_g', 0, 0],
    [5, 'root', 'kworker/R-rcu_p', 0, 0],
    [7, 'root', 'kworker/R-slub_', 0, 0],
    [9, 'root', 'kworker/R-mm_pe', 0, 0],
    [12, 'root', 'rcu_tasks_kthread', 0, 0],
    [13, 'root', 'rcu_tasks_rude_kthread', 0, 0],
    [14, 'root', 'rcu_tasks_trace_kthread', 0, 0],
    [15, 'root', 'ksoftirqd/0', 0, 0],
    [16, 'root', 'rcu_preempt', 0, 0],
    [17, 'root', 'migration/0', 0, 0],
  ];

  function topSample(up) {
    const ctx = { HW, nv: nvBag() };
    const cpu = metric('cpu').v;
    const mem = fsMemory(ctx);
    const load = fsLoad(ctx);
    const rows = topProcesses.map(([pid, user, name, share, res]) => ({
      pid, user, name, res, cpu: cpu * (1 - thermal.load) * share, seconds: up * share * 0.4, state: 'S',
    }));
    for (const shell of shells) {
      const pid = load.last - 6 + shell.slot * 2;
      rows.push({ pid: pid - 1, user: 'root', name: 'bash', res: 5184, cpu: 0, seconds: 0, state: 'S' });
      if (shell.stress) {
        const share = thermal.load * shell.stress.workers / thermal.workers;
        rows.push({ pid, user: 'root', name: 'stress-ng', res: 3640, cpu: cpu * share,
                    seconds: (up - shell.stress.start) * share, state: 'R' });
      } else if (!shell.monitor.hidden) {
        rows.push({ pid, user: 'root', name: 'top', res: 4308, cpu: 0.5,
                    seconds: (up - shell.topStart) * 0.005, state: 'R' });
      }
    }
    rows.sort((a, b) => b.cpu - a.cpu || a.pid - b.pid);
    return { cpu, mem, load, rows };
  }

  function renderTop(monitor, { cpu, mem, load, rows }, uptime) {
    const width = monitor.clientWidth;
    const narrow = width < 500;
    const wide = width >= 735;
    const pad = (v, length = 2) => String(v).padStart(length, '0');
    const gb = kb => (kb / 1048576).toFixed(1);
    const { totalKB, freeKB, buffKB, cacheKB } = mem;
    const used = totalKB - freeKB - buffKB - cacheKB;
    const clock = width < 400 ? '' : new Date().toTimeString().slice(0, 8) + ' ';
    const users = shells.length + (shells.length === 1 ? ' user' : ' users');
    const loadLabel = width < 540 ? ' load: ' : ', ' + users + ', load average: ';
    const running = Math.max(load.running, rows.filter(p => p.state === 'R').length);
    const tasks = Math.max(load.total, rows.length);
    const [summary, header, list] = monitor.children;
    summary.textContent = [
      'top - ' + clock + 'up ' + uptime + loadLabel + load.averages.join(', '),
      'Tasks: ' + tasks + ' total, ' + running + ' running, ' + (tasks - running) + ' sleeping' + (narrow ? '' : ', 0 stopped, 0 zombie'),
      '%Cpu(s): ' + (cpu * 0.8).toFixed(1) + ' us, ' + (cpu * 0.2).toFixed(1) + ' sy, ' + (narrow ? '' : '0.0 ni, ') +
        (100 - cpu).toFixed(1) + ' id' + (wide ? ', 0.0 wa, 0.0 hi, 0.0 si, 0.0 st' : ''),
      'GiB Mem: ' + gb(totalKB) + ' total, ' + gb(freeKB) + ' free, ' + gb(used) + ' used' +
        (narrow ? '' : ', ' + gb(buffKB + cacheKB) + ' buff/cache'),
      'GiB Swap: 0.0 total, 0.0 free, 0.0 used' + (narrow ? '' : '. ' + gb(freeKB + cacheKB) + ' avail Mem'),
    ].join('\n');
    const field = (value, length) => String(value).padStart(length);
    const columns = (pid, user, extra, state, cpu, memory, time, name) =>
      field(pid, 5) + ' ' + user.padEnd(8) + (narrow ? '' : extra) + ' ' + state + ' ' +
      field(cpu, 4) + ' ' + field(memory, 4) + ' ' + field(time, 8) + ' ' + name;
    const extraHeader = wide ? ' PR NI   VIRT   RES   SHR' : ' PR NI   RES';
    header.textContent = columns('PID', 'USER', extraHeader, 'S', '%CPU', '%MEM', 'TIME+', 'COMMAND');
    list.textContent = rows.map(p => {
      const ticks = Math.floor(p.seconds * 100);
      const minutes = Math.floor(ticks / 6000);
      const time = minutes >= 100 ? Math.floor(minutes / 60) + 'h' + pad(minutes % 60) + 'm'
        : minutes + ':' + pad(Math.floor(ticks / 100) % 60) + '.' + pad(ticks % 100);
      const memory = totalKB ? p.res * 100 / totalKB : 0;
      const extra = ' 20  0' + (wide ? field(p.res * 4, 7) + field(p.res, 6) + field(Math.floor(p.res / 4), 6) : field(p.res, 6));
      const length = narrow ? 9 : wide ? 15 : 13;
      const name = p.name.length > length ? p.name.slice(0, length - 1) + '+' : p.name;
      return columns(p.pid, p.user, extra, p.state, p.cpu.toFixed(1), memory.toFixed(1), time, name);
    }).join('\n');
  }

  function closeTop(shell) {
    const focused = document.activeElement === shell.monitor;
    shell.monitor.hidden = true;
    shell.log.scrollTop = shell.log.scrollHeight;
    if (focused) focusTerminal();
  }

  cmd({
    name: 'top', group: 'СОСТОЯНИЕ', brief: 'Show live processes and system load', sink: true, needs: 'power',
    help: ['Press q, Esc or Ctrl+C to return to the shell.'],
    run: function () {
      activeShell.topStart = upSeconds();
      activeShell.monitor.hidden = false;
      activeShell.monitor.scrollTop = 0;
      tick();
      focusTerminal();
      return [];
    },
  });
