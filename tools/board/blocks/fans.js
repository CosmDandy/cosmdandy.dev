  // Fan: in the log they are numbered from one, as on the chassis, but in the
  // markup from zero.
  PICKS.push({
    test: function (el) { return el.dataset.fan !== undefined; },
    name: function (el) { return 'fan ' + (Number(el.dataset.fan) + 1); },
  });

  let fanRate = 1, fanMotion, fanTick;

  function moveFans(from, to, seconds) {
    clearTimeout(fanTick);
    fanMotion = { at: performance.now(), from, to, seconds, base: fanBaseRpm() };
    rig.classList.toggle('coasting', !fanPowered);
    rig.classList.toggle('spooling', !!blastTimer);
    function step() {
      const left = fanMotion.at + seconds * 1000 - performance.now();
      if (left <= 0) {
        fanMotion = null;
        rig.classList.remove('coasting', 'spooling');
      } else fanTick = setTimeout(step, reduced ? Math.ceil(left) : Math.min(100, Math.ceil(left)));
      if (!reduced) updateFanSpeed(nv, true);
    }
    step();
  }
  function tuneBlade(blade) {
    for (const animation of blade.getAnimations()) {
      if (animation.animationName === 'spin') animation.updatePlaybackRate(fanRate);
    }
  }

  chassis.addEventListener('animationstart', function (e) {
    if (fanRate !== 1 && e.animationName === 'spin' && e.target.matches('.fan .fan-blades')) tuneBlade(e.target);
  });

  function updateFanSpeed(nv, moving = false) {
    const base = fanBaseRpm(nv);
    const rate = fanRpmNow(nv, base) / base;
    if (fanRate === rate) return;
    fanRate = rate;
    if (!chassis.classList.contains('idle') || !fanMotion) chassis.querySelectorAll('.fan .fan-blades').forEach(tuneBlade);
    if (!moving) humSoon();
  }
