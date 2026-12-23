/* Server schematic: power, service mode, console.
 *
 * Two levels of interaction. While service mode is off, the machine works as
 * a business card: clicking a unit follows its address. The SERVICE switch on
 * the board turns it into a test bench — units come out, and the console
 * opens underneath.
 *
 * State (power, cover) survives a page reload through localStorage, so a
 * repeat visit does not start from the full animation.
 */
(function () {
  const rig = document.getElementById('rig');
  const chassis = document.getElementById('chassis');
  // Поле, по которому машину возят в режиме лупы: прокрутка своя, и
  // приближение считает координаты от него.
  const rigBody = document.getElementById('rig-body');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // The machine's passport: what hardware is standing here. The generator
  // prints it — the same numbers that are printed on the silkscreen, so the
  // console and the board cannot drift apart. Everything else is derived from
  // the DOM (what is in place right now) and from NVRAM (how it is
  // configured). There must be no literals in the commands.
  const L = window.lab;
  let desktopActive = false;
  let HW = {};
  try { HW = JSON.parse(document.getElementById('rig-spec').textContent); } catch (e) {}

  let state = { powered: true, visited: false, lid: false };
  try {
    const raw = localStorage.getItem('rig-state');
    if (raw) state = Object.assign(state, JSON.parse(raw));
  } catch (e) {}

  // The machine's configuration in the console header comes from the
  // passport. While it was written into the markup by hand, it claimed
  // thirty-two memory sticks against the twenty-four actually drawn.
  const specLine = document.querySelector('.con-spec');
  if (specLine && HW.board) {
    specLine.textContent = HW.board.model + ' · ' + HW.board.form;
    specLine.title = [
      HW.board.model, HW.board.form,
      HW.cpu.n + '× ' + HW.cpu.short,
      HW.dimm.slots + '× ' + HW.dimm.kind,
      HW.bay.filter(function (b) { return !b.filler; }).length + '× NVMe',
      HW.ports.sfp,
    ].join(' · ');
  }

  const save = () => { try { localStorage.setItem('rig-state', JSON.stringify(state)); } catch (e) {} };
  const wait = (ms, fn) => window.setTimeout(fn, reduced ? 0 : ms);

  // @part: sfx

  // ── Assembly ───────────────────────────────────────────────────────────
  // The assembly class sits in the markup, so the machine starts assembling
  // itself even if the script never runs at all. Here we only decide whether
  // to let the assembly play out or cut it short, and what to do once the
  // last unit is seated.
  //
  // How long it lasts we ask the units themselves: each has its own --seat,
  // and the schedule lives in the generator. Duplicating it here would mean a
  // second place that says «when», and one day the two would drift apart.
  function assemblyEnd() {
    let last = 0;
    chassis.querySelectorAll('[style*="--seat"]').forEach(function (el) {
      last = Math.max(last, parseFloat(el.style.getPropertyValue('--seat')) || 0);
    });
    return (last + 0.9) * 1000;
  }

  function finishAssembly() {
    rig.classList.remove('assembly');
    if (desktopActive) syncAccess();
  }

  // Конец сборки узнаём у самих анимаций, а не по часам. Таймер идёт по
  // стенным часам и ничего не знает о том, играет анимация или стоит: во
  // вкладке, ушедшей в фон, за уехавшей с экрана схемой и под открытым экраном
  // машины анимации стоят на паузе (.dormant), а таймер всё это время тикает.
  // Он снимал класс сборки раньше срока — и узлы, до которых очередь не дошла,
  // просто появлялись на своих местах, разом и без хода. Именно так это и
  // выглядело: половина машины собралась, а диски, блоки питания и райзеры
  // проступили одновременно.
  function seatAnimations() {
    return chassis.getAnimations({ subtree: true }).filter(function (a) {
      return String(a.animationName || '').indexOf('seat') === 0;
    });
  }

  function whenSeated(done) {
    // Без Web Animations остаётся прежний способ — по расписанию, которое
    // узлы носят на себе сами (--seat), плюс ход последнего.
    if (!chassis.getAnimations) { wait(assemblyEnd(), done); return; }
    const anims = seatAnimations();
    // Ни одной анимации — сборке нечего ждать: так бывает при reduced motion,
    // где ходов нет вовсе.
    if (!anims.length) { done(); return; }
    let cancelled = false;
    Promise.all(anims.map(function (a) {
      return a.finished.catch(function () { cancelled = true; });
    })).then(function () {
      // Схему увели с глаз и вернули: display:none отменяет анимации, и браузер
      // заводит их заново. Ждём новых, а не считаем сборку состоявшейся.
      if (cancelled && rig.classList.contains('assembly')) {
        window.requestAnimationFrame(function () { whenSeated(done); });
        return;
      }
      done();
    });
  }

  // Сборку начинаем не по загрузке страницы, а когда схему впервые видно.
  // Визитка открывается карточкой, и всё это время .rig стоит display:none —
  // анимаций в нём не заводится вовсе. Расписание же отсчитывалось от загрузки,
  // и гость, нажавший кнопку сервера через полминуты, получал собранную машину:
  // смотреть было уже нечего. Теперь машина ждёт его разобранной.
  // Признак «схему видно» спрашиваем у самой схемы, а не у того, кто мог её
  // показать. Вид переключает кнопка, но не только она: класс на body ставит и
  // восстановление сохранённого вида, и тест. Кто именно показал — неважно, а
  // важно, что .rig вышел из display:none, и это ловит тот же
  // IntersectionObserver, что уже следит за схемой ради экономии на невидимом.
  let pendingAssembly = null;

  function onRigShown() {
    if (!pendingAssembly || !document.body.classList.contains('view-rig')) return;
    const run = pendingAssembly;
    pendingAssembly = null;
    run();
  }

  function armAssembly(run) {
    pendingAssembly = run;
    onRigShown();               // а вдруг схему уже видно
  }

  /** Reassemble the machine: pull the units and seat them again on schedule. */
  function assemble() {
    if (!rig.classList.contains('lid-off')) setLid(true);
    whenSeated(function () {
      finishAssembly();
      line('all units seated · power on', 'ok');
      powerOn();
    });
  }

  function reassemble() {
    if (rig.classList.contains('assembly')) return;
    // Собирают машину обесточенной: на живой ни планку не воткнёшь, ни
    // процессор — и разбирать работающую машину мы тоже не даём. Поэтому
    // сборка сама снимает питание, а по её концу машина стартует с нуля,
    // с самотестом на экране, как и положено после сборки.
    if (state.powered) powerOff();
    // Заодно возвращаются и те узлы, что остались вынутыми: сборка — это
    // машина целиком, а не повтор анимации над полупустым шасси.
    chassis.querySelectorAll('.pulled, .unlatched').forEach(function (p) {
      p.classList.remove('pulled', 'opened', 'unlatched');
    });
    updateFault();
    // The class has to be removed and put back on the next frame — otherwise
    // the browser does not count the animation as new and plays nothing.
    rig.classList.remove('assembly');
    void chassis.offsetWidth;
    rig.classList.add('assembly');
    // Только здесь, а не в первой сборке при загрузке: та идёт до любого
    // жеста, и звука браузер для неё всё равно не даст.
    assemble();
  }

  // ── Подсказка над границей занятости ─────────────────────────────────
  // Границы показывают, где занято, но не говорят, чем именно и кем. Адрес
  // подписан на самом квадрате, однако в мелкие он не влезает, а хозяин не
  // подписан нигде — его знает только регистр. Поэтому под курсором тот же
  // ярлык, что и у ссылок: адрес, вид и блок, который место застолбил.
  //
  // Работает, только пока границы включены: в обычном состоянии слой не
  // ловит мышь вовсе и не мешает нажимать на саму машину.
  const boundsLayer = document.querySelector('.lyr-bounds');
  if (boundsLayer && linkHint) {
    boundsLayer.addEventListener('mousemove', function (e) {
      if (!rig.classList.contains('bounds')) { hideLinkHint(); return; }
      const box = e.target.closest('rect[data-id]');
      if (!box) { hideLinkHint(); return; }
      const group = box.closest('.bnd');
      placeHint({ scheme: box.dataset.id, host: group ? group.dataset.title : '',
                  text: ' · ' + (box.dataset.by || '?') }, e.clientX, e.clientY);
    });
    boundsLayer.addEventListener('mouseleave', hideLinkHint);
  }

  // Наслоение подписано двумя адресами сразу — вопрос к нему всегда «кто с
  // кем», а не «что это». Хозяева тоже оба: чаще всего наслоение выходит
  // между разными блоками, и без имён непонятно, кому из них уступать.
  const overlapLayer = document.querySelector('.lyr-overlap');
  if (overlapLayer && linkHint) {
    overlapLayer.addEventListener('mousemove', function (e) {
      if (!rig.classList.contains('overlap')) { hideLinkHint(); return; }
      const box = e.target.closest('rect[data-pair]');
      if (!box) { hideLinkHint(); return; }
      placeHint({ scheme: box.dataset.pair, host: 'наслоение', text: ' · ' + (box.dataset.by || '?') },
                e.clientX, e.clientY);
    });
    overlapLayer.addEventListener('mouseleave', hideLinkHint);
  }

  // ── Наслоения рисунка ──────────────────────────────────────────────────
  // Слой выше показывает нарушения регистра — то есть расхождения с тем, что
  // блоки о себе ОБЪЯВИЛИ. Но объявляют не все: сервисная зона рисует надписи
  // «PLATFORM», «BIOS BOOT FROM», «microSD» и свои разъёмы, а в регистр
  // кладёт две записи на всю зону. Глаз при этом видит, что подпись накрыта
  // корпусом, а регистр молчит, потому что его никто не спрашивал.
  //
  // Здесь наслоение ищется по факту нарисованного: берутся все подписи схемы
  // и все непрозрачные фигуры, и проверяется, не легла ли фигура поверх
  // подписи. Порядок в документе и есть порядок рисования — накрывает только
  // то, что идёт ПОСЛЕ. Подложка под текстом рисуется до него и потому не
  // считается помехой.
  //
  // Мерить приходится в браузере, а не при сборке: у половины узлов своя
  // система координат (<use transform>), и разобрать её разметкой значит
  // повторить работу, которую getBBox уже делает точно.
  const clashLayer = document.querySelector('.lyr-clash');

  function boxOf(el, root) {
    // getBBox даёт габарит в своих координатах; в корневые его переводит
    // матрица от элемента к корню.
    const m = root.getScreenCTM().inverse().multiply(el.getScreenCTM());
    const b = el.getBBox();
    const xs = [], ys = [];
    for (const [px, py] of [[b.x, b.y], [b.x + b.width, b.y],
                            [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) {
      xs.push(m.a * px + m.c * py + m.e);
      ys.push(m.b * px + m.d * py + m.f);
    }
    return { x: Math.min(...xs), y: Math.min(...ys),
             w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }

  function opaque(el) {
    // Блик — не помеха: он проезжает по детали раз в несколько секунд и
    // существует ровно для того, чтобы её заметили. Заливка у него градиентная,
    // и по цвету от глухой не отличается.
    if (el.classList.contains('svc-shine') || el.classList.contains('silk-shine')
        || el.classList.contains('shine')) return false;
    // Полупрозрачное стекло подписи не прячет: сквозь заливку в четверть силы
    // буквы читаются. Помеха — то, что кроет плотно.
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden') return false;
    // Фигура с маской или обтравкой сплошной не бывает: задняя панель — это
    // один прямоугольник во всю стену, а дырок в нём столько, что сквозь него
    // видно и разъёмы, и подписи райзеров. По габариту она накрывала полстены.
    if (el.getAttribute('mask') || el.getAttribute('clip-path')) return false;
    const fill = el.getAttribute('fill') || st.fill;
    if (!fill || fill === 'none') return false;
    const op = parseFloat(el.getAttribute('fill-opacity') || st.fillOpacity || '1');
    if (op < 0.5) return false;
    // rgba с малой альфой — та же полупрозрачность, только записанная в цвете.
    const rgba = /rgba?\([^)]*,\s*([\d.]+)\s*\)/.exec(fill);
    return !(rgba && parseFloat(rgba[1]) < 0.5);
  }

  function findClashes() {
    const svg = rig.querySelector('svg');
    if (!svg) return [];
    const все = [].slice.call(svg.querySelectorAll('text, rect, circle, ellipse'));
    // Что в счёт не идёт.
    //
    // Слои разметки — они нарисованы поверх всего нарочно.
    //
    // Накладки интерфейса — бирки-ссылки и выдвижная панель диагностики. Они
    // лежат отдельными слоями поверх машины, и это их работа: бирка обязана
    // накрывать плату, иначе её не прочесть. Наслоение — это спор двух вещей
    // за одно место на самой плате, а бирка с платой не спорит, она над ней.
    //
    // Посадочные места — их и должно быть не видно. Подпись «FAN3» на дне
    // корзины или разъём на дне отсека диска показываются ровно тогда, когда
    // узел вынут; накрытыми они выглядят только у собранной машины, а
    // спрашивать с них за это нельзя — они для того и нарисованы.
    //
    // Заготовки — defs, маски, обтравка, узоры. Они не рисуются вовсе, но в
    // разметке лежат такими же прямоугольниками, и белый прямоугольник маски
    // задней панели «накрывал» половину подписей на ней.
    const годен = (el) => !el.closest('.lyr-bounds, .lyr-overlap, .lyr-grid, '
                                      + '.lyr-clash, .lyr-tags, .lyr-probe, '
                                      + '.fan-seat, .bay-slot, .cpu-seat, .dimm-seat, '
                                      + 'defs, mask, clipPath, pattern, symbol, marker');
    const тексты = [], фигуры = [];
    все.forEach(function (el, i) {
      if (!годен(el)) return;
      // Чья это деталь. Внутри одного узла порядок нарисован сознательно:
      // подпись на кристалле лежит под крышкой процессора, наклейка диска — под
      // рамкой каддика. Это не спор за место, а устройство детали, и считать
      // такое наслоением значит хоронить настоящие находки под сотней верных.
      const узел = el.closest('.pick, .unit');
      // Ездит ли элемент. Тело накопителя вчетверо шире своей лицевой рамки и
      // целиком лежит под соседями: в собранной машине его не видно вовсе, а
      // при разборке каддик выезжает и уносит его с собой. Сравнивать такое с
      // чужими деталями бессмысленно — их взаимное положение зависит от того,
      // что сейчас вынуто.
      const едет = !!el.closest('.pick-body');
      if (el.tagName === 'text') {
        if (!el.textContent.trim()) return;
        тексты.push({ el: el, at: i, box: boxOf(el, svg), узел: узел, едет: едет });
      } else if (opaque(el)) {
        фигуры.push({ el: el, at: i, box: boxOf(el, svg), узел: узел, едет: едет });
      }
    });
    const найдено = [];
    тексты.forEach(function (t) {
      const площадь = Math.max(1, t.box.w * t.box.h);
      фигуры.forEach(function (f) {
        if (f.at < t.at) return;                  // нарисовано раньше — лежит снизу
        if (f.узел && f.узел === t.узел) return;  // одна деталь — так и задумано
        if ((t.едет || f.едет) && f.узел !== t.узел) return;   // разъедутся при разборке
        const w = Math.min(t.box.x + t.box.w, f.box.x + f.box.w) - Math.max(t.box.x, f.box.x);
        const h = Math.min(t.box.y + t.box.h, f.box.y + f.box.h) - Math.max(t.box.y, f.box.y);
        if (w <= 0 || h <= 0 || w * h < площадь * 0.2) return;
        найдено.push({ x: Math.max(t.box.x, f.box.x), y: Math.max(t.box.y, f.box.y),
                       w: w, h: h, text: t.el.textContent.trim(),
                       frac: w * h / площадь,
                       what: f.el.tagName + '.' + (f.el.getAttribute('class') || '-')
                             + ' из ' + ((f.el.closest('[data-blk]') || {}).dataset || {}).blk
                             + ' / текст из ' + ((t.el.closest('[data-blk]') || {}).dataset || {}).blk });
      });
    });
    return найдено;
  }

  function drawClashes() {
    if (!clashLayer) return;
    // Считается один раз: обход схемы стоит заметно, а рисунок между
    // включениями галочки не меняется.
    if (clashLayer.dataset.done) return +clashLayer.dataset.count;
    const found = findClashes();
    clashLayer.innerHTML = found.map(function (c) {
      return '<rect data-clash="' + c.text.replace(/[<>&"]/g, '') + '" data-what="'
        + c.what.replace(/[<>&"]/g, '') + '" data-frac="' + c.frac.toFixed(2)
        + '" x="' + c.x.toFixed(0) + '" y="' + c.y.toFixed(0)
        + '" width="' + Math.max(2, c.w).toFixed(0) + '" height="' + Math.max(2, c.h).toFixed(0) + '"/>';
    }).join('');
    clashLayer.dataset.done = '1';
    clashLayer.dataset.count = found.length;
    return found.length;
  }

  // Панель слоёв живёт на странице, а не в схеме, и считать наслоения сама не
  // может: обход требует и корня схемы, и правил видимости.
  window.rigClashes = drawClashes;

  if (clashLayer && linkHint) {
    clashLayer.addEventListener('mousemove', function (e) {
      if (!rig.classList.contains('clash')) { hideLinkHint(); return; }
      const box = e.target.closest('rect[data-clash]');
      if (!box) { hideLinkHint(); return; }
      placeHint({ scheme: box.dataset.clash, host: 'накрыто', text: ' · ' + (box.dataset.what || '?') },
                e.clientX, e.clientY);
    });
    clashLayer.addEventListener('mouseleave', hideLinkHint);
  }

  // ── Живы ли сейчас ссылки схемы ────────────────────────────────────────
  // Одно место на все вопросы «можно ли по этому нажать»: и подсказка у
  // курсора, и подсветка плашек, и сам переход обязаны отвечать одинаково.
  // Раньше каждый решал сам, и ответы расходились — плашка подсвечивалась и
  // обещала адрес там, где нажатие уже ничего не делало.
  //
  // Ссылки живы у собранной машины со снятой крышкой, когда подписи на месте:
  // под крышкой читать нечего, в сервисном режиме узлы разбирают, а пока идёт
  // сборка (assembly), возврат (stowing) или самотест (tags-off) — плашек
  // ещё нет на экране, и обещать по ним переход не из чего.
  function linksLive() {
    const c = rig.classList;
    return c.contains('lid-off')
      && !c.contains('opening')
      && !c.contains('service')
      && !c.contains('assembly')
      && !c.contains('stowing')
      && !c.contains('tags-off');
  }

  if (linkHint) {
    rig.addEventListener('mousemove', function (e) {
      // Над границами занятости говорит их собственный обработчик — он стоит
      // ниже по дереву и уже показал адрес квадрата. Событие всплывает сюда,
      // и без этой проверки схема тут же гасила подсказку, решив, что под
      // курсором не ссылка.
      if (rig.classList.contains('bounds') && e.target.closest('.lyr-bounds')) return;
      // В лупе у курсора стоит не адрес, а способ приблизить. Про shift
      // догадаться нельзя, а сказать о нём больше негде: консоли в этом режиме
      // нет, и подпись на экране была бы баннером. Зато место у курсора гость
      // к этому времени уже знает — там он читал адреса ссылок.
      const part = accessTarget(e);
      if (part && !drag?.moved) return placeHint({ text: part.getAttribute('aria-label') }, e.clientX, e.clientY);
      const control = e.target.closest('.service-control');
      if (control && !drag?.moved) return serviceHint(control, e.clientX, e.clientY);
      if (rig.classList.contains('zoom')) {
        // Наведение на узел — работа с узлом, приближение тут ни при чём.
        if (screenOpen() || drag?.moved || e.target.closest('a, [role="button"]') ||
            (!e.shiftKey && e.target.closest('.pick, .unit'))) hideLinkHint();
        else placeHint(zoomHint(), e.clientX, e.clientY);
        return;
      }
      // Подсказка обещает переход, поэтому показывать её можно ровно тогда,
      // когда переход состоится. Раньше условие было только про сервисный
      // режим, и адрес всплывал у курсора там, где нажатие уже ничего не
      // делало: под закрытой крышкой и пока плашки ещё не проступили.
      const target = linksLive() ? e.target.closest('a.callout, .unit[data-href]') : null;
      const href = target && (target.getAttribute('href') || target.dataset.href);
      if (href) showLinkHint(href, e.clientX, e.clientY); else hideLinkHint();
    });
    rig.addEventListener('mouseleave', hideLinkHint);
  }

  // ── Почта ──────────────────────────────────────────────────────────────
  // Клик по адресу делает две вещи сразу: открывает почтовую программу и
  // кладёт адрес в буфер. Порядок именно такой — mailto может и не открыться,
  // если почтовой программы нет, и тогда скопированный адрес остаётся
  // единственным, что от нажатия осталось.
  //
  // Подпись бирки на секунду становится словом «скопировано» и зеленеет: без
  // этого копирование происходит молча, и гость нажимает второй раз.
  function flashCopied(el) {
    const sub = el.querySelector('.co-sub');
    if (!sub) return;
    if (sub.dataset.was === undefined) sub.dataset.was = sub.textContent;
    sub.textContent = 'Email copied';
    el.classList.add('copied');
    wait(1600, function () {
      sub.textContent = sub.dataset.was;
      el.classList.remove('copied');
    });
  }

  document.addEventListener('click', async function (e) {
    const a = e.target.closest('a.callout[href^="mailto:"]');
    if (!a || e.defaultPrevented) return;
    const addr = a.getAttribute('href').slice(7);
    try {
      await navigator.clipboard.writeText(addr);
      flashCopied(a);
      line('mail: ' + addr + ' copied', 'ok');
    } catch { line('mail: ' + addr, 'muted'); }
  });

  // ── Console ────────────────────────────────────────────────────────────
  function line(text, cls, log = activeShell.log) {
    const d = document.createElement('div');
    d.className = cls || '';
    d.textContent = text;
    log.appendChild(d);
    while (log.children.length > 400) log.removeChild(log.firstChild);
    log.scrollTop = log.scrollHeight;
    return d;
  }


  // ── Revision strip ─────────────────────────────────────────────────────
  // The board is assembled by code, and every edit to it is a commit. So the
  // board can be walked backwards: the versions live in separate files and
  // are loaded on demand. Keeping all fourteen in the page would mean three
  // megabytes for a feature used once.
  //
  const timeline = document.getElementById('timeline');
  const revisionList = document.getElementById('revision-list');
  const revisionStatus = document.getElementById('revision-status');
  const revisionLink = document.getElementById('revision-link');
  const liveButton = document.getElementById('revision-live');
  const historyButton = document.getElementById('dock-history');
  const layersButton = document.getElementById('dock-layers');
  const liveBoard = document.getElementById('board');
  let board = liveBoard;
  let revs = [];
  let revPos = -1;
  let revRequest;
  const revCache = new Map();

  function paintTimeline(i) {
    const old = revisionList.querySelector('[aria-current]');
    if (old) {
      old.removeAttribute('aria-current');
      old.tabIndex = -1;
    }
    const selected = revisionList.querySelector('[data-rev="' + i + '"]');
    selected.setAttribute('aria-current', 'true');
    selected.tabIndex = 0;
    if (revisionList.contains(document.activeElement)) selected.focus({ preventScroll: true });
    selected.scrollIntoView({ block: 'nearest' });
    liveButton.disabled = i === revs.length - 1;
    liveButton.textContent = liveButton.disabled ? 'Live' : 'Back to live';
    revisionLink.href = 'https://github.com/CosmDandy/cosmdandy.dev/commit/' + revs[i].sha;
    revisionLink.textContent = 'View commit ' + revs[i].sha + ' ↗';
    revisionLink.hidden = false;
  }

  async function showRev(i) {
    const v = revs[i];
    if (!v) return;
    revRequest?.abort();
    chassis.classList.remove('loading');
    revisionStatus.textContent = '';
    paintTimeline(i);
    if (i === revPos) return;
    const live = i === revs.length - 1;
    let next = liveBoard;
    if (!live) {
      let markup = revCache.get(v.sha);
      if (!markup) {
        revRequest = new AbortController();
        const { signal } = revRequest;
        chassis.classList.add('loading');
        try {
          const res = await fetch('history/' + v.file, { signal });
          if (!res.ok) throw new Error(res.status);
          markup = await res.text();
          if (signal.aborted) return;
          revCache.set(v.sha, markup);
        } catch (err) {
          if (signal.aborted) return;
          paintTimeline(revPos);
          revisionStatus.textContent = 'Could not load ' + v.sha;
          return;
        } finally {
          if (!signal.aborted) chassis.classList.remove('loading');
        }
      }
      next = liveBoard.cloneNode(false);
      next.innerHTML = markup;
      const frame = next.firstElementChild;
      if (frame.localName === 'rect') {
        const box = next.viewBox.baseVal;
        box.x = frame.x.baseVal.value + (frame.width.baseVal.value - box.width) / 2;
      }
      next.setAttribute('inert', '');
    }
    board.replaceWith(next);
    board = next;
    rig.classList.toggle('archive', !live);
    revPos = i;
    syncTerminals();
  }

  async function initTimeline() {
    if (revs.length || timeline.hasAttribute('aria-busy')) return;
    timeline.setAttribute('aria-busy', 'true');
    revisionStatus.textContent = 'Loading history…';
    try {
      const res = await fetch('history/index.json');
      if (!res.ok) throw new Error(res.status);
      const index = await res.json();
      if (index.length < 2) throw new Error('Empty history');
      revs = index;
    } catch (err) {
      revisionStatus.textContent = 'Board history is unavailable.';
      return;
    } finally {
      timeline.removeAttribute('aria-busy');
    }
    revisionStatus.textContent = '';
    for (let i = revs.length - 1; i >= 0; i--) {
      const v = revs[i];
      const item = document.createElement('button');
      item.type = 'button';
      item.dataset.rev = i;
      item.tabIndex = -1;
      item.title = v.subject;
      const meta = document.createElement('small');
      const date = document.createElement('time');
      date.textContent = v.date;
      meta.append(v.ordinal + '/' + revs.at(-1).ordinal + ' · ' + v.sha, date);
      const subject = document.createElement('span');
      subject.textContent = v.subject;
      item.append(meta, subject);
      revisionList.appendChild(item);
    }
    revPos = revs.length - 1;
    paintTimeline(revPos);
  }

  function setHistory(on) {
    historyButton.setAttribute('aria-expanded', String(on));
    timeline.hidden = !on;
    if (on) {
      layersButton.setAttribute('aria-expanded', 'false');
      maximizeTerminal(false);
      initTimeline();
      revisionList.scrollTop = 0;
    } else {
      showRev(revs.length - 1);
    }
  }

  historyButton.addEventListener('click', () => setHistory(timeline.hidden));
  document.getElementById('history-close').addEventListener('click', function () {
    setHistory(false);
    historyButton.focus();
  });
  liveButton.addEventListener('click', () => showRev(revs.length - 1));
  revisionList.addEventListener('click', function (e) {
    const item = e.target.closest('[data-rev]');
    if (item) showRev(Number(item.dataset.rev));
  });
  document.addEventListener('keydown', function (e) {
    if (timeline.hidden || !revs.length || screenOpen() || activeShell.terminal.classList.contains('maximized')) return;
    if (e.target.closest('.rig-side, input, textarea') || e.altKey || e.ctrlKey || e.metaKey) return;
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (!delta) return;
    e.preventDefault();
    const i = Number(revisionList.querySelector('[aria-current]').dataset.rev);
    showRev(i + delta);
  });

  layersButton.addEventListener('click', function () {
    if (!timeline.hidden) setHistory(false);
    layersButton.setAttribute('aria-expanded', String(layersButton.getAttribute('aria-expanded') !== 'true'));
  });
  document.getElementById('dock-diagnostics').addEventListener('click', function () {
    if (!timeline.hidden) setHistory(false);
    layersButton.setAttribute('aria-expanded', 'false');
    toggleLp();
  });
  document.getElementById('dock-exit').addEventListener('click', toggleService);

  // The self-test is printed by the screen: the lines go both to it and to
  // the console — as on a machine with a monitor attached and SOL open. The
  // lines themselves are built from the passport, the state of the schematic
  // and the firmware settings, so a pulled memory stick shows up here too.
  // All of that lives in parts/screen.js.
  function runPost() {
    screenPost();
  }

  // @block: front_panel

  // @block: lightpath

  // Which lamp on the panel answers for which unit.
  const LP_MAP = {
    mem: '.dimm.pulled',
    cpu: '.cpu-slot.pulled',
    fan: '.fan.pulled',
    nic: '.unit[data-unit="ocp"].pulled, .unit[data-unit="eth"].pulled',
    rsr: '.riser.pulled',
    ps: '.psu.pulled',
    dasd: '.bay.pulled',
  };

  // Конфигурация, при которой машине нечем работать. Это не отказ узла, а
  // именно невозможная сборка, и на живой панели у неё своя лампа: ни одной
  // плашки памяти или ни одного процессора — стартовать не с чего.
  function badConfig() {
    const gone = sel => chassis.querySelectorAll(sel + '.pulled').length
      && chassis.querySelectorAll(sel + '.pulled').length === chassis.querySelectorAll(sel).length;
    return desktopActive ? !L.machine.training(desktopHost()).ok : !!(gone('.dimm') || gone('.cpu-slot'));
  }

  function updateFault() {
    reportParts();
    let any = false;
    // Единственная лампа, которую зажигает не вынутый узел, а строка в
    // прошивке: без окна выше четырёх гигабайт карте в райзере некуда лечь
    // своим окном памяти, и слот остаётся ненастроенным. Живая машина ставит
    // на него ровно эту лампу.
    const no4g = rig.classList.contains('nv-no4g')
                 && HW.riser.some(r => !r.empty);
    for (const key in LP_MAP) {
      const on = !!chassis.querySelector(LP_MAP[key]) || (key === 'rsr' && no4g) ||
        (key === 'ps' && L.ac() < 2) || (key === 'dasd' && L.raid.state() !== 'clean') || (key === 'nic' && state.powered && !L.net.active());
      rig.classList.toggle('fault-' + key, on);
      any = any || on;
    }
    const cnfg = badConfig() || L.hung();
    rig.classList.toggle('fault-cnfg', cnfg);
    any = any || cnfg;
    const wasAny = rig.classList.contains('has-fault');
    rig.classList.toggle('has-fault', any);
    // Ошибка защёлкивается. Узел вернули на место — лампа неисправности горит
    // дальше, пока её не сбросят кнопкой на панели диагностики: иначе о
    // ночном отказе наутро не узнал бы никто. Так и на живой машине.
    //
    // И об этом надо сказать вслух ровно один раз — в тот момент, когда
    // причина ушла, а лампа осталась. Молча горящая лампа на собранной машине
    // читается не защёлкой, а поломкой схемы.
    if (any) rig.classList.add('fault-latched');
    else if (wasAny && rig.classList.contains('fault-latched')) {
      line('fault latched · sel — прочитать журнал и снять', 'muted');
    }
    updateMains();
    tick();
  }

  // Журнал ошибок. Защёлка снимается чтением, а не только кнопкой: живая
  // машина узнаёт, что всё исправлено, когда её об этом спрашивают. Пока
  // журнал не прочитан, лампа горит — именно затем она и защёлкивается.
  // Кнопка RESET на панели остаётся: ей гасят индикацию, не читая, и это
  // разные действия. Гость, который не знает про кнопку на плате, теперь
  // выходит из горящей лампы обычной командой.
  function faultLog() {
    const rows = [];
    for (const key in LP_MAP) {
      if (rig.classList.contains('fault-' + key)) rows.push({ t: 'ACTIVE   · ' + key, c: 'err' });
    }
    if (badConfig() || L.hung()) rows.push({ t: 'ACTIVE   · cnfg', c: 'err' });
    const latched = rig.classList.contains('fault-latched');
    if (!rows.length && !latched) return [];
    if (rows.length) {
      rows.unshift({ t: 'неисправности на месте — защёлка не снята', c: 'warn' });
      return rows;
    }
    rig.classList.remove('fault-latched');
    tick();
    return [{ t: 'чинить нечего · индикация снята чтением журнала', c: 'ok' }];
  }

  // ── Входное питание ────────────────────────────────────────────────────
  // Два блока — два независимых ввода, и машина жива, пока на месте хотя бы
  // один. Вынули второй — не осталось ничего: ни хоста, ни дежурки, на
  // которой держатся BMC и порт управления. Это не поломка узла, а потеря
  // питания, поэтому и записывается отдельно — и в журнал событий тоже:
  // на живой машине наутро ищут именно эту строку.
  let mainsDown = false;
  // Что машина делала до пропажи питания — единственное, чего не восстановить
  // задним числом: к моменту возврата state.powered уже сброшен. Запоминаем
  // на входе в темноту, спрашивает это Restore on AC Power Loss.
  let poweredBeforeLoss = false;

  function updateMains() {
    const down = desktopActive && !L.ac();
    if (down === mainsDown) return;
    mainsDown = down;
    rig.classList.toggle('blackout', down);
    // Консоль — это SOL к BMC, а BMC питается от той же дежурки. Обесточили
    // машину — набирать команды стало некуда и некому.
    for (const shell of shells) shell.prompt.disabled = down;
    syncTerminals();
    if (down) {
      if (screenOpen()) closeCrt();
      rig.classList.remove('net', 'bmc', 'identify');
      poweredBeforeLoss = state.powered;
      if (state.powered) powerOff('ac');
      line('ac lost, system down hard', 'err');
      selAdd('Power Unit · power lost — оба ввода обесточены разом', 'err');
    } else {
      line('ac restored · standby', 'warn');
      selAdd('Power Unit · ac restored — дежурное питание есть', 'ok');
      // Дальше решает не схема, а прошивка: Restore on AC Power Loss. Это та
      // самая настройка, которую можно потрогать руками — вынуть оба блока и
      // вставить обратно, — и по машине сразу видно, что в ней стоит.
      acRestorePolicy(poweredBeforeLoss);
    }
  }

  // ── Saving on the invisible ────────────────────────────────────────────
  // An SVG animation repaints the scene whether or not anyone is looking at
  // it: the browser dutifully spins the fan blades in a minimised tab and
  // when the schematic has been scrolled off the screen. We put it on pause —
  // come back, and a blade carries on from the same position instead of
  // jumping.
  const chassisBox = document.querySelector('.chassis');
  let onScreen = true;
  let idleTimer;

  function boardActivity() {
    if (reduced || rig.classList.contains('dormant')) return;
    if (idleTimer) clearTimeout(idleTimer);
    else chassis.classList.remove('idle');
    idleTimer = setTimeout(function () {
      idleTimer = null;
      chassis.classList.add('idle');
    }, 5000);
  }

  ['pointermove', 'pointerdown', 'click', 'wheel', 'keydown'].forEach(function (type) {
    document.addEventListener(type, boardActivity, { capture: true, passive: true });
  });

  function dormancy() {
    // While a full-screen layer stands over the machine there is no point in
    // computing the schematic either: it is not visible, and repainting a
    // semi-transparent layer over an animating SVG is the most expensive
    // thing that can be done here.
    const dormant = document.hidden || !onScreen || screenOpen();
    rig.classList.toggle('dormant', dormant);
    if (dormant) {
      clearTimeout(idleTimer);
      idleTimer = null;
    } else boardActivity();
  }

  if (chassisBox && 'IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      onScreen = entries[entries.length - 1].isIntersecting;
      dormancy();
      // Схема появилась на экране — если сборка ждала зрителя, вот он.
      if (onScreen) onRigShown();
    }, { threshold: 0 }).observe(chassisBox);
  }
  document.addEventListener('visibilitychange', dormancy);
  boardActivity();

  // ── Uptime ─────────────────────────────────────────────────────────────
  function tick() {
    const on = rig.classList.contains('on');
    updateThermal(on && !L.hung());
    const s = upSeconds();
    const time = on ? formatUptime(s) : '--:--:--';
    let sample;
    for (const shell of shells) {
      shell.uptime.textContent = time;
      if (shell.monitor.hidden && !shell.stress) continue;
      if (!on) closeTop(shell);
      else if (!shell.terminal.hidden && (!terminalMaximized || shell === activeShell) &&
               !document.hidden && !screenOpen() && rig.matches('.service:not(.zoom)')) {
        if (shell.stress) renderStress(shell.stress);
        else {
          sample ||= topSample(s);
          renderTop(shell.monitor, sample, time);
        }
      }
    }
  }

  // ── Service mode ───────────────────────────────────────────────────────

  // Органы управления нарисованы на самой плате, а лента ревизий переписывает
  // её разметку целиком (showRev: board.innerHTML = markup). Обработчик,
  // повешенный прямо на кнопку, уезжает вместе со старым узлом — и после
  // первого же движения ползунка «Сервис» и «надеть крышку» переставали
  // нажиматься совсем. Слушаем на самой плате: она подмену переживает,
  // потому что меняются только её дети.
  // Слушаем на .rig, а не на #board. Кнопка «снять крышку» нарисована на самой
  // крышке, а крышка — отдельный svg рядом с платой, не внутри неё: клик по
  // кнопке до платы не всплывал, и снять крышку мышью было нельзя вовсе.
  // Вернуть — можно: кнопка возврата лежит на плате. Общий предок у обеих
  // один — .rig, на нём и слушаем.
  function onBoard(id, run) {
    rig.addEventListener('click', function (e) {
      if (e.target.closest('#' + id)) run();
    });
    rig.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (!e.target.closest('#' + id)) return;
      e.preventDefault();
      run();
    });
  }

  let stowTimer;
  function toggleService() {
    if (rig.matches('.service') && liveBoard.querySelector('.pick.pulled, .pick.unlatched')) {
      if (rig.matches('.opening')) return;
      if (!rig.matches('.lid-off')) return setLid(true, toggleService);
    }
    clearTimeout(stowTimer);
    rig.classList.remove('stowing');
    const on = rig.classList.toggle('service');
    sfx('click');
    serviceTools.inert = !on || screenOpen();
    syncServiceControls();
    syncAccess();
    if (on && !rig.classList.contains('zoom')) startTerminals();
    line(on ? 'service mode engaged · click a network jack for rear cables · bmc for management · help for commands' : 'service mode released',
         on ? 'warn' : 'muted');
    if (on) return;
    gesture = null;
    if (!timeline.hidden) setHistory(false);
    layersButton.setAttribute('aria-expanded', 'false');
    // The diagnostics panel does not slide out by itself: in service mode it
    // is not always wanted, and it takes up a lot of room. Closing it on the
    // way out is another matter: outside service mode there is no reason for
    // it to hang there.
    if (rig.classList.contains('lp-open')) toggleLp();
    // Лупа живёт только внутри сервисного режима: разбирает узлы он, а она
    // лишь показывает их вблизи. Раньше связь была односторонней — кнопка лупы
    // включала режим, а выключатель на плате гасил режим и оставлял машину
    // приближённой, без терминала и без разбора.
    //
    // Рекурсии здесь нет: setZoom снимает класс zoom прежде, чем сам дёрнет
    // toggleService, и его собственная проверка к этому моменту уже не
    // срабатывает.
    if (rig.classList.contains('zoom')) setZoom(false);
    // Assemble the machine completely: a unit could have been left at an
    // intermediate step too — with a drive latch flipped open or a heatsink
    // taken off.
    //
    // Возврат идёт одним общим движением: класс на время переключает узлы с
    // щелчка на кривую композиции, иначе семь узлов, сорвавшихся с места
    // разом, читаются рывком.
    hotParts = new WeakSet();
    L.emit('reassembled');
    rig.classList.add('stowing');
    stowTimer = wait(1600, function () { rig.classList.remove('stowing'); });
    chassis.querySelectorAll('.pulled, .unlatched').forEach(function (p) {
      p.classList.remove('pulled', 'opened', 'unlatched');
    });
    updateFault();
  }
  onBoard('svc-switch', toggleService);

  // @block: service

  // Выйти из сервисного режима нужно уметь всегда, а выключатель нарисован на
  // плате — то есть ровно там, где схемы может и не оказаться. Два запасных
  // выхода.
  //
  // Первый — Esc: работает, пока экран машины закрыт и пока не набирают
  // команду (там Esc свой, он гасит подсказку).
  //
  // На перехвате, и это важно: диспетчер экрана слушает того же Esc и тоже на
  // перехвате, но регистрируется ниже по файлу — значит, мы первые. Иначе
  // Esc, закрывающий BIOS Setup, к нашему обработчику доходил бы уже с
  // закрытым экраном и заодно выбрасывал из сервисного режима.
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (!rig.classList.contains('service') && !rig.classList.contains('zoom')) return;
    if (screenOpen()) return;
    const { terminal, prompt: promptInput, ghost: ghostRest, monitor } = activeShell;
    if (e.target === monitor || (e.target === promptInput && ghostRest.textContent)) return;
    if (rig.classList.contains('zoom')) setZoom(false);
    else if (terminal.classList.contains('maximized')) maximizeTerminal(false);
    else if (!timeline.hidden) {
      setHistory(false);
      historyButton.focus();
    } else if (layersButton.getAttribute('aria-expanded') === 'true') {
      layersButton.setAttribute('aria-expanded', 'false');
    } else if (e.target === promptInput) promptInput.blur();
    else toggleService();
  }, true);

  // The registry of units. Every block says for itself what it is called in
  // the log and, if it does not come apart in one motion, exactly how. This
  // used to be a ladder of ifs over types: to add a unit you had to edit the
  // shared file.
  const PICKS = [];

  // @block: fans
  // @block: memory
  // @block: drives
  // @block: cpu
  // @block: risers
  // @block: psu

  function unitName(el) {
    const kind = PICKS.find(function (k) { return k.test(el); });
    return kind ? kind.name(el) : (el.dataset.unit || 'unit');
  }

  // While service mode is off, the machine works as a business card: clicking
  // a unit follows its address. Turn SERVICE on — the same clicks take the
  // machine apart.
  chassis.addEventListener('click', function (e) {
    if (rig.classList.contains('service')) {
      const part = accessTarget(e);
      if (part) {
        e.preventDefault();
        hideLinkHint();
        return access.get(part)();
      }
      const pick = e.target.closest('.pick');
      if (!pick) return;
      e.preventDefault();
      if (!rig.matches('.lid-off:not(.archive, .assembly, .opening)')) return;
      // A unit with its own removal script — the processor, say, which comes
      // off in two steps — handles itself.
      const kind = PICKS.find(function (k) { return k.test(pick); });
      if (kind && kind.pull) {
        // Такой узел и звучит сам: только он знает, что это было — откинутая
        // защёлка, ход по направляющим или возврат в корзину. Снаружи все три
        // движения выглядят одинаково, а слышатся совершенно по-разному.
        kind.pull(pick, line);
      } else {
      // Узел, который ходит в одно движение: планка памяти, вентилятор,
      // райзер. Наружу — щелчок защёлки и ход, внутрь — ход и щелчок в конце.
        const pulled = pick.classList.toggle('pulled');
        sfxMove(pick, pulled ? 'out' : 'in');
        line((pulled ? 'removed: ' : 'inserted: ') + unitName(pick), pulled ? 'warn' : 'ok');
      }
      updateFault();
      syncLinks();
      return;
    }
    const unit = e.target.closest('.unit[data-href]');
    if (!unit) return;
    // Узлы открывают ссылки только у машины со снятой крышкой и только вне
    // лупы. Под крышкой на живой машине не нажимают ничего — её для того и
    // снимают; лупа же разглядывание, а не работа со ссылками. В обоих
    // состояниях подсказка с адресом уже не показывается, а сам переход
    // оставался: узел под закрытой крышкой молча уводил на другой сайт.
    if (!linksLive() || rig.classList.contains('zoom')) return;
    const href = unit.dataset.href;
    if (href.startsWith('mailto:')) { window.location.href = href; return; }
    // Свой раздел открываем здесь же: имя переезжает на соседнюю страницу
    // штатным переходом браузера, а он возможен только внутри одной вкладки.
    // В новой вкладке документ начинается с чистого листа, и переносить в нём
    // нечего — анимация молча пропадала, хотя обе страницы её объявляли.
    if (href.startsWith('/')) { window.location.href = href; return; }
    window.open(href, '_blank', 'noopener');
  });

  // The callouts are real <a> elements; service mode hides them in css. This
  // is the second line, and it covers a different way of pressing: css takes
  // the label out from under the pointer and out of the tab order, while here
  // the activation itself is cancelled — from the keyboard or from anywhere
  // else. Listening on .rig rather than on the labels, because the revision
  // timeline rewrites the whole board and per-label listeners would go with it.
  rig.addEventListener('click', function (e) {
    if (rig.classList.contains('service') && e.target.closest('a.callout')) e.preventDefault();
  }, true);

  // @part: term

  // ── Какой из двух видов показывать ─────────────────────────────────────
  // Кнопки переключения больше нет, и это не упрощение. Схема и карточка — не
  // два варианта на вкус, а одно и то же для разных экранов: на телефоне
  // машину не рассмотреть, там и открывать нечего, а на компьютере машина и
  // есть визитка, и прятать её за кнопкой значит показывать гостю список
  // ссылок вместо того, ради чего всё делалось.
  //
  // Порог тот же, на котором схема и так спрятана целиком в css (@media
  // 820px): держать два разных порога — верный способ получить пустую
  // страницу между ними.
  const wide = window.matchMedia('(min-width: 821px)');

  function setView(v) {
    document.body.classList.toggle('view-rig', v === 'rig');
    document.body.classList.toggle('view-card', v !== 'rig');
    // Схему показали — вот теперь и собираем, если сборка ждала своего часа.
    if (v === 'rig') onRigShown();
  }

  function pickView() {
    if (!wide.matches) {
      setZoom(false, true);
      for (const shell of shells) if (shell.stress) stopStress(shell, 'session suspended');
      updateThermal(false);
    }
    setView(wide.matches ? 'rig' : 'card');
    if (screenOpen()) shadow(wide.matches);
  }

  setView(wide.matches ? 'rig' : 'card');
  // Окно можно растянуть и сузить, и вид обязан пойти за ним: иначе на
  // повёрнутом планшете остаётся то, что для этой ширины не годится.
  wide.addEventListener('change', pickView);



  // ── Лупа ───────────────────────────────────────────────────────────────
  // Тот же сервисный режим, но без консоли: узлы разобраны и подписаны, а
  // место приборов отдано машине. Смотреть — не то же, что работать.
  //
  // Отдельного «режима зума» со своей логикой разбора здесь нет нарочно:
  // разбирает узлы сервисный режим, и делать это второй раз означало бы
  // держать две копии одного поведения.
  const zoomBtn = document.getElementById('zoom-btn');
  const ZOOM_STEPS = [1, 1.6, 2.4];
  const stage = rigBody.querySelector('.stage');
  let zoomStep = 0;
  let zoomAnim;
  let queuedZoom;
  let flight = [];

  function cancelZoom() {
    zoomAnim?.cancel();
    zoomAnim = queuedZoom = null;
  }

  function applyZoom(step) {
    zoomStep = step;
    stage.style.width = step ? `calc(var(--rig-w) * ${ZOOM_STEPS[step]})` : '';
    rig.classList.toggle('zoom-max', zoomStep === ZOOM_STEPS.length - 1);
  }

  // ── Перелёт ────────────────────────────────────────────────────────────
  // Раскладка в лупе другая целиком: машина уходит из грида в поле во весь
  // экран, шапка — в левый верхний угол, и разницу между этими местами
  // переходом не взять, position и display не интерполируются. Поэтому
  // положение меряется до и после, разница выдаётся трансформацией, а
  // снимается она уже переходом: узел не перепрыгивает на новое место, а
  // доезжает до него.
  //
  // Летят вместе — сцена, имя и должность. Порознь это три отдельных переезда
  // в одном кадре, и глаз читает их не как смену режима, а как сбой раскладки.
  //
  // Саму раскладку при этом меняем без перехода. Колонка приборов в этот
  // момент погашена, и её отъезд всё равно никто не увидит, а мерить конечное
  // положение надо по готовой раскладке — иначе перелёт целится туда, откуда
  // колонка ещё только уезжает, и машина в конце дёргается вбок.
  const FLY = 550;
  const FLY_SEL = '.stage, .rig-id h2, .rig-id .bio';

  function moveFrom(el, before, after, duration, delay = 0) {
    const dx = before.left - after.left, dy = before.top - after.top;
    const scale = before.width / after.width;
    return el.animate({
      transformOrigin: ['0 0', '0 0'],
      transform: ['translate(' + dx + 'px,' + dy + 'px) scale(' + scale + ')', 'none']
    }, { duration: duration - delay, delay, fill: 'backwards', easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }

  function endFlight() {
    for (const animation of flight) {
      animation.onfinish = null;
      animation.cancel();
    }
    flight = [];
    rig.classList.remove('zooming', 'zoom-shift');
  }

  function changeMode(on) {
    rig.classList.toggle('zoom', on);
    document.body.classList.toggle('zoom', on);
    applyZoom(0);
    if (!on) armZoom(false);
    if (rig.classList.contains('service') !== on) toggleService();
    rigBody.scrollTo(0, 0);
  }

  function setZoom(on, immediate = false) {
    if (!immediate && on === rig.classList.contains('zoom')) return;
    const parts = immediate || reduced ? [] : Array.from(rig.querySelectorAll(FLY_SEL),
      el => ({ el, before: el.getBoundingClientRect() }));
    endFlight();
    cancelZoom();
    endDrag();
    hideLinkHint();
    zoomBtn.setAttribute('aria-pressed', String(on));
    if (immediate) { changeMode(on); return; }
    line(on ? 'inspect: on · shift + клик — приблизить · esc — выход'
            : 'inspect: off', 'muted');
    if (reduced) { changeMode(on); return; }
    rig.classList.add('zoom-shift', 'zooming');
    rigBody.style.transition = 'none';
    changeMode(on);
    for (const p of parts) p.after = p.el.getBoundingClientRect();
    rigBody.style.transition = '';
    for (const p of parts) {
      if (p.before.width && p.after.width) flight.push(moveFrom(p.el, p.before, p.after, FLY));
    }
    if (flight.length) flight[0].onfinish = endFlight;
    else endFlight();
  }

  zoomBtn.addEventListener('click', function () {
    setZoom(!rig.classList.contains('zoom'));
  });

  // ── shift ──────────────────────────────────────────────────────────────
  // Приближает не всякий щелчок, а щелчок с shift. Простой щелчок в этом
  // режиме занят: им машину возят, и приближение на него садилось поверх —
  // рука дрогнула, отпустила, и схема прыгнула на ступень вместо того, чтобы
  // остаться там, куда её привезли.
  //
  // Клавишу видно на трёх приборах сразу: курсор становится лупой, рамка
  // вокруг слова shift в подсказке загорается, и щелчок начинает работать.
  function zoomHint() {
    const last = zoomStep === ZOOM_STEPS.length - 1;
    return { key: 'shift', text: ' + клик — ' + (last ? 'к общему виду' : 'приблизить') + ' ',
             scheme: '· ×' + ZOOM_STEPS[zoomStep] };
  }

  function armZoom(on) {
    rig.classList.toggle('shifted', on && rig.classList.contains('zoom'));
    if (linkHint) linkHint.classList.toggle('armed', on);
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Shift') armZoom(true);
  });
  document.addEventListener('keyup', function (e) {
    if (e.key === 'Shift') armZoom(false);
  });
  // Отпустить клавишу можно и в другом окне — тогда keyup сюда не придёт, и
  // курсор остался бы лупой над полем, которое уже не приближает.
  window.addEventListener('blur', function () { armZoom(false); });

  // Щелчок по полю приближает ещё на ступень, а с последней возвращает к
  // первой. Точка под курсором при этом остаётся на месте: без этого
  // приближение уводит взгляд с того, на что смотрели.
  // ── Приближение ────────────────────────────────────────────────────────
  const ZOOM_MS = 340;
  const ZOOM_HANDOFF_MS = 34;

  let centre;
  function rememberCentre() {
    centre = [(rigBody.scrollLeft + rigBody.clientWidth / 2 - stage.offsetLeft) / stage.offsetWidth,
              (rigBody.scrollTop + rigBody.clientHeight / 2 - stage.offsetTop) / stage.offsetHeight];
  }

  rigBody.addEventListener('scroll', function () {
    if (zoomStep && wide.matches) rememberCentre();
  }, { passive: true });

  window.addEventListener('resize', function () {
    cancelZoom();
    if (!zoomStep || !wide.matches) return;
    rigBody.scrollTo(stage.offsetLeft + centre[0] * stage.offsetWidth - rigBody.clientWidth / 2,
                     stage.offsetTop + centre[1] * stage.offsetHeight - rigBody.clientHeight / 2);
    rememberCentre();
  });

  async function advanceZoom(event) {
    const step = ((queuedZoom?.step ?? zoomStep) + 1) % ZOOM_STEPS.length;
    const motion = zoomAnim;
    if (queuedZoom) {
      queuedZoom = { step, event };
      return;
    }
    if (motion?.playState !== 'running') return zoomTo(step, event);
    queuedZoom = { step, event };
    motion.pause();
    try { await motion.ready; } catch { return; }
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    if (zoomAnim === motion) zoomTo(queuedZoom.step, queuedZoom.event, ZOOM_HANDOFF_MS);
  }

  function zoomTo(step, event, delay) {
    const { clientX: cx, clientY: cy } = event;
    const before = stage.getBoundingClientRect();
    const tilted = flight.length && board.contains(event.target);
    const x = tilted ? event.offsetX / board.clientWidth : (cx - before.left) / before.width;
    const y = tilted ? event.offsetY / board.clientHeight : (cy - before.top) / before.height;
    cancelZoom();
    if (flight.length) {
      for (const a of chassis.getAnimations()) if (a.transitionProperty === 'transform') a.finish();
      endFlight();
      before.x = cx - before.width * x;
      before.y = cy - before.height * y;
    }
    applyZoom(step);
    const rect = stage.getBoundingClientRect();
    rigBody.scrollTo(rigBody.scrollLeft + rect.left + rect.width * x - cx,
                     rigBody.scrollTop + rect.top + rect.height * y - cy);
    if (zoomStep) rememberCentre();
    if (!reduced) zoomAnim = moveFrom(stage, before, stage.getBoundingClientRect(), ZOOM_MS, delay);
    if (linkHint?.classList.contains('on')) placeHint(zoomHint(), cx, cy);
  }

  rigBody.addEventListener('click', function (e) {
    if (dragClick && e.detail) {
      dragClick = false;
    } else {
      if (!rig.classList.contains('zoom') || !e.shiftKey || screenOpen() ||
          e.target.closest('a, button, [role="button"], input, textarea')) return;
      advanceZoom(e);
    }
    e.preventDefault();
    e.stopPropagation();
  }, true);

  // Возят машину курсором, как фотографию. Порог в три пикселя отделяет
  // перетаскивание от щелчка: без него всякая попытка приблизить уезжала бы
  // вбок на дрожание руки.
  let drag = null;
  let dragClick = false;
  rigBody.addEventListener('pointerdown', function (e) {
    dragClick = false;
    if (!rig.classList.contains('zoom') || e.button || !e.isPrimary || screenOpen()) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY,
             left: rigBody.scrollLeft, top: rigBody.scrollTop, moved: false };
  });
  rigBody.addEventListener('pointermove', function (e) {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved) {
      if (Math.abs(dx) + Math.abs(dy) < 3) return;
      drag.moved = true;
      rigBody.setPointerCapture(e.pointerId);
      rig.classList.add('dragging');
      hideLinkHint();
    }
    rigBody.scrollTo(drag.left - dx, drag.top - dy);
  });
  function endDrag(e) {
    if (!drag || (e?.pointerId != null && drag.id !== e.pointerId)) return;
    dragClick = drag.moved && e?.type === 'pointerup';
    if (rigBody.hasPointerCapture(drag.id)) rigBody.releasePointerCapture(drag.id);
    drag = null;
    rig.classList.remove('dragging');
  }
  rigBody.addEventListener('pointerup', endDrag);
  rigBody.addEventListener('pointercancel', endDrag);
  rigBody.addEventListener('lostpointercapture', endDrag);
  rigBody.addEventListener('pointerleave', function (e) {
    if (!drag?.moved) endDrag(e);
  });
  window.addEventListener('blur', endDrag);

  // ── Part numbers of the units ──────────────────────────────────────────
  // Clicking the hash copies it and opens the commit: on a real board a part
  // number is looked up the same way, only in a paper catalogue.
  chassis.addEventListener('click', function (e) {
    const stamp = e.target.closest('a.stamp');
    if (!stamp) return;
    e.preventDefault();
    e.stopPropagation();
    const sha = stamp.dataset.sha;
    if (navigator.clipboard) navigator.clipboard.writeText(sha).catch(function () {});
    line('p/n ' + sha + ' скопирован · открываю коммит', 'ok');
    window.open(stamp.getAttribute('href'), '_blank', 'noopener');
  }, true);   // on capture: otherwise the click goes into taking the machine apart

  // ── Tying a unit to its label ──────────────────────────────────────────
  // The highlight goes both ways: unit ↔ its callout. A class instead of
  // :hover, because the elements sit in different branches of the tree.
  // Кольцо наведения переезжает к узлу и берёт габарит у него самого: своей
  // геометрии у него нет и быть не должно — блоки двигают детали, и второй
  // экземпляр координат промахивался бы на первой же правке. Корзина дисков
  // при этом обводится одним кольцом на восемь отсеков: узлов там восемь, а
  // ссылка одна, и рамка обводит то, куда она ведёт.
  const spotRings = chassis.querySelector('.spot-rings');
  const RING_PAD = 7;
  // Порог слияния соседних рамок. Между отсеками корзины тридцать единиц,
  // между банками памяти сто восемьдесят, между сокетами сто шестьдесят: шаг
  // в шестьдесят отделяет «стоит вплотную» от «стоит в другом конце платы».
  const RING_GAP = 60;

  function ringBoxes(group) {
    const out = [];
    chassis.querySelectorAll('#board [data-group="' + group + '"]').forEach(function (n) {
      const b = n.getBBox();
      out.push([b.x, b.y, b.x + b.width, b.y + b.height]);
    });
    // Рамки, стоящие вплотную, сливаются в одну: восемь отсеков корзины — это
    // одна корзина, и ссылка у них одна. Восемь колец на ней читались бы
    // решёткой, а не обводкой того, куда ведёт бирка. Банки памяти и сокеты
    // стоят порознь и своими кольцами и остаются.
    for (let merged = true; merged;) {
      merged = false;
      for (let i = 0; i < out.length && !merged; i++) {
        for (let j = i + 1; j < out.length && !merged; j++) {
          const a = out[i], b = out[j];
          if (a[0] < b[2] + RING_GAP && b[0] < a[2] + RING_GAP &&
              a[1] < b[3] + RING_GAP && b[1] < a[3] + RING_GAP) {
            out[i] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]),
                      Math.max(a[2], b[2]), Math.max(a[3], b[3])];
            out.splice(j, 1);
            merged = true;
          }
        }
      }
    }
    return out;
  }

  function ringTo(group) {
    if (!spotRings) return;
    // Цвет берём у бирки этого же узла: там он уже объявлен переменной, и
    // таблица «узел — цвет сервиса» остаётся в одном месте, в ink.py.
    const tag = chassis.querySelector('[data-for="' + group + '"]');
    spotRings.style.setProperty('--accent',
      tag ? tag.style.getPropertyValue('--accent') : '');
    spotRings.textContent = '';
    ringBoxes(group).forEach(function (b) {
      const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      r.setAttribute('class', 'spot-ring');
      r.setAttribute('x', b[0] - RING_PAD);
      r.setAttribute('y', b[1] - RING_PAD);
      r.setAttribute('width', b[2] - b[0] + RING_PAD * 2);
      r.setAttribute('height', b[3] - b[1] + RING_PAD * 2);
      r.setAttribute('rx', 9);
      spotRings.appendChild(r);
    });
  }

  function lit(group, on) {
    // Под крышкой не зажигаем ничего: подсветка осталась бы под листом, и
    // получалось бы взаимодействие вслепую — курсор узел находит, а показать
    // это некуда. Гасить наоборот можно всегда: крышку могли вернуть, пока
    // узел был подсвечен.
    if (on && !rig.classList.contains('lid-off')) return;
    chassis.querySelectorAll('[data-group="' + group + '"]').forEach(function (n) {
      n.classList.toggle('lit', on);
    });
    chassis.querySelectorAll('[data-for="' + group + '"]').forEach(function (n) {
      n.classList.toggle('lit', on);
    });
    if (on && !rig.classList.contains('service')) ringTo(group);
    rig.classList.toggle('spot', on);
  }
  chassis.querySelectorAll('[data-group], [data-for]').forEach(function (n) {
    const g = n.dataset.group || n.dataset.for;
    n.addEventListener('mouseenter', function () { lit(g, true); });
    n.addEventListener('mouseleave', function () { lit(g, false); });
  });

  // @part: hw

  // @part: fs

  // @part: net

  // @part: top

  // @part: screen

  // ── Start-up ───────────────────────────────────────────────────────────
  const first = !state.visited && !L.read('chassis', null);
  const restoredAt = Date.now();
  if (state.powered && (!Number.isSafeInteger(state.bootAt) || state.bootAt <= 0 || state.bootAt > restoredAt)) {
    state.bootAt = restoredAt;
  }
  state.visited = true; save();

  // The cover. A visitor should not have to guess that it needs taking off:
  // on the first visit it comes off by itself. Putting it back is done by a
  // button on the board, next to the service mode switch.
  function setLid(off, after) {
    // Тишина, если крышка уже в этом положении: setLid зовут и при
    // восстановлении состояния из localStorage, где хода нет и звучать нечему.
    const changed = rig.classList.contains('lid-off') !== off;
    if (changed && (desktopActive || first)) sfxLid(off);
    rig.classList.toggle('lid-off', off);
    const slide = changed && off && !reduced && (desktopActive || first) &&
      document.getElementById('lid').getAnimations().find(a => a.transitionProperty === 'translate');
    if (slide) rig.classList.add('opening');
    const moved = state.lid !== off;
    state.lid = off; save();
    if (desktopActive) syncAccess();
    if (moved && desktopActive && !L.host()?.mobile) L.emit('part', { kind: 'lid', id: 0, out: off, powered: state.powered, message: off ? 'Cover removed' : 'Cover installed' });
    syncServiceControls();
    if (slide) {
      const clear = () => {
        rig.classList.remove('opening');
        syncServiceControls();
        if (desktopActive) syncAccess();
        if (rig.matches('.lid-off')) after?.();
      };
      slide.finished.then(clear, clear);
    } else after?.();
  }
  // Обе кнопки крышки нарисованы на плате, значит слушаем их так же, как
  // выключатель сервисного режима, — через саму плату.
  function bindLid(id, off, msg) {
    onBoard(id, function () {
      if (rig.matches('.assembly, .opening')) return;
      if (!off && liveBoard.getAnimations({ subtree: true }).some(a =>
          a.transitionProperty === 'transform' && a.effect.target.closest('.pick'))) {
        line('Wait for the component to stop moving.', 'warn');
        return;
      }
      setLid(off);
      line(msg, 'muted');
    });
  }
  const assembleBtn = document.getElementById('assemble-btn');
  if (assembleBtn) {
    assembleBtn.addEventListener('click', function () {
      line('power off · re-seating all units …', 'muted');
      reassemble();
    });
  }

  bindLid('lid-remove', true, 'cover removed');
  bindLid('lid-on', false, 'cover in place');

  if (first && !reduced) rig.classList.add('ready');
  else wait(260, function () { rig.classList.add('ready'); });

  if (first && !reduced) {
    // Первый заход целиком: закрытая машина, с неё сходит крышка, и узлы
    // садятся по расписанию. Всё это ждёт, пока схему покажут: визитка
    // открывается карточкой, и до нажатия на кнопку сервера машина стоит
    // разобранной — иначе смотреть на её сборку гость приходит к шапочному
    // разбору.
    armAssembly(function () {
      line('chassis empty · fans and psu first', 'muted');
      wait(3000, function () { line('cpu seated · dimms by channel', 'muted'); });
      wait(5100, function () { line('risers in · drives last', 'muted'); });
      assemble();
    });
  } else {
    finishAssembly();
    setLid(true);
  }

  if (first && !reduced) {
    // The full entrance, as in the rack: standby power is applied, the BMC
    // initialises and the button blinks fast — pressing it does nothing. Once
    // it is done the blinking slows down, and from there a human is the one
    // who switches the machine on.
    state.powered = false; save();
    setPower('init');
    line('standby power applied', 'muted');
    line('uefi/bmc init …', 'muted');
    tick();
    wait(2600, function () {
      line('bmc ready · press power', 'ok');
      setPower('standby');
      tick();
    });
  } else if (state.powered) {
    setPower('on');
    rig.classList.add('net', 'bmc');
    line('session restored', 'muted');
    line('system ready', 'ok');
    tick();
  } else {
    setPower('standby');
    line('standby · bmc only', 'muted');
    tick();
  }

  const socketsLab = [];
  for (const [kind, selector, attr] of [
    ['cpu', '.cpu-slot', 'cpu'], ['sink', '.cpu-slot', 'cpu'], ['fan', '.fan[data-fan]', 'fan'],
    ['psu', '.psu[data-psu]', 'psu'], ['dimm', '.dimm[data-dimm]', 'dimm'],
    ['disk', '.bay.pick[data-unit]', 'unit'], ['riser', '.riser[data-riser]', 'riser']
  ]) {
    for (const node of liveBoard.querySelectorAll(selector)) {
      const raw = node.dataset[attr];
      const id = kind === 'dimm' ? raw : Number(raw.replace(/^hdd/, ''));
      if (kind === 'disk' && !L.raid.drive(id)) continue;
      socketsLab.push({ kind, node, id, flag: kind === 'cpu' ? 'opened' : 'pulled', out: false });
    }
  }
  function desktopHost() {
    const missing = { cpu: [], sink: [], fan: [], psu: [], dimm: [], disk: [], riser: [] };
    for (const { kind, node, id, flag } of socketsLab) if (node.classList.contains(flag)) missing[kind].push(id);
    const running = state.powered && !L.hung();
    const { mode, pxe, netStack, above4g, vmedia } = nv;
    return { powered: state.powered, running, mobile: false, lid: state.lid, missing,
      load: running ? thermal.load : 0, heat: thermal.heat, watts: mainsDown ? 0 : metric('power').v,
      rpm: state.powered && missing.fan.length < HW.fan.n ? fanRpmNow(nv) : 0, nv: { mode, pxe, netStack, above4g, vmedia } };
  }
  function reportParts() {
    if (!desktopActive || L.host()?.mobile) return;
    for (const unit of socketsLab) {
      const { node, kind, id, flag } = unit;
      const out = node.classList.contains(flag);
      if (unit.out === out) continue;
      unit.out = out;
      const hot = state.powered && !L.hung() && ['fan', 'disk', 'psu'].includes(kind);
      if (hot && out) hotParts.add(node);
      L.emit('part', { kind, id, out, powered: state.powered, message: kind.toUpperCase() + ' ' + id + (out ? ' removed' : ' installed') });
      if (hot && !out && hotParts.delete(node)) {
        window.unlockBadge?.('swap');
        if (kind === 'psu' && L.ac() === 2) window.unlockBadge?.('uptime');
      }
    }
  }
  const access = new Map();
  function bindAccess(node, label, action) {
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', label);
    node.setAttribute('tabindex', '-1');
    access.set(node, action);
    node.addEventListener('keydown', e => {
      if (!serviceReady() || !['Enter', ' '].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      action();
    });
  }
  for (const port of liveBoard.querySelectorAll('.port-locator')) {
    const name = port.dataset.iface;
    bindAccess(port, name + ' · Rear panel', () => L.rear(name));
  }
  bindAccess(liveBoard.querySelector('[data-unit="bmc"]'), 'BMC · Remote management', () => L.management());
  for (const bay of liveBoard.querySelectorAll('.bay.pick')) {
    const id = Number(bay.dataset.unit.slice(3));
    bindAccess(bay.querySelector('.drive-body'), 'Replace SSD in bay ' + id, () => {
      if (!bay.classList.contains('pulled')) return;
      const old = L.raid.drive(id).serial;
      if (!confirm('Replace ' + old + ' in carrier ' + id + '? The new SSD is blank.')) return;
      if (L.raid.replace(id)) line('Bay ' + id + ' · fitted ' + L.raid.drive(id).serial, 'ok');
      else line('Keep this drive. The array needs it to recover.', 'warn');
    });
  }
  function accessTarget(e) {
    if (!serviceReady()) return;
    const node = e.target.closest('.port-locator, [data-unit="bmc"], .bay.pulled .drive-body');
    if (access.has(node)) return node;
  }
  function syncAccess() {
    for (const node of access.keys()) {
      const visible = !node.matches('.drive-body') || node.closest('.bay.pulled');
      node.setAttribute('tabindex', visible && serviceReady() ? '0' : '-1');
    }
  }
  function syncLinks() {
    for (const { kind, id, node } of socketsLab) {
      if (kind === 'psu') node.classList.toggle('no-input', !L.net.feed(id));
      if (kind === 'disk') node.classList.toggle('failed', L.raid.drive(id).failed);
    }
    for (const port of liveBoard.querySelectorAll('.port-locator')) port.classList.toggle('link-down', !L.net.up(port.dataset.iface));
    liveBoard.querySelector('[data-unit="bmc"]').classList.toggle('link-down', !L.bmc());
    syncAccess();
    rig.classList.toggle('halted', L.hung());
  }
  function labInventory(source) {
    const h = desktopHost();
    if (source === 'bmc' ? !L.bmc() : source === 'os' ? !h.running : !h.powered) return '';
    L.emit('inventory', { source, signature: L.signature(h) });
    return [HW.board.model + ' · ' + cpuState(nv).sockets + ' CPU · ' + dimmState().gb + ' GB',
      (HW.fan.n - h.missing.fan.length) + ' fans · ' + (HW.psu.n - h.missing.psu.length) + ' PSU',
      ...HW.bay.filter(b => !b.filler && !h.missing.disk.includes(b.bay)).map(b => 'Bay ' + b.bay + ': ' + L.raid.drive(b.bay).serial)].join('\n');
  }
  desktopActive = true;
  L.connect('desktop', {
    host: desktopHost, inspect: labInventory,
    restore(h) {
      if (first && !reduced) return;
      nv = loadNv();
      state.powered = h.powered;
      state.lid = !!h.lid;
      rig.classList.toggle('lid-off', state.lid);
      for (const s of socketsLab) {
        s.out = Array.isArray(h.missing[s.kind]) && h.missing[s.kind].includes(s.id);
        s.node.classList.toggle(s.flag, s.out);
        if (s.kind === 'disk') s.node.classList.toggle('unlatched', s.out);
      }
      setPower(state.powered ? 'on' : 'standby');
      save();
    },
    power(on, reason) {
      if (state.powered === on || (on && rig.classList.contains('init'))) return;
      if (on && nv.powerOnPw) document.getElementById('management').close();
      if (on) powerOn(reason); else powerOff(reason);
    },
    resetting: () => rig.classList.contains('bmc-reset'),
    log(e) { selAdd(e.message, e.level); if (e.type === 'fault' || e.type === 'thermal') line(e.message, e.level); },
    sync() { syncLinks(); updateFault(); }
  });
  window.setInterval(() => { if (!L.host()?.mobile) tick(); }, 1000);
})();
