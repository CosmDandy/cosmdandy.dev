  // ── Terminal: the shell core ───────────────────────────────────────────
  // There used to be a staircase of cases on command names here. It worked,
  // but the command names existed only as switch labels and as text in the
  // help — so there was nothing to complete by Tab with and nothing to
  // assemble help out of, and the help drifted from reality silently.
  //
  // Now a command declares itself: name, group, a short help line,
  // candidates for completion and a function. The function RETURNS lines
  // instead of printing them — otherwise there is no pipeline: grep has to
  // get what the previous stage returned, not read someone else's output
  // out of the log.

  const CMDS = new Map();

  function cmd(spec) {
    // The order the parts are spliced in sets the order of registration,
    // and mixed-up markers would silently overwrite commands. Better it
    // falls over loudly.
    if (CMDS.has(spec.name)) throw new Error('команда уже объявлена: ' + spec.name);
    CMDS.set(spec.name, spec);
    (spec.alias || []).forEach(function (a) {
      CMDS.set(a, Object.assign({}, spec, { alias_of: spec.name }));
    });
  }

  // The firmware settings are declared by the screen (parts/screen.js), and
  // that runs further down the file. By the first keypress there is no point
  // waiting for it any more, but if the screen was not spliced in at all the
  // commands still have to work, just without settings. Hence the try:
  // touching an undeclared variable throws.
  function nvBag() {
    try { return nv; } catch (e) { return {}; }
  }

  const home = '/home/cosmdandy';

  // ── Parsing the line ───────────────────────────────────────────────────
  // It used to be: split on spaces and everything down to lower case — that
  // is, exactly two words, and the path /Proc turned into /proc. Now case is
  // kept: paths and grep patterns are sensitive to it. Only the command name
  // is lowercased, when it is looked up in the registry.

  function lex(raw) {
    const stages = [];
    let argv = [];
    let token = '';
    let quote = '';
    let has = false;

    function push() {
      if (has) { argv.push(token); token = ''; has = false; }
    }

    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (quote) {
        if (ch === quote) quote = ''; else { token += ch; has = true; }
      } else if (ch === '"' || ch === "'") {
        quote = ch; has = true;
      } else if (ch === ' ' || ch === '\t') {
        push();
      } else if (ch === '|') {
        push();
        stages.push(argv);
        argv = [];
      } else {
        token += ch; has = true;
      }
    }
    push();
    stages.push(argv);
    return stages.filter(function (s) { return s.length; });
  }

  // ── History ────────────────────────────────────────────────────────────
  // `!!` — the previous line, `!7` — the seventh, `!se` — the last one on
  // "se". What it expands to is echoed and goes into the history already
  // expanded: that is how bash behaves, and that way it is clear what
  // exactly ran.
  function expand(raw) {
    const { history } = activeShell;
    const s = raw.trim();
    if (s[0] !== '!' || !s.length) return raw;
    const rest = s.slice(1);
    if (rest === '!') return history[history.length - 1] || '';
    if (/^\d+$/.test(rest)) return history[Number(rest) - 1] || '';
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].indexOf(rest) === 0) return history[i];
    }
    return '';
  }

  // ── Execution ──────────────────────────────────────────────────────────

  function found(name) {
    return CMDS.get(String(name).toLowerCase());
  }

  function runStage(argv, stdin) {
    const spec = found(argv[0]);
    if (!spec) {
      const near = suggest(argv[0]);
      return [{ t: 'неизвестная команда: ' + argv[0] + (near ? ' · может быть ' + near + '?' : ''), c: 'err' }];
    }
    if (spec.sink && stdin) {
      return [{ t: spec.name + ': экранная команда не читается по конвейеру', c: 'err' }];
    }
    if (spec.needs === 'power' && !state.powered) {
      return [{ t: spec.name + ': машина выключена · power on', c: 'warn' }];
    }
    if (L.hung() && (spec.needs === 'power' || ['nvme', 'lscpu', 'lspci', 'uptime'].includes(spec.name))) {
      return [{ t: 'Host halted · check SEL and cycle power', c: 'err' }];
    }
    const out = spec.run({
      argv: argv,
      args: argv.slice(1),
      stdin: stdin || null,
      cwd: activeShell.cwd,
      setCwd: function (p) {
        activeShell.cwd = p;
        activeShell.terminal.querySelector('.ps1 span').textContent = p === home ? '~' : p;
      },
      nv: nvBag(),
      HW: HW,
      rig: rig,
      chassis: chassis,
      line: line,
    });
    return out || [];
  }

  // A similar command to suggest on a typo: we count the common prefix, that
  // is enough — the list is short, and Levenshtein distance is overkill here.
  function suggest(word) {
    const w = String(word).toLowerCase();
    let best = '';
    let score = 0;
    CMDS.forEach(function (spec, name) {
      let i = 0;
      while (i < w.length && i < name.length && w[i] === name[i]) i++;
      if (i > score) { score = i; best = name; }
    });
    return score >= 2 ? best : '';
  }

  function exec(raw, record = false) {
    const { history, log } = activeShell;
    const expanded = expand(raw);
    if (record && history.at(-1) !== raw) history.push(raw);
    if (expanded !== raw.trim() && expanded) line('$ ' + expanded, 'muted');
    else line('$ ' + raw.trim(), 'muted');
    const text = expanded || raw;
    if (!text.trim()) return [];

    if (/[<>]|&&/.test(text)) {
      line('перенаправление не поддерживается: файловая система только на чтение', 'err');
      return [];
    }

    const stages = lex(text);
    let out = null;
    for (let i = 0; i < stages.length; i++) out = runStage(stages[i], out);
    // Экран бережёт последняя стадия, а не источник. `/proc/cpuinfo` — это без
    // малого восемь тысяч строк, и напечатать их целиком значит стереть всё,
    // что было в терминале до. Резать его в самом файле нельзя: конвейер
    // обязан видеть весь файл, иначе `grep | wc` соврёт. Поэтому обрезается
    // именно вывод, и ровно тогда, когда он идёт на экран.
    const ЭКРАН = 60;
    let печать = out || [];
    if (печать.length > ЭКРАН) {
      const скрыто = печать.length - ЭКРАН;
      печать = печать.slice(0, ЭКРАН).concat([
        { t: '', c: '' },
        { t: '… ещё ' + скрыто + ' строк · целиком — по конвейеру, '
             + 'например ' + text.split('|')[0].trim() + ' | wc', c: 'muted' },
      ]);
    }
    печать.forEach(function (row) { line(row.t, row.c || '', log); });
    return out || [];
  }

  // ── Help is assembled from the registry ────────────────────────────────
  // As long as the command list lay in a separate array, it drifted from the
  // switch itself: a command was there and the line about it was not, and
  // the other way round.
  cmd({
    name: 'help',
    group: 'ОБОЛОЧКА',
    brief: 'этот список; help <команда> — подробно',
    usage: 'help [команда]',
    complete: function (argv, i) { return i === 1 ? names() : []; },
    run: function (ctx) {
      const one = ctx.args[0] && found(ctx.args[0]);
      if (one) {
        return [{ t: one.usage || one.name, c: 'ok' },
                { t: '  ' + one.brief, c: 'muted' }]
          .concat(one.help ? one.help.map(function (h) { return { t: '  ' + h, c: 'muted' }; }) : []);
      }
      const groups = new Map();
      CMDS.forEach(function (spec, name) {
        if (spec.alias_of) return;
        const g = spec.group || 'ПРОЧЕЕ';
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push({ name: name, brief: spec.brief });
      });
      const out = [];
      groups.forEach(function (list, g) {
        out.push({ t: g, c: 'ok' });
        list.forEach(function (c) {
          out.push({ t: '  ' + c.name + ' '.repeat(Math.max(1, 18 - c.name.length)) + '— ' + c.brief, c: 'muted' });
        });
      });
      out.push({ t: 'Tab дополняет · ↑↓ история · !! повтор · Ctrl+C сброс', c: 'muted' });
      return out;
    },
  });

  cmd({
    name: 'term', group: 'ОБОЛОЧКА', brief: 'Open another terminal (up to 3)',
    sink: true, run: openTerminal,
  });

  cmd({
    name: 'exit', group: 'ОБОЛОЧКА', brief: 'Close this terminal; the last one leaves service mode',
    sink: true, run: exitTerminal,
  });

  cmd({
    name: 'clear', group: 'ОБОЛОЧКА', brief: 'очистить лог', usage: 'clear',
    run: function () { activeShell.log.replaceChildren(); return []; },
  });

  cmd({
    name: 'history', group: 'ОБОЛОЧКА', brief: 'что уже набирали', usage: 'history',
    run: function () {
      return activeShell.history.map(function (h, i) { return { t: String(i + 1).padStart(4) + '  ' + h, c: 'muted' }; });
    },
  });

  function names() {
    const out = [];
    CMDS.forEach(function (spec, name) { if (!spec.alias_of) out.push(name); });
    return out.sort();
  }

  // ── Completion ─────────────────────────────────────────────────────────
  // We take the candidates from the command itself: it alone knows what
  // stands in place of its argument — paths, flags or link names.
  function complete(text) {
    const stages = lex(text);
    const argv = stages.length ? stages[stages.length - 1] : [];
    const tail = text.endsWith(' ') ? '' : (argv[argv.length - 1] || '');
    const i = text.endsWith(' ') ? argv.length : argv.length - 1;
    let list = [];
    if (i <= 0) {
      list = names();
    } else {
      const spec = found(argv[0]);
      if (spec && spec.complete) list = spec.complete(argv, i) || [];
    }
    return list.filter(function (c) { return c.indexOf(tail) === 0 && c !== tail; });
  }

  // What to draw on in grey: first the completion candidate, if there is
  // only one or they all share a prefix; if there are no candidates — the
  // last command from the history that starts this way, as in fish.
  function ghostFor(text) {
    const { history } = activeShell;
    if (!text) return '';
    const cand = complete(text);
    if (cand.length) {
      const tailStart = text.length - (text.split(/\s+/).pop() || '').length;
      let common = cand[0];
      for (let k = 1; k < cand.length; k++) {
        let j = 0;
        while (j < common.length && j < cand[k].length && common[j] === cand[k][j]) j++;
        common = common.slice(0, j);
      }
      const typed = text.slice(tailStart);
      if (common.length > typed.length) return common.slice(typed.length);
      return '';
    }
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].indexOf(text) === 0) return history[i].slice(text.length);
    }
    return '';
  }

  // ── The input field ────────────────────────────────────────────────────
  const terminalSlots = [1, 2, 3];
  const shells = [];
  const terminalTemplate = document.getElementById('terminal');
  const launcherTemplate = document.getElementById('dock-terminal');
  const serviceTools = terminalTemplate.parentElement;
  const terminalTabs = document.createElement('div');
  terminalTabs.className = 'terminal-tabs';
  terminalTabs.setAttribute('role', 'group');
  terminalTabs.setAttribute('aria-label', 'Terminals');
  let terminalMaximized = false;
  terminalTemplate.remove();
  launcherTemplate.remove();
  let activeShell;
  let gesture;

  const bounded = (n, min, max) => Math.max(min, Math.min(n, max));
  const minWidth = 360;
  const minHeight = 178;
  const dockSpace = 64;
  const margin = 8;

  function createTerminal(slot, frame) {
    const terminal = terminalTemplate.cloneNode(true);
    const button = launcherTemplate.cloneNode(true);
    if (slot !== 1) {
      for (const el of [button, terminal, ...terminal.querySelectorAll('[id]')]) el.id += '-' + slot;
      button.setAttribute('aria-controls', terminal.id);
    }
    const shell = {
      slot, terminal, button, frame, history: [], cwd: home,
      log: terminal.querySelector('.console-log'),
      prompt: terminal.querySelector('input'),
      ghost: terminal.querySelector('.ghost-rest'),
      monitor: terminal.querySelector('.terminal-top'),
      uptime: terminal.querySelector('.con-up span'),
      maxButton: terminal.querySelector('.terminal-max'),
    };
    const next = shells.filter(s => s.slot > slot).sort((a, b) => a.slot - b.slot)[0];
    terminalTabs.insertBefore(button, next ? next.button : null);
    serviceTools.appendChild(terminal);
    shells.push(shell);
    bindTerminal(shell);
    bindPrompt(shell);
    raiseTerminal(shell);
    return shell;
  }

  function syncTerminals() {
    const multiple = shells.length > 1;
    const revision = rig.classList.contains('archive') ? 'Archive · ' + revs[revPos].sha : '';
    const tabbed = terminalMaximized && multiple;
    const anchor = tabbed ? activeShell.terminal.querySelector('.con-spec') : historyButton;
    if (terminalTabs.parentNode !== anchor.parentNode) anchor.before(terminalTabs);
    serviceTools.classList.toggle('multiple', multiple);
    shells.forEach(function (shell, i) {
      const { terminal, button, slot } = shell;
      const label = multiple ? 'Terminal ' + slot : 'Terminal';
      const current = shell === activeShell && !terminal.hidden;
      const maximized = current && terminalMaximized;
      terminal.classList.toggle('maximized', maximized);
      shell.maxButton.title = maximized ? 'Restore' : 'Maximize';
      shell.maxButton.setAttribute('aria-label', shell.maxButton.title + ' terminal');
      terminal.setAttribute('aria-label', label);
      terminal.querySelector('.con-spec').textContent = (multiple && !tabbed ? label + ' · ' : '') + specLine.textContent;
      terminal.querySelector('.con-rev').textContent = revision;
      terminal.querySelector('.terminal-new').disabled = mainsDown || shells.length === terminalSlots.length;
      terminal.style.setProperty('--stack', 12 + i);
      terminal.classList.toggle('active', current);
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-current', String(current));
      button.setAttribute('aria-expanded', String(!terminal.hidden));
      button.dataset.number = multiple ? slot : '';
    });
  }

  function raiseTerminal(shell) {
    if (activeShell === shell) return;
    shells.splice(shells.indexOf(shell), 1);
    shells.push(shell);
    activeShell = shell;
    syncTerminals();
  }

  function focusTerminal() {
    const { monitor, prompt } = activeShell;
    (monitor.hidden ? prompt : monitor).focus({ preventScroll: true });
  }

  function showTerminal(shell) {
    shell.terminal.hidden = false;
    if (activeShell === shell) syncTerminals(); else raiseTerminal(shell);
    fitTerminal(shell);
    tick();
    focusTerminal();
  }

  function openTerminal() {
    const slot = terminalSlots.find(n => !shells.some(s => s.slot === n));
    if (!slot) return [{ t: 'term: limit of 3 terminals reached', c: 'warn' }];
    const { x, y, width, height } = terminalBounds(activeShell);
    showTerminal(createTerminal(slot, { x: x - 40, y: y + 44, width, height }));
    return [];
  }

  function removeTerminal(shell) {
    shells.splice(shells.indexOf(shell), 1);
    shell.terminal.remove();
    shell.button.remove();
    activeShell = null;
    gesture = null;
  }

  function exitTerminal() {
    if (activeShell.stress) {
      stopStress(activeShell, 'session closed');
      tick();
    }
    if (shells.length === 1) {
      activeShell.ended = true;
      svcOn(false);
    } else {
      removeTerminal(activeShell);
      showTerminal(shells.findLast(s => !s.terminal.hidden) || shells.at(-1));
    }
    return [];
  }

  function startTerminals() {
    if (activeShell.ended) {
      removeTerminal(activeShell);
      createTerminal(1, state.terminal);
    }
    maximizeTerminal(false);
    shells.forEach(fitTerminal);
    showTerminal(activeShell);
  }

  function placeTerminal(terminal, frame) {
    const { x, y, width, height } = frame;
    Object.assign(terminal.style, {
      left: x + 'px', top: y + 'px', width: width + 'px', height: height + 'px'
    });
  }

  function terminalBounds({ frame }) {
    const saved = frame && [frame.x, frame.y, frame.width, frame.height].every(Number.isFinite);
    const width = Math.min(innerWidth - dockSpace - margin,
      saved ? Math.max(frame.width, minWidth) : bounded(Math.round(innerWidth * 0.37), 420, 640));
    const bounds = stage.getBoundingClientRect();
    const height = Math.min(innerHeight - margin * 2,
      saved ? Math.max(frame.height, minHeight) : bounded(Math.round(bounds.height * 0.57), 210, 420));
    const x = bounded(saved ? frame.x : innerWidth - width - 24, dockSpace, innerWidth - width - margin);
    const y = bounded(saved ? frame.y : Math.round(bounds.top), margin, innerHeight - height - margin);
    return { x, y, width, height };
  }

  function fitTerminal(shell) {
    if (shell.terminal.hidden) return;
    const frame = terminalBounds(shell);
    for (const port of locators.keys()) {
      const { left, right, top, bottom } = port.getBoundingClientRect();
      if (frame.x >= right || frame.x + frame.width <= left || frame.y >= bottom || frame.y + frame.height <= top) continue;
      frame.width = Math.min(frame.width, left - dockSpace - margin);
      frame.x = left - frame.width - margin;
    }
    placeTerminal(shell.terminal, frame);
  }

  function maximizeTerminal(on) {
    if (on === terminalMaximized) return;
    gesture = null;
    terminalMaximized = on;
    syncTerminals();
    activeShell.log.scrollTop = activeShell.log.scrollHeight;
    tick();
  }

  window.addEventListener('resize', function () {
    gesture = null;
    if (rig.classList.contains('service') && !rig.classList.contains('zoom')) shells.forEach(fitTerminal);
  });

  function bindTerminal(shell) {
    const { terminal, button, maxButton, monitor } = shell;
    button.addEventListener('click', () => showTerminal(shell));
    terminal.addEventListener('focusin', () => raiseTerminal(shell));
    terminal.querySelector('.terminal-new').addEventListener('click', openTerminal);
    terminal.querySelector('.terminal-min').addEventListener('click', function () {
      maximizeTerminal(false);
      terminal.hidden = true;
      const next = shells.findLast(s => !s.terminal.hidden);
      if (next) showTerminal(next);
      else {
        syncTerminals();
        button.focus();
      }
    });
    maxButton.addEventListener('click', function () {
      maximizeTerminal(!terminal.classList.contains('maximized'));
      focusTerminal();
    });
    terminal.querySelector('.terminal-title').addEventListener('dblclick', function (e) {
      if (!e.target.closest('button')) maxButton.click();
    });
    monitor.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' || e.key.toLowerCase() === 'q' || (e.ctrlKey && e.key.toLowerCase() === 'c')) {
        e.preventDefault();
        closeTop(shell);
      }
    });

    terminal.addEventListener('pointerdown', function (e) {
      raiseTerminal(shell);
      if (e.button !== 0 || !e.isPrimary || terminal.classList.contains('maximized')) return;
      const handle = e.target.closest('.terminal-title, [data-edge]');
      if (!handle || e.target.closest('button')) return;
      e.preventDefault();
      focusTerminal();
      handle.setPointerCapture(e.pointerId);
      gesture = { id: e.pointerId, edge: handle.dataset.edge, start: terminal.getBoundingClientRect(),
                  x: e.clientX, y: e.clientY };
    });
    terminal.addEventListener('pointermove', function (e) {
      if (!gesture || gesture.id !== e.pointerId) return;
      const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
      if (!gesture.frame && !dx && !dy) return;
      const { edge, start } = gesture;
      let { left, top, right, bottom } = start;
      if (!edge) {
        left = bounded(left + dx, dockSpace, innerWidth - start.width - margin);
        top = bounded(top + dy, margin, innerHeight - start.height - margin);
        right = left + start.width;
        bottom = top + start.height;
      } else {
        if (edge.includes('w')) left = bounded(left + dx, dockSpace, right - minWidth);
        if (edge.includes('n')) top = bounded(top + dy, margin, bottom - minHeight);
        if (edge.includes('e')) right = bounded(right + dx, left + minWidth, innerWidth - margin);
        if (edge.includes('s')) bottom = bounded(bottom + dy, Math.min(top + minHeight, innerHeight - margin), innerHeight - margin);
      }
      gesture.frame = { x: left, y: top, width: right - left, height: bottom - top };
      placeTerminal(terminal, gesture.frame);
    });
    terminal.addEventListener('pointerup', function (e) {
      if (!gesture || gesture.id !== e.pointerId) return;
      if (gesture.frame) {
        shell.frame = gesture.frame;
        if (shell.slot === 1) {
          state.terminal = shell.frame;
          save();
        }
      }
      gesture = null;
    });
    terminal.addEventListener('lostpointercapture', function (e) {
      if (gesture && gesture.id === e.pointerId) {
        gesture = null;
        fitTerminal(shell);
      }
    });
  }

  // Курсор всегда возвращается в строку. Гость щёлкает по узлу, по
  // переключателю, по кнопке панели — и после каждого такого действия фокус
  // оставался на нажатом, а набрать команду было некуда, пока не ткнёшь в
  // строку отдельно. Возвращаем его сами.
  //
  // Только когда консоли есть куда возвращать: вне сервисного режима строки
  // нет вовсе, в лупе она спрятана, а под поднятым экраном машины ввод и так
  // запрещён. И не отнимаем фокус у того, кому он нужен самому, — у ссылок и
  // у полей ввода.
  rig.addEventListener('click', function (e) {
    if (!rig.classList.contains('service') || rig.classList.contains('zoom')) return;
    if (screenOpen() || activeShell.terminal.hidden || e.target.closest('.timeline')) return;
    if (e.target.closest('button, input, textarea, a[href], [contenteditable], [data-edge]')) return;
    if (!window.getSelection().isCollapsed && activeShell.terminal.contains(e.target)) return;
    focusTerminal();
  });

  function renderStress({ row, end }) {
    const left = Math.max(0, Math.ceil((end - performance.now()) / 1000));
    row.textContent = [left + 's', 'CPU ' + metric('cpu').text, metric('power').text,
                       metric('temp').text, fanRpmNow(nvBag()) + ' RPM'].join(' · ');
  }

  function stopStress(shell, reason) {
    clearTimeout(shell.stress.timer);
    shell.stress = null;
    if (!labLoad && !shells.some(s => s.stress)) L.emit('load', { on: false });
    shell.prompt.readOnly = false;
    shell.prompt.placeholder = terminalTemplate.querySelector('input').placeholder;
    line('stress-ng: ' + reason, 'muted', shell.log);
  }

  const stressUsage = 'stress-ng --cpu 0 --timeout 20s';
  cmd({
    name: 'stress-ng', group: 'СОСТОЯНИЕ', brief: 'Simulate CPU load and watch cooling',
    usage: stressUsage, needs: 'power', sink: true,
    help: ['--cpu N: worker count (0 = all logical CPUs).',
           '--timeout Ns: 1–3600 seconds (default 20s).',
           'Ctrl+C stops this run. Use + to watch top or sensors in another terminal.'],
    complete: function (argv, i) {
      if (i % 2) return ['--cpu', '--timeout'].filter(flag => !argv.includes(flag));
      return argv[i - 1] === '--cpu' ? ['0'] : ['20s'];
    },
    run: function ({ args, nv }) {
      const shell = activeShell;
      if (shell.stress) return [{ t: 'stress-ng: already running here', c: 'warn' }];
      let workers, seconds;
      for (let i = 0; i < args.length; i += 2) {
        const value = args[i + 1];
        if (args[i] === '--cpu' && workers === undefined && /^\d+$/.test(value)) workers = Number(value);
        else if (args[i] === '--timeout' && seconds === undefined && /^\d+s?$/.test(value)) seconds = parseInt(value, 10);
        else return [{ t: 'Usage: ' + stressUsage, c: 'warn' }];
      }
      seconds ??= 20;
      const { threads } = cpuState(nv);
      if (!threads) return [{ t: 'stress-ng: no CPUs available', c: 'warn' }];
      if (workers === undefined || workers > threads || seconds < 1 || seconds > 3600) {
        return [{ t: 'Usage: ' + stressUsage + ' (0–' + threads + ' workers, 1–3600s)', c: 'warn' }];
      }
      workers ||= threads;
      line('stress-ng: simulating ' + workers + ' CPU workers for ' + seconds + 's', 'ok', shell.log);
      const row = line('', 'muted', shell.log);
      const timer = setTimeout(function () {
        stopStress(shell, 'completed in ' + seconds + 's');
        tick();
      }, seconds * 1000);
      shell.stress = { workers, timer, row, share: 0, cpuSeconds: 0, end: performance.now() + seconds * 1000 };
      shell.prompt.readOnly = true;
      shell.prompt.placeholder = 'Ctrl+C to stop';
      tick();
      shell.log.scrollTop = shell.log.scrollHeight;
      return [];
    },
  });

  function bindPrompt(shell) {
    const { terminal, prompt: promptInput, ghost: ghostRest, history, log } = shell;
    const ghostTyped = terminal.querySelector('.ghost-typed');
    let pos = 0;
    let draft = '';

    // The hint is drawn by a mirror under the field: an <input> never has two
    // colours. What was typed is transparent in the mirror — it is there only
    // to take up the width, and what shows is the continuation in a muted
    // tone.
    function paintGhost() {
      if (!ghostRest) return;
      const text = promptInput.value;
      const atEnd = promptInput.selectionStart === text.length;
      const rest = atEnd ? ghostFor(text) : '';
      ghostTyped.textContent = text;
      ghostRest.textContent = rest;
      ghostTyped.parentNode.style.transform = 'translateX(' + -promptInput.scrollLeft + 'px)';
    }

    function takeGhost() {
      if (!ghostRest || !ghostRest.textContent) return false;
      promptInput.value += ghostRest.textContent;
      paintGhost();
      return true;
    }

    terminal.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      if (shell.stress) return;
      const raw = promptInput.value.trim();
      promptInput.value = '';
      paintGhost();
      if (raw) exec(raw, true);
      pos = history.length;
      draft = '';
    });

    promptInput.addEventListener('input', paintGhost);
    promptInput.addEventListener('scroll', paintGhost);

    promptInput.addEventListener('keydown', function (e) {
      if (shell.stress) {
        if (e.ctrlKey && e.key.toLowerCase() === 'c') {
          e.preventDefault();
          stopStress(shell, '^C interrupted');
          tick();
        }
        return;
      }
      // We do not hang Ctrl+W: in a browser it closes the tab and cannot be
      // cancelled.
      if (e.ctrlKey && !e.altKey && !e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === 'c') {
          e.preventDefault();
          line('^C', 'muted');
          promptInput.value = ''; paintGhost();
          return;
        }
        if (k === 'l') { e.preventDefault(); log.innerHTML = ''; return; }
        if (k === 'u') { e.preventDefault(); promptInput.value = ''; paintGhost(); return; }
        if (k === 'a') { e.preventDefault(); promptInput.setSelectionRange(0, 0); paintGhost(); return; }
        if (k === 'e') {
          e.preventDefault();
          const end = promptInput.value.length;
          promptInput.setSelectionRange(end, end); paintGhost();
          return;
        }
        if (k === 'k') {
          e.preventDefault();
          promptInput.value = promptInput.value.slice(0, promptInput.selectionStart);
          paintGhost();
          return;
        }
      }

      if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();               // otherwise focus leaves for the link below
        if (takeGhost()) return;
        const cand = complete(promptInput.value);
        if (cand.length > 1) {
          line(cand.join('  '), 'muted');
        }
        return;
      }

      if (e.key === 'Escape') {
        if (ghostRest && ghostRest.textContent) { e.preventDefault(); ghostRest.textContent = ''; }
        return;
      }

      if (e.key === 'ArrowRight' || e.key === 'End') {
        if (promptInput.selectionStart === promptInput.value.length && takeGhost()) e.preventDefault();
        return;
      }

      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      if (!history.length) return;
      e.preventDefault();                       // otherwise the caret jumps to line start
      if (e.key === 'ArrowUp') {
        if (pos === history.length) draft = promptInput.value;
        pos = Math.max(0, pos - 1);
      } else {
        pos = Math.min(history.length, pos + 1);
      }
      promptInput.value = pos === history.length ? draft : history[pos];
      paintGhost();
      // caret to the end: otherwise it stays put and editing runs from the middle
      const end = promptInput.value.length;
      window.requestAnimationFrame(function () { promptInput.setSelectionRange(end, end); });
    });
  }

  createTerminal(1, state.terminal);

  // A handle for tests. The terminal cannot be tested through the input
  // field: the chromium build in the container drops the renderer on any
  // <input>, and the tooling strips the fields before the page is drawn.
  window.__rig = {
    exec: function (s) { return exec(s); },
    complete: complete,
    ghost: ghostFor,
    cwd: function () { return activeShell.cwd; },
    names: names,
  };
