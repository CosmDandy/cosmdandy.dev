  // Fan: in the log they are numbered from one, as on the chassis, but in the
  // markup from zero.
  PICKS.push({
    test: function (el) { return el.dataset.fan !== undefined; },
    name: function (el) { return 'fan ' + (Number(el.dataset.fan) + 1); },
  });

  let fanRate = 1;
  function tuneBlade(blade) {
    for (const animation of blade.getAnimations()) {
      if (animation.animationName === 'spin') animation.updatePlaybackRate(fanRate);
    }
  }

  chassis.addEventListener('animationstart', function (e) {
    if (fanRate !== 1 && e.animationName === 'spin' && e.target.matches('.fan .fan-blades')) tuneBlade(e.target);
  });

  function updateFanSpeed(nv) {
    const base = fanBaseRpm(nv);
    const rate = fanRpmNow(nv, base) / base;
    if (fanRate === rate) return;
    fanRate = rate;
    if (!chassis.classList.contains('idle') || rate === 1) chassis.querySelectorAll('.fan .fan-blades').forEach(tuneBlade);
    humTune(false);
  }
