(() => {
  'use strict';
  const L = window.lab;
  const kinds = {
    '.bash_history': 'hidden',
    '.bench.ini.old': 'backup',
    'mdadm.conf.bak': 'backup',
    '.handover': 'note'
  };
  let trace = null;

  function files() {
    if (!L.raid.bootable()) return {};
    const { board, cpu, dimm, bay } = L.hw;
    const spare = bay.find(drive => drive.bay === 5);
    const home = {
      '.bash_history': [
        'cat /proc/mdstat',
        'cat mdadm.conf.bak',
        'ls -la',
        'cat .handover',
        'cat .bench.ini.old',
        'tail .burn-in.log'
      ],
      'mdadm.conf.bak': [
        `# ${board.model} / commissioning copy, not live`,
        'DEVICE partitions',
        'ARRAY /dev/md0 level=raid5 num-devices=4',
        '# Members: bays 0 1 2 3',
        `# Spare: bay 5 / ${spare.serial}`,
        '# Match the service log to SMART before pulling a tray.',
        '# Shift notes moved to ~/.handover'
      ],
      '.handover': [
        'To the next admin:',
        '',
        'Bay 4 is a blank. It has passed every test we have run on it.',
        'The spare is one tray further over.',
        '',
        'If the fans stay up after you close the lid, check the bench profile.',
        'I renamed it .bench.ini.old. The board does not read the file.',
        'It reads the switches at power-on.'
      ],
      '.bench.ini.old': [
        `[${board.model} / engineering sample]`,
        `sockets = ${cpu.n} x ${cpu.short}`,
        `memory = ${dimm.slots} x ${dimm.size_gb} GB`,
        '',
        '[cold start]',
        'ac_good = A+B',
        'cover = open',
        'riser_2 = absent',
        '',
        '; Remove the empty riser with power off.',
        '; Close the lid after start. Stop to clear the latch.',
        'capture = ~/.burn-in.log'
      ]
    };
    if (trace) home['.burn-in.log'] = [
      `${board.model} ES / peak hold since power-on`,
      `Samples: ${trace.count}`,
      ...(trace.count ? [`CPU: ${trace.temp} C`, `Fan: ${trace.rpm} rpm`, `Power: ${trace.watts} W`] : ['Waiting for first sample'])
    ];
    return home;
  }

  function read(name) {
    const home = files();
    if (!Object.hasOwn(home, name)) return [];
    if (kinds[name]) L.emit('discovery', { kind: kinds[name] });
    return home[name];
  }

  L.on('power', ({ on }) => {
    trace = null;
    if (!on) return;
    const h = L.host();
    if (h?.lid && h.missing.riser.includes(2) && L.ac(h) === 2) {
      trace = { count: 0, temp: 0, rpm: 0, watts: 0 };
      L.emit('discovery', { kind: 'sample', message: 'Engineering sample: peak capture armed' });
    }
  });
  L.on('tick', ({ host }) => {
    if (!trace || !host.powered) return;
    trace.count++;
    trace.temp = Math.max(trace.temp, Math.round(L.machine.temp(host)));
    trace.rpm = Math.max(trace.rpm, Math.round(host.rpm));
    trace.watts = Math.max(trace.watts, Math.round(host.watts));
  });

  const messages = [
    'MFG 2B: Memory training. Attendance is mandatory.',
    'MFG 96: Empty slots left available for future expenses.',
    'MFG A0: Drive numbering starts at zero. Again.'
  ];
  function post() {
    const line = messages[Math.floor(Math.random() * 36)];
    if (!line) return '';
    L.emit('rare-post', { message: line });
    return line;
  }
  L.discoveries = { files, read, post, sample: () => !!trace };

})();
