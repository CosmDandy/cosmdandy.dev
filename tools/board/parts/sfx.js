  // ── Звук ───────────────────────────────────────────────────────────────
  const sound = window.rigSound;
  let ac, bus, noise, rotorLoop;

  function live() {
    const output = sound.desktop && sound.output;
    if (!output) return false;
    ac = output.context;
    bus = output;
    return true;
  }

  function fanBuffers() {
    if (!noise) {
      noise = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.5), ac.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (!rotorLoop && sound.bank) {
      const rate = sound.bank.sampleRate;
      const start = Math.round(4.5 * rate);
      const fade = Math.round(.04 * rate);
      const samples = sound.bank.getChannelData(0);
      rotorLoop = ac.createBuffer(1, Math.round(2.5 * rate) - fade, rate);
      const loop = rotorLoop.getChannelData(0);
      loop.set(samples.subarray(start + fade, start + fade + loop.length));
      for (let i = 0; i < fade; i++) {
        const j = loop.length - fade + i;
        const angle = i / fade * Math.PI / 2;
        loop[j] = loop[j] * Math.cos(angle) + samples[start + i] * Math.sin(angle);
      }
    }
  }

  let humDuck = null;
  function duckNode() {
    if (!humDuck) {
      humDuck = ac.createGain();
      humDuck.gain.value = 1;
      humDuck.connect(bus);
    }
    return humDuck;
  }

  function duck(t) {
    if (!humDuck) return;
    const p = humDuck.gain;
    p.cancelScheduledValues(t);
    p.setValueAtTime(p.value, t);
    p.linearRampToValueAtTime(0.62, t + 0.012);
    p.linearRampToValueAtTime(1, t + 0.09);
  }

  function cue(name, t, volume, speed, output) {
    if (name !== 'guide' && name !== 'withdraw' && name !== 'rail') duck(t);
    sound.cue(name, t, volume, speed, output);
  }

  const moving = new WeakMap();
  function movement(el) {
    const t = ac.currentTime;
    const previous = moving.get(el);
    if (previous) previous.gain.setTargetAtTime(0, t, 0.005);
    const output = ac.createGain();
    output.gain.value = rig.classList.contains('zoom') ? 1.15 : 1;
    output.connect(bus);
    moving.set(el, output);
    return (name, delay, volume, speed) => cue(name, t + delay, volume, speed, output);
  }

  function sfxLid(opening) {
    if (!live()) return;
    const play = movement(rig);
    if (reduced) {
      play(opening ? 'panel' : 'rattle', 0, 0.55);
      if (!opening) play('lever', 0.06, 0.45, 1.1);
    } else if (opening) {
      play('panel', 0, 0.46);
      play('rail', rig.matches('.assembly') ? 0.1 : 0.38, 0.18, 1.15);
      play('touch', rig.matches('.assembly') ? 0.38 : 0.68, 0.23, 1.08);
    } else {
      play('rail', 0.99, 0.18, 0.93);
      play('rattle', 1.54, 0.34);
      play('lever', 2.1, 0.45, 1.1);
    }
  }

  const VOICE = {
    click: function (t, v) { cue('button', t, 0.72 * v); },
    // Тот самый POST-beep: один короткий писк, когда машина пошла. Тихая
    // загрузка его глушит — за тем её в BIOS и включают.
    beep: function (t, v) {
      if (rig.classList.contains('nv-quiet')) return;
      sound.beep(t, v);
    },
  };

  // Единственная дверь наружу для разовых голосов. Контекст, которого ещё нет
  // или который стоит, — это не ошибка, а нормальное состояние до первого
  // жеста: молчим. Планировать в остановленный контекст нельзя, его часы
  // стоят, и всё запланированное вывалилось бы разом при возобновлении.
  function sfx(name, v) {
    if (!live()) return;
    const voice = VOICE[name];
    if (voice) voice(ac.currentTime + 0.002, v === undefined ? 1 : v);
  }

  // Разбор списка через запятую, у которого в скобках свои запятые:
  // `transform, filter` разложить легко, а `steps(1), linear(0 0%, 0.05 8%)` —
  // уже нет, и наивный split режет кривую пополам.
  function commas(text) {
    const out = [];
    let depth = 0;
    let from = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === ',' && !depth) { out.push(text.slice(from, i).trim()); from = i + 1; }
    }
    out.push(text.slice(from).trim());
    return out;
  }

  // В какой доле своего времени кривая доводит узел до места.
  //
  // Это не то же самое, что её длительность, и разница здесь не в мелочах. У
  // разъёма вентилятора кривая --press-snap выходит на единицу к тридцать
  // восьмому проценту, а идёт все шестьдесят два сотых секунды: остаток — это
  // осадка на месте, когда узел уже стоит. Звук, поставленный на конец
  // перехода, отставал от картинки на треть секунды, и слышно это было именно
  // так — «вставил, а щёлкнуло потом». У блока питания то же самое на двести
  // миллисекунд, у райзера почти ноль: его кривая доходит до единицы ровно в
  // конце — потому он один и звучал верно.
  //
  // Момент посадки — первая точка, в которой кривая добирается до цели.
  // Перелёт после неё есть у всех этих кривых, и он не ошибка, а отдача: узел
  // дошёл, стукнул и осел. Стучит он в первой точке, а не в последней.
  function arrival(ease) {
    const glide = /^cubic-bezier\(([\d.]+), 1, ([\d.]+), 1\)$/.exec(ease);
    if (glide) {
      const u = Math.cbrt(0.02), t = 1 - u;
      return 3 * u * t * (u * Number(glide[1]) + t * Number(glide[2])) + t ** 3;
    }
    const m = /^linear\((.*)\)$/.exec(ease || '');
    if (!m) return 1;   // cubic-bezier и прочие подходят к единице только в конце
    const stops = commas(m[1]);
    let last = 0, from = 0;
    for (let i = 0; i < stops.length; i++) {
      const part = stops[i].split(/\s+/);
      const v = parseFloat(part[0]);
      const at = part.length > 1 ? parseFloat(part[1]) / 100 : (i ? 1 : 0);
      if (v >= 1) return from + (at - from) * (1 - last) / (v - last);
      last = v;
      from = at;
    }
    return 1;
  }

  // Кривая, по которой едет именно это свойство. Браузер отдаёт оба списка
  // выровненными по длине, но выровненными по-своему: свойств может быть
  // больше, чем кривых, и тогда кривые повторяются по кругу.
  function easeOf(el, prop) {
    const cs = getComputedStyle(el);
    const props = commas(cs.transitionProperty);
    const eases = commas(cs.transitionTimingFunction);
    if (!eases.length) return '';
    let i = props.indexOf(prop);
    if (i < 0) i = props.indexOf('all');
    if (i < 0) i = 0;
    return eases[i % eases.length];
  }

  // Когда узел дойдёт до места — спрашиваем у самого узла. Классы к этому
  // моменту уже переставлены, но переходы браузер заводит только к следующему
  // кадру, поэтому раньше измерять нечего.
  //
  // Ходом узла считаем самое длинное из того, что на нём заведено, и берём момент
  // посадки именно у него: у вентилятора вместе с модулем перекрашиваются
  // лопасти, и по одной длительности победила бы перекраска.
  //
  // Бесконечные анимации пропускаем: внутри вентилятора крутится ротор, и его
  // длительность — Infinity.
  function travel(el) {
    let dur = 0;
    let seat = 0;
    el.getAnimations({ subtree: true }).forEach(function (a) {
      if (a.transitionProperty !== 'transform') return;
      const t = a.effect && a.effect.getComputedTiming();
      if (!t) return;
      const delay = (t.delay || 0) / 1000;
      const run = (t.activeDuration || 0) / 1000;
      const d = delay + run;
      if (!isFinite(d) || d <= 0 || d >= 4 || d <= dur) return;
      dur = d;
      const target = a.effect.target;
      seat = delay + run * (target ? arrival(easeOf(target, a.transitionProperty)) : 1);
    });
    return seat;
  }

  function memoryClips(play, at, speed) {
    play('tabA', at, 0.82, speed);
    play('tabB', at + 0.048, 0.78, speed * 0.97);
  }

  function sfxMove(el, dir) {
    if (!live()) return;
    const play = movement(el);
    const out = dir === 'out';
    if (dir === 'release') {
      play('release', 0, 0.49);
      return play('clip', reduced ? 0 : 0.13, 0.35, 0.93);
    }
    if (dir === 'latch') return play('latch', reduced ? 0 : 0.13, 0.76);
    if (el.matches('.cpu-slot')) {
      if (dir === 'open') return play('lever', 0, 0.22, 1.16);
      if (out) return play('touch', 0, 0.31, 0.85);
      const seat = reduced ? 0 : travel(el);
      play('lever', seat * 0.82, 0.21, 1.1);
      return play('stop', seat, 0.33, 1.14);
    }
    if (el.matches('.dimm')) {
      const snap = out ? 0.17 : travel(el.querySelector('.latch-r'));
      return memoryClips(play, reduced ? 0 : snap, out ? 1.04 : 0.94);
    }
    const seat = out || reduced ? 0 : travel(el);
    if (el.matches('.psu')) {
      if (out) {
        play('lever', 0, 0.62, 0.88);
        if (!reduced) play('rail', 0.095, 0.23, 1.2);
      } else {
        if (seat > 0.55) {
          play('rail', 0, 0.18, 1.26);
          play('touch', seat * 0.74, 0.24, 0.85);
        }
        play('stop', seat, 0.54);
        play('lever', seat + 0.055, 0.42, 0.96);
      }
    } else if (el.matches('.bay, .blank')) {
      const loaded = el.matches('.bay');
      if (out) {
        if (loaded) play('socket', 0, 0.28, 1.11);
        if (!reduced) play('withdraw', 0.37, loaded ? 0.25 : 0.18, 1.08);
      } else {
        if (seat > 0.6) {
          play('guide', 0, loaded ? 0.23 : 0.17, 1.07);
          play('touch', seat - 0.16, 0.18, 1.18);
        }
        play(loaded ? 'socket' : 'clip', seat, loaded ? 0.46 : 0.32);
      }
    } else if (el.matches('.fan')) {
      if (out) {
        play('clip', 0, 0.49, 1.13);
        play('socket', reduced ? 0 : 0.22, 0.29, 1.23);
      } else {
        play('socket', seat, 0.39, 1.1);
        play('clip', seat + 0.037, 0.43);
      }
    } else if (out) {
      play('release', 0, 0.6, 0.9);
    } else {
      play('socket', seat, 0.48);
      play('tabB', seat + 0.045, 0.62);
    }
  }

  // ── Гул машины ─────────────────────────────────────────────────────────
  // Поднимается, когда указатель заходит на машину, и стихает, когда уходит.
  // Гудит при этом ровно то, чему есть чем: голос собран из стены вентиляторов,
  // и живёт он ровно столько, сколько вертится хотя бы одна её крыльчатка. Нет
  // ни одной — выключили машину, вынули все модули, обесточили оба ввода — и
  // тишина; это и есть разница между «страницей со звуком» и машиной.
  let fan = null;
  const fanStage = chassis.closest('.stage');
  const fanModules = chassis.querySelectorAll('.fan');
  let fanPowered = null;
  let blastTimer;

  // Громкость гула одним числом на весь голос: баланс между рокотом, потоком и
  // тоном выставлен внутри графа, а это ручка «насколько машина далеко». Гул —
  // фон, а не событие: он звучит всё время, пока курсор на машине, и ошибка в
  // громкости здесь утомляет сильнее, чем где-либо ещё.
  const HUM_LEVEL = 0.65;
  const HUM_OUT = 0.42;

  // Сколько сейчас оборотов — спрашиваем у самой крыльчатки, а не у паспорта.
  // Период вращения задан на схеме и меняется от двух вещей: профиля питания в
  // BIOS (Efficiency растягивает его вчетверо) и вынутого вентилятора (тогда
  // остальные разгоняются). Обе перемены обязаны быть слышны — ради них весь
  // этот тон и заводился.
  // Номинальный период берётся из SPIN_NOM в screen.js: он читает его из
  // стилей, где период и задан. Литерал здесь дублировал бы --spin из base.css
  // и разошёлся бы с ним при первой же правке.
  function fanRpm(count) {
    const spec = HW.fan;
    if (!fanPowered || !count) return 0;
    if (blastTimer || count < fanModules.length) return spec.rpm_max;
    if (!liveBoard.isConnected) return thermalRpm(fanTargetRpm());
    const blade = liveBoard.querySelector('.fan:not(.pulled) .fan-blades');
    const d = parseFloat(getComputedStyle(blade).animationDuration);
    return thermalRpm(d > 0 ? Math.min(spec.rpm_max, spec.rpm_nom * SPIN_NOM / d) : fanBaseRpm());
  }

  function fanNodes() {
    const g = ac.createGain();
    g.gain.value = 0;
    g.connect(duckNode());
    const motor = ac.createGain();
    motor.gain.value = 0;
    const cover = ac.createBiquadFilter();
    cover.type = 'highshelf';
    cover.frequency.value = 1400;
    motor.connect(cover);
    cover.connect(g);

    // Шум раскладывается надвое. Прежде это была одна полоса Q=0.5 на 640 Гц —
    // сплошная середина, от которой ухо устаёт за полминуты. Настоящая машина в
    // стойке звучит рокотом корпуса внизу и потоком выше, и верх у неё завален:
    // высокие частоты гасит всё, через что они идут, — решётка, стенка, воздух.
    const src = ac.createBufferSource();
    src.buffer = noise;
    src.loop = true;

    const low = ac.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 190;
    low.Q.value = 0.7;
    const lowGain = ac.createGain();
    // Рокоту нужно больше, чем кажется по числу: фильтр на 190 Гц пропускает
    // от белого шума очень узкую полосу, и то, что на глаз выглядит громким,
    // на слух почти не слышно.
    lowGain.gain.value = 0.135;
    src.connect(low);
    low.connect(lowGain);
    lowGain.connect(motor);

    const air = ac.createBiquadFilter();
    air.type = 'bandpass';
    air.frequency.value = 520;
    air.Q.value = 0.4;
    const tilt = ac.createBiquadFilter();
    tilt.type = 'lowpass';
    tilt.frequency.value = 1500;
    tilt.Q.value = 0.5;
    const airGain = ac.createGain();
    airGain.gain.value = 0.075;
    src.connect(air);
    air.connect(tilt);
    tilt.connect(airGain);
    airGain.connect(motor);
    src.start();

    // Лопаточная частота и вторая гармоника — но не одной парой, а четырьмя
    // слегка расстроенными. Восемь крыльчаток никогда не крутятся синхронно, и
    // биения между ними — это и есть разница между живой стеной вентиляторов и
    // синтезатором. Выше второй гармоники не берём: третья уходит за четыре
    // килогерца и читается писком.
    const bpf = HW.fan.blades * HW.fan.rpm_max / 60;
    const tones = [];
    if (bpf > 0 && bpf < 8000) {
      [-0.014, -0.005, 0.006, 0.015].forEach(function (detune, i) {
        [[1, 0.004], [2, 0.001]].forEach(function (h) {
          const o = ac.createOscillator();
          o.type = 'sine';
          o.frequency.value = bpf * 0.1 * h[0] * (1 + detune);
          const og = ac.createGain();
          og.gain.value = h[1];
          o.connect(og);
          og.connect(motor);
          o.start(ac.currentTime + i * 0.01);
          tones.push({ osc: o, mul: h[0] * (1 + detune) });
        });
      });
    }

    // Писк дросселей. Слышен у машины, которой не дают спать: при запрещённых
    // C-States ядра не уходят в простой, ток через дроссели не падает, и они
    // поют. На профиле Efficiency его нет — там машина как раз спит.
    const coil = [];
    [[9500, 0.0016], [11300, 0.0009]].forEach(function (h) {
      const o = ac.createOscillator();
      o.type = 'sine';
      o.frequency.value = h[0];
      const og = ac.createGain();
      og.gain.value = 0;
      o.connect(og);
      og.connect(g);
      o.start();
      coil.push({ osc: o, gain: og, peak: h[1] });
    });

    return { gain: g, src, tones, coil, motor, cover, low, air, tilt };
  }

  function fanRamp(p, target, seconds, pitch, from = p.value) {
    const t = ac.currentTime;
    p.cancelScheduledValues(t);
    p.setValueAtTime(from, t);
    if (pitch) p.exponentialRampToValueAtTime(target, t + seconds);
    else p.linearRampToValueAtTime(target, t + seconds);
  }

  function humTune(rpm, count) {
    const speed = rpm / HW.fan.rpm_max;
    const bpf = Math.max(65, rpm * HW.fan.blades / 60);
    const nominal = HW.fan.rpm_nom * HW.fan.blades / 60;
    const joining = rotorLoop && !fan.loop && fan.tones.length;
    if (joining) {
      const tone = fan.tones[0];
      const mix = ac.createGain();
      mix.gain.value = 0;
      mix.connect(fan.motor);
      fan.loop = ac.createBufferSource();
      fan.loop.buffer = rotorLoop;
      fan.loop.loop = true;
      fan.loop.playbackRate.value = tone.osc.frequency.value / (tone.mul * nominal);
      fan.loop.connect(mix);
      fan.loop.start();
      fanRamp(mix.gain, 0.31, 0.32);
    }
    const changed = rpm !== fan.rpm;
    const start = changed && fanMotion && rpm && !fan.rpm ? fanRpmNow() : 0;
    if (changed) {
      let seconds = fan.rpm == null ? 0.02 : 1.6;
      if (fanMotion) seconds = Math.max(0.02, fanMotion.seconds - (performance.now() - fanMotion.at) / 1000);
      if (!count) seconds = 0.15;
      fan.tunedAt = ac.currentTime + seconds;
      fan.tones.forEach(function (v) {
        fanRamp(v.osc.frequency, bpf * v.mul, seconds, true, start ? start * HW.fan.blades / 60 * v.mul : undefined);
      });
      fanRamp(fan.air.frequency, 160 + 540 * speed, seconds);
      fanRamp(fan.tilt.frequency, 600 + 1450 * speed, seconds);
      fanRamp(fan.motor.gain, Math.pow(speed, 1.25), seconds);
      fan.rpm = rpm;
    }
    if (fan.loop && (changed || joining)) {
      fanRamp(fan.loop.playbackRate, bpf / nominal, Math.max(0.01, fan.tunedAt - ac.currentTime), true,
              start ? start / HW.fan.rpm_nom : undefined);
    }
    const whine = rpm > 0 && rig.classList.contains('nv-cst-off') && !rig.classList.contains('nv-eff');
    if (whine !== fan.whine) {
      fan.coil.forEach(function (v) { fanRamp(v.gain.gain, whine ? v.peak : 0, whine ? 1.2 : 0.15); });
      fan.whine = whine;
    }
  }

  // Куда ручка уже едет. Нужно, чтобы не переписывать расписание ради той же
  // самой цели: классы на схеме меняются пачками — один самотест переставляет
  // их с десяток подряд, — и каждый пересчёт тянул ручку к тому же уровню за
  // своё короткое время. Двухсекундная раскрутка, начавшись, укорачивалась
  // следующим же классом до полусекунды: замерено, до неё доживало семьсот
  // миллисекунд из двух тысяч.
  function humLevel(level, ramp) {
    if (!fan || level === fan.level) return;
    fan.level = level;
    fanRamp(fan.gain.gain, level, ramp);
  }

  function humCheck() {
    const powered = rig.matches('.on:not(.blackout)');
    const started = powered && fanPowered === false;
    if (powered !== fanPowered) {
      const stopped = !powered && fanPowered === true;
      const previous = fanRpmNow();
      fanPowered = powered;
      window.clearTimeout(blastTimer);
      blastTimer = started ? window.setTimeout(function () {
        blastTimer = null;
        moveFans(HW.fan.rpm_max, thermalRpm(fanBaseRpm()), 2.2);
        humCheck();
      }, 5400) : null;
      if (started) moveFans(fanMotion ? previous : HW.fan.rpm_max * 0.1, HW.fan.rpm_max, 2.3);
      if (stopped) moveFans(previous, 65 * 60 / HW.fan.blades, 2.55);
    }
    if (powered && fanMotion && !blastTimer && fanMotion.base !== fanBaseRpm()) {
      moveFans(fanRpmNow(), thermalRpm(fanBaseRpm()), 1.6);
    }
    if (blastTimer && !fanMotion && !reduced) updateFanSpeed(nv, true);
    if (!live() || !HW.fan || !fanModules.length) return;
    if (!fan && !powered) return;
    fanBuffers();
    if (!fan) fan = fanNodes();
    const count = liveBoard.querySelectorAll('.fan:not(.pulled)').length;
    humTune(fanRpm(count), count);
    const near = rig.matches('.zoom') && liveBoard.querySelector('.fan:not(.pulled):hover');
    const open = rig.matches('.lid-off');
    const shelf = (open ? -0.5 : -6) + (near ? 1.5 : 0);
    if (shelf !== fan.shelf) {
      fanRamp(fan.low.Q, open ? 0.7 : 1.6, 0.35);
      fanRamp(fan.cover.gain, shelf, 0.35);
      fan.shelf = shelf;
    }
    const level = onScreen && fanStage.matches(':hover') && count ? HUM_LEVEL * Math.sqrt(count / fanModules.length) : 0;
    humLevel(level, level ? 0.45 : HUM_OUT);
  }

  // Пересчёт стоит денег: он спрашивает у браузера состояние каждой крыльчатки,
  // а это принудительный пересчёт стилей. Классы на схеме меняются пачками —
  // один заход в сервисный режим переставляет их с десяток, — поэтому за кадр
  // считаем один раз.
  let humPending = false;

  function humSoon() {
    if (humPending) return;
    humPending = true;
    window.requestAnimationFrame(function () { humPending = false; humCheck(); sfxAssembly(); });
  }

  function dropFan() {
    if (!fan) return;
    try {
      fan.src.stop();
      if (fan.loop) fan.loop.stop();
      fan.tones.forEach(function (v) { v.osc.stop(); });
      fan.coil.forEach(function (v) { v.osc.stop(); });
    } catch (e) { /* контекст уже закрыт */ }
    fan = null;
  }

  fanStage.addEventListener('mouseenter', humSoon);
  fanStage.addEventListener('mouseleave', humSoon);
  const fanObserver = new MutationObserver(humSoon);
  fanObserver.observe(rig, { attributeFilter: ['class', 'style'] });
  fanModules.forEach(function (module) {
    fanObserver.observe(module, { attributeFilter: ['class'] });
    module.addEventListener('mouseenter', humSoon);
    module.addEventListener('mouseleave', humSoon);
  });

  // Сборка звучит по тем же анимациям, по которым идёт, — и звучит в момент
  // посадки, а не в момент старта. Прежде здесь брался --seat, то есть
  // задержка начала хода, и звук уходил вперёд ровно на длительность движения:
  // у каддика она 1.2 с, и диск успевал сесть в полной тишине.
  //
  // Сроки не переписываются сюда числами: у каждой анимации спрашиваются её
  // собственные задержка и длительность. Узлы, садящиеся в один момент,
  // сливаются в один удар погромче — иначе это слышно как треск, а не сборка.
  let assemblyMix;
  function sfxAssembly() {
    if (!rig.matches('.assembly.lid-off:not(.opening, .dormant)') || !live() || !sound.bank) {
      if (assemblyMix) assemblyMix.disconnect();
      assemblyMix = null;
      return;
    }
    if (assemblyMix || !chassis.getAnimations) return;
    const seats = seatAnimations();
    if (seats.some(a => a.pending)) {
      humSoon();
      return;
    }
    const at = new Map();
    for (const a of seats) {
      const effect = a.effect;
      const { delay, activeDuration } = effect.getComputedTiming();
      const frames = effect.getKeyframes().filter(k => k.transform);
      const last = frames.at(-2);
      const contact = last.computedOffset + (1 - last.computedOffset) * arrival(last.easing);
      const time = (delay + activeDuration * contact - a.currentTime) / 1000;
      if (!Number.isFinite(time) || time < -0.035) continue;
      const name = effect.target.matches('.heatsink') ? 'heatsink' : a.animationName;
      const key = name + ':' + Math.round(time * 40);
      const group = at.get(key) || { name, time, count: 0 };
      group.count++;
      at.set(key, group);
    }
    if (!at.size) return;
    assemblyMix = ac.createGain();
    assemblyMix.connect(bus);
    const t0 = ac.currentTime;
    for (const { name, time, count } of at.values()) {
      const gain = Math.min(0.94, 0.72 + count * 0.07);
      const play = (clip, delay, v, rate) => {
        if (time + delay >= -0.035) sound.cue(clip, t0 + time + delay, gain * v, rate, assemblyMix);
      };
      if (name === 'seatDimm') memoryClips(play, 0, 0.94);
      else if (name === 'seatFan') {
        play('socket', 0, 0.34, 1.1);
        play('clip', 0.035, 0.38);
      } else if (name === 'seatPsu') {
        play('rail', -0.74, 0.12, 1.3);
        play('stop', 0, 0.52);
        play('lever', 0.052, 0.34);
      } else if (name === 'seatBay') {
        play('guide', -0.96, 0.12, 1.1);
        play('socket', 0, 0.33);
        play('latch', 0.042, 0.61);
      } else if (name === 'seatCpu') play('lever', 0, 0.23, 1.15);
      else if (name === 'heatsink') play('stop', 0, 0.36, 1.14);
      else play('socket', 0, 0.48);
    }
  }

  sound.changed = function () {
    if (!sound.desktop || !sound.output) {
      dropFan();
      humDuck = null;
      bus = null;
      sfxAssembly();
    } else humSoon();
  };
  humSoon();
