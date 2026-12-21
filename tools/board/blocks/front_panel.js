  // ── Power ──────────────────────────────────────────────────────────────
  // Three button states, as on a real machine: init — the BMC is coming up
  // and pressing it does nothing; standby — ready to be switched on; on —
  // running.
  function setPower(mode) {
    if (mode === 'standby') {
      hotParts = new WeakSet();
      clearTimeout(pendingPower);
      clearTimeout(pendingPost);
    }
    rig.classList.remove('init', 'standby', 'on');
    rig.classList.add(mode);
  }

  let pendingPost, pendingPower, cycled = false;
  let hotParts = new WeakSet();
  function schedulePowerOn(delay) {
    clearTimeout(pendingPower);
    pendingPower = wait(delay, powerOn);
  }

  function powerOn(reason = 'button') {
    clearTimeout(pendingPower);
    if (state.powered) return;
    // Обесточенную машину не включает ни кнопка, ни команда, ни конец
    // сборки: включать нечем, пока не вставлен хотя бы один блок питания.
    if (rig.classList.contains('blackout')) {
      line('power inhibited · no ac', 'warn');
      return;
    }
    // Пароль включения спрашивает прошивка, а не система, — то есть до старта,
    // а не после него. Пока его не ввели, машина не трогается с места: экран
    // поднимается пустым и ждёт, как живая.
    if (!powerOnAllowed(powerOn)) return;
    if (cycled) window.unlockBadge?.('cycle');
    cycled = false;
    state.powered = true;
    // Uptime is how long the host has been running, not the tab: without this
    // mark uptime counted from the page load and survived a power off without
    // noticing it.
    state.bootAt = Date.now();
    save();
    setPower('on');
    L.emit('power', { on: true, reason, message: 'Power on · ' + reason });
    syncLinks();
    updateFault();
    // Вентиляторы пошли. Загудит машина, только если на неё сейчас смотрят, —
    // решает это humCheck, здесь мы лишь сообщаем, что питание изменилось.
    humCheck();
    // The order is exactly what you see in the flesh: first the network card
    // brings its link up, then the BMC starts beating, and only after that
    // does the host start.
    wait(90, function () {
      if (!state.powered) return;
      const port = L.net.pxePort();
      if (!port) return line('nic · no carrier', 'warn');
      rig.classList.add('net');
      line('nic · link up ' + pxeSpeed(port.startsWith('sfp') ? HW.ports.sfp : HW.ports.eth), 'ok');
    });
    wait(220, function () {
      if (!state.powered || rig.classList.contains('bmc-reset')) return;
      rig.classList.add('bmc');
      line('BMC ' + HW.fw.bmc + ' · heartbeat', 'ok');
    });
    // Экран поднимется через секунду, и подписи ждут его с этой самой минуты:
    // иначе они успевали проступить в промежутке между концом сборки и
    // самотестом — и тут же прятались под приехавшим экраном.
    if (serviceSwitch('j29')) {
      bootBackup();
      tick();
      return;
    }
    if (!reduced) rig.classList.add('tags-off');
    // Контрольный индикатор начинает считать вместе с хостом, а не вместе с
    // экраном: на живой машине коды бегут ещё до того, как появится картинка.
    runCheckpoint();
    // Экран поднимается почти сразу: между нажатием и картинкой у живой
    // машины успевают только раскрутиться вентиляторы. Секунда с лишним
    // читалась не выдержкой, а зависанием — гость успевал нажать ещё раз.
    // Писк спикера идёт вместе с картинкой самотеста, а не с нажатием кнопки:
    // на живой машине он и означает, что POST прошёл.
    pendingPost = wait(320, function () { sfx('beep'); runPost(); });
    tick();
  }

  function powerOff(reason = 'button') {
    if (!state.powered) return;
    if (screenOpen()) closeCrt();
    postCtl = null;
    labLoad = false;
    cycled = state.powered;
    state.powered = false; save();
    // Выключенной машине экран уже не поднимется — ждать подписям нечего.
    rig.classList.remove('net', 'bmc', 'tags-off');
    stopCheckpoint();
    setPower('standby');
    L.emit('power', { on: false, reason, message: 'Power off · ' + reason });
    syncLinks();
    updateFault();
    // Вентиляторы встали — гул уходит, даже если указатель остался на машине.
    humCheck();
    line('powering off', 'warn');
    line('standby · bmc only', 'muted');
    tick();
  }

  const powerKey = document.getElementById('power');
  let holdPower, forcedOff = false;
  powerKey.addEventListener('pointerdown', e => {
    forcedOff = false;
    if (e.button || !state.powered) return;
    holdPower = setTimeout(() => {
      if (!state.powered) return;
      forcedOff = true;
      powerOff('forced');
    }, 2000);
  });
  for (const event of ['pointerup', 'pointercancel', 'pointerleave']) powerKey.addEventListener(event, () => clearTimeout(holdPower));
  powerKey.addEventListener('click', function (e) {
    if (forcedOff && e.detail) { forcedOff = false; return; }
    sfx('click');
    if (rig.classList.contains('init')) {
      line('power inhibited · bmc init', 'warn');
      return;
    }
    if (state.powered) { powerOff(); } else { line('power on', 'muted'); powerOn(); }
  });
  document.getElementById('power').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.click(); }
  });

  // ── Identify in the rack ───────────────────────────────────────────────
  const idBtn = document.getElementById('id-btn');
  function toggleIdentify() {
    const on = rig.classList.toggle('identify');
    sfx('click');
    line(on ? 'identify: on · blue' : 'identify: off', 'muted');
  }
  idBtn.addEventListener('click', toggleIdentify);
  idBtn.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleIdentify(); }
  });

  const serviceTag = document.getElementById('service-tag');
  const scanContact = document.getElementById('scan-contact');
  const contactCard = document.getElementById('contact-card');
  let tagZoom;
  function fitContactTag() {
    const plate = document.getElementById('tag-plate').getBoundingClientRect();
    const grip = serviceTag.getBoundingClientRect();
    const right = grip.right + plate.left > innerWidth;
    const bottom = grip.bottom + plate.top > innerHeight;
    const x = Math.max(8, right ? innerWidth - grip.right : plate.left);
    const y = Math.max(8, bottom ? innerHeight - grip.bottom : plate.top);
    const width = Math.min(464, innerWidth - x - 8, (innerHeight - y - 8) * 116 / 186);
    Object.assign(contactCard.style, {
      left: (right ? innerWidth - x - width : x) + 'px',
      top: (bottom ? innerHeight - y - width * 186 / 116 : y) + 'px',
      width: width + 'px', transformOrigin: (right ? 'right' : 'left') + (bottom ? ' bottom' : ' top')
    });
    contactCard.style.setProperty('--tag-scale', grip.width / width);
  }
  onBoard('scan-contact', function () {
    hideLinkHint();
    rig.querySelectorAll('.tag-slide').forEach(el => el.getAnimations().forEach(a => a.finish()));
    fitContactTag();
    contactCard.showModal();
    if (!reduced) tagZoom = contactCard.animate(
      { transform: ['scale(var(--tag-scale))', 'none'] },
      { duration: 220, easing: 'ease-out', fill: 'backwards' });
  });
  function hideContactTag() {
    tagZoom?.cancel();
    contactCard.close();
  }
  window.addEventListener('resize', function () {
    if (!contactCard.open) return;
    if (wide.matches) fitContactTag(); else hideContactTag();
  });
  function closeContactTag(e) {
    if (e.target.closest('a')) return;
    e.preventDefault();
    if (!tagZoom?.currentTime) return hideContactTag();
    if (tagZoom.onfinish) return;
    tagZoom.onfinish = hideContactTag;
    tagZoom.reverse();
  }
  contactCard.addEventListener('cancel', closeContactTag);
  contactCard.addEventListener('click', closeContactTag);
  function setServiceTag(open) {
    scanContact.tabIndex = open ? 0 : -1;
    serviceTag.querySelector('.tag-label').textContent = open ? 'CLICK QR' : 'ID TAG';
    rig.classList.toggle('tag-open', open);
    serviceTag.setAttribute('aria-expanded', String(open));
    serviceTag.querySelector('title').textContent = open ? 'Stow service tag' : 'Pull service tag';
    document.getElementById('service-tag-card').setAttribute('aria-hidden', String(!open));
  }
  function toggleServiceTag() {
    if (rig.classList.contains('lp-open')) toggleLp();
    const open = !rig.classList.contains('tag-open');
    setServiceTag(open);
    if (open && rig.classList.contains('zoom')) rigBody.scrollTo(0, 0);
    sfx('click');
  }
  serviceTag.addEventListener('click', toggleServiceTag);
  serviceTag.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (e.repeat) return;
      toggleServiceTag();
      if (rig.classList.contains('tag-open')) scanContact.focus({ preventScroll: true });
    }
  });
