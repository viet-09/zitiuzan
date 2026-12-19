import { activateModalDialog } from './modal-dialog.js';
import { STROKE_CREDIT, STROKE_FEEDBACK, matchStroke, resamplePolyline } from './kanji-stroke-match.js';
import { formatHanViet, hanVietOf, loadHanViet } from './kanji-hanviet.js';

/**
 * How much of the model the pad shows (v54): trace over the whole faint character, follow
 * only the next stroke, or write from memory with a hint on request. Strokes are checked
 * for place, order and direction in all three; the model shows once the character is done.
 */
export const WRITING_MODES = Object.freeze([
  { id: 'trace', label: 'Tô theo mẫu', hint: 'Tô theo chữ mờ, đúng thứ tự nét. Nét sai chỗ hoặc sai chiều sẽ không được nhận.' },
  { id: 'guide', label: 'Từng nét', hint: 'Chỉ hiện nét tiếp theo. Nhớ hình chữ, theo đúng thứ tự nét.' },
  { id: 'recall', label: 'Tự viết', hint: 'Viết từ trí nhớ. Bí thì bấm “Gợi ý nét”. Viết xong, chữ mẫu hiện ra để so.' },
]);

/** The line said when a character is finished, from how it went. */
export function writingSummary({ total = 0, misses = 0, hints = 0, mode = 'trace' } = {}) {
  if (!total) return '';
  const parts = [`Xong cả ${total} nét`];
  if (misses) parts.push(`${misses} lần viết lại nét`);
  if (hints) parts.push(`${hints} lần gợi ý`);
  if (mode === 'recall' && !misses && !hints) return `Xong cả ${total} nét, viết đúng từ trí nhớ!`;
  if (!misses && !hints) return `Xong cả ${total} nét. Viết rất tốt!`;
  return `${parts.join(' · ')}.`;
}

/**
 * A character written from memory, self-graded once the model shows (v55), as an answer on
 * the kanji's own recall card: written → Good (Hard when a hint was used or strokes had to
 * be redone), not written → Again. Tracing and stroke-by-stroke are practice, not recall,
 * and are never graded.
 */
export function writingGrade({ wrote = false, misses = 0, hints = 0 } = {}) {
  if (!wrote) return 'again';
  return hints > 0 || misses > 0 ? 'hard' : 'good';
}

let activePad = null;
let strokeDataPromise = null;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

/**
 * KanjiVG stroke outlines for the whole curriculum, fetched once per session.
 * Half a megabyte is far too much to ship in the app shell for a pad most
 * visits never open, so it loads when the pad does.
 */
function loadStrokeData() {
  if (!strokeDataPromise) {
    strokeDataPromise = fetch('data/kanji-strokes.json')
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
  }
  return strokeDataPromise;
}

/**
 * Sample an SVG path into a polyline in 0..1 character space.
 *
 * The browser already knows how to walk a bezier, so the data file keeps
 * KanjiVG's `d` strings verbatim and this asks the DOM for the points instead
 * of reimplementing curve maths.
 */
function samplePath(d, viewBox, count) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${viewBox} ${viewBox}`);
  svg.style.position = 'absolute';
  svg.style.width = '0';
  svg.style.height = '0';
  svg.style.overflow = 'hidden';
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  svg.appendChild(path);
  document.body.appendChild(svg);
  try {
    const total = path.getTotalLength();
    if (!Number.isFinite(total) || total <= 0) return [];
    return Array.from({ length: count }, (_, index) => {
      const point = path.getPointAtLength((total * index) / (count - 1));
      return { x: point.x / viewBox, y: point.y / viewBox };
    });
  } catch {
    return [];
  } finally {
    svg.remove();
  }
}

function pointerPoint(event, canvas) {
  const rect = canvas.getBoundingClientRect();
  const pressure = event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : 0.5;
  return {
    x: (event.clientX - rect.left) * (canvas.width / rect.width),
    y: (event.clientY - rect.top) * (canvas.height / rect.height),
    width: 7 + pressure * 13,
  };
}

function drawSegment(context, from, to) {
  context.beginPath();
  context.moveTo(from.x, from.y);
  context.lineTo(to.x, to.y);
  context.lineWidth = (from.width + to.width) / 2;
  context.stroke();
}

export function openKanjiWritingPad({ character = '', trigger = null } = {}) {
  if (typeof document === 'undefined') return null;
  activePad?.close();

  const kanji = [...String(character).trim()][0] || '字';
  const titleId = `kanji-writing-title-${Date.now()}`;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay kanji-writing-overlay active';
  overlay.innerHTML = `
    <section class="modal-card kanji-writing-card" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
      <header class="modal-header">
        <div>
          <p class="profile-modal__eyebrow">LUYỆN NÉT TRÊN TABLET</p>
          <h2 id="${titleId}">Luyện viết <span lang="ja">${escapeHtml(kanji)}</span></h2>
        </div>
        <button type="button" class="modal-close" data-writing-action="close" aria-label="Đóng bảng luyện viết">×</button>
      </header>
      <div class="modal-body kanji-writing-body">
        <p class="kanji-writing-meta" data-writing-meta hidden></p>
        <fieldset class="kanji-writing-modes" data-writing-modes>
          <legend class="sr-only">Cách luyện</legend>
          ${WRITING_MODES.map((mode, position) => `<label class="kanji-writing-mode"><input type="radio" name="${titleId}-mode" value="${mode.id}" data-writing-mode${position === 0 ? ' checked' : ''}><span>${mode.label}</span></label>`).join('')}
        </fieldset>
        <p class="kanji-writing-hint" data-writing-hint>Dùng bút, ngón tay hoặc chuột. Nét bút sẽ thay đổi nhẹ theo lực nhấn.</p>
        <p class="kanji-writing-status" data-writing-status role="status" aria-live="polite"></p>
        <div class="kanji-writing-grade" data-writing-grade hidden>
          <p id="${titleId}-grade">So với chữ mẫu, bạn có tự viết đúng chữ này không?</p>
          <div class="kanji-writing-grade__actions" role="group" aria-labelledby="${titleId}-grade">
            <button type="button" class="study-btn" data-writing-action="grade-yes">Viết được</button>
            <button type="button" class="study-btn" data-writing-action="grade-no">Chưa viết được</button>
          </div>
        </div>
        <div class="kanji-writing-sheet" data-mode="trace">
          <span class="kanji-writing-guide" lang="ja" aria-hidden="true">${escapeHtml(kanji)}</span>
          <canvas class="kanji-writing-canvas" width="512" height="512" aria-label="Vùng viết chữ ${escapeHtml(kanji)}"></canvas>
        </div>
        <p class="kanji-credit" data-writing-credit hidden>${STROKE_CREDIT}</p>
      </div>
      <footer class="modal-footer kanji-writing-actions">
        <button type="button" class="profile-skip-btn" data-writing-action="undo" aria-label="Xóa nét vừa viết">↶ Nét trước</button>
        <button type="button" class="profile-skip-btn" data-writing-action="clear" aria-label="Làm sạch bảng viết">Xóa bảng</button>
        <button type="button" class="profile-skip-btn" data-writing-action="peek" hidden>Gợi ý nét</button>
        <button type="button" class="profile-skip-btn" data-writing-action="demo" hidden>Xem thứ tự nét</button>
        <button type="button" class="complete-modal-btn" data-writing-action="close">Xong</button>
      </footer>
    </section>`;
  document.body.appendChild(overlay);

  const canvas = overlay.querySelector('canvas');
  const context = canvas.getContext('2d');
  const sheet = overlay.querySelector('.kanji-writing-sheet');
  const statusEl = overlay.querySelector('[data-writing-status]');
  const hintEl = overlay.querySelector('[data-writing-hint]');
  const metaEl = overlay.querySelector('[data-writing-meta]');
  const peekButton = overlay.querySelector('[data-writing-action="peek"]');
  const demoButton = overlay.querySelector('[data-writing-action="demo"]');
  const strokes = [];
  let mode = 'trace';
  let misses = 0;
  let hints = 0;
  let peekUntil = 0;
  let peekTimer = 0;
  let demoFrame = 0;
  /** Reduced motion: the numbered model stays on the sheet until the next stroke. */
  let demoStill = false;
  /** Expected strokes in writing order, in 0..1 space. Empty = freeform mode. */
  let guideStrokes = [];
  let currentStroke = null;
  let modalDialog = null;
  let closed = false;
  /** The kanji's recall card ({ key, lessonId, prompt, correctAnswer }), once looked up. */
  let recallCard = null;
  let graded = false;
  const gradeEl = overlay.querySelector('[data-writing-grade]');

  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.strokeStyle = '#141210';

  const guided = () => guideStrokes.length > 0;

  function setStatus(message, kind = '') {
    statusEl.textContent = message;
    statusEl.dataset.tone = kind;
  }

  const finished = () => guided() && strokes.length >= guideStrokes.length;

  function progressMessage() {
    if (!guided()) return '';
    if (finished()) return writingSummary({ total: guideStrokes.length, misses, hints, mode });
    return `Nét ${strokes.length + 1}/${guideStrokes.length}`;
  }

  function clearCanvas() {
    context.clearRect(0, 0, canvas.width, canvas.height);
  }

  const canvasPoints = (stroke) => stroke.map((point) => ({
    x: point.x * canvas.width,
    y: point.y * canvas.height,
  }));

  function tracePath(points) {
    context.beginPath();
    context.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1)) context.lineTo(point.x, point.y);
    context.stroke();
  }

  /**
   * The whole character, faint, drawn from the very strokes that are being
   * checked.
   *
   * The tracing outline used to be a font glyph centred in the sheet, which
   * could never line up with KanjiVG's 109-unit box: a font has its own em
   * square and side bearings, and the two were sized independently. Drawing
   * both from one source makes a mismatch impossible rather than tuned away.
   */
  function drawGhost() {
    // Tracing shows it all along; the other modes show it once the character is done,
    // so the learner can compare their own character with the model.
    if (!guided() || (mode !== 'trace' && !finished())) return;
    context.save();
    context.strokeStyle = 'rgba(20, 18, 16, .13)';
    context.lineWidth = 11;
    for (const stroke of guideStrokes) {
      const points = canvasPoints(stroke);
      if (points.length >= 2) tracePath(points);
    }
    context.restore();
  }

  /** The next expected stroke, faint, with a dot at the point to start from. */
  function drawGuide() {
    if (!guided() || finished()) return;
    if (mode === 'recall' && Date.now() >= peekUntil) return;
    const points = canvasPoints(guideStrokes[strokes.length]);
    if (points.length < 2) return;

    context.save();
    context.strokeStyle = 'rgba(196, 64, 48, .55)';
    context.lineWidth = 9;
    context.setLineDash([14, 10]);
    tracePath(points);

    context.setLineDash([]);
    context.fillStyle = 'rgba(196, 64, 48, .7)';
    context.beginPath();
    context.arc(points[0].x, points[0].y, 9, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }

  /** The model with each stroke's number at its start (the reduced-motion stroke order). */
  function drawNumbered() {
    context.save();
    context.strokeStyle = 'rgba(196, 64, 48, .45)';
    context.lineWidth = 9;
    context.fillStyle = 'rgba(196, 64, 48, .95)';
    context.font = '700 26px system-ui, sans-serif';
    guideStrokes.forEach((stroke, position) => {
      const points = canvasPoints(stroke);
      if (points.length < 2) return;
      tracePath(points);
      context.fillText(String(position + 1), Math.min(canvas.width - 30, points[0].x + 8), Math.max(28, points[0].y - 6));
    });
    context.restore();
  }

  function redraw() {
    clearCanvas();
    if (demoStill) drawNumbered();
    drawGhost();
    drawGuide();
    strokes.forEach((stroke) => {
      if (stroke.length === 1) drawSegment(context, stroke[0], stroke[0]);
      for (let index = 1; index < stroke.length; index += 1) {
        drawSegment(context, stroke[index - 1], stroke[index]);
      }
    });
  }

  /** Flash the sheet so a rejected stroke reads as rejected, not as a glitch. */
  function rejectStroke(reason) {
    misses += 1;
    setStatus(STROKE_FEEDBACK[reason] || STROKE_FEEDBACK['wrong-place'], 'error');
    sheet.classList.remove('is-rejected');
    // Reading offsetWidth restarts the animation when two strokes in a row miss.
    void sheet.offsetWidth;
    sheet.classList.add('is-rejected');
    redraw();
  }

  /** The self-grade shows once a character written from memory is done (and has a card). */
  function updateGrade() {
    const show = Boolean(recallCard) && !graded && mode === 'recall' && finished();
    gradeEl.hidden = !show;
  }

  function commitStroke(points) {
    strokes.push(points);
    redraw();
    setStatus(progressMessage(), strokes.length >= guideStrokes.length ? 'done' : 'ok');
    updateGrade();
  }

  async function recordGrade(wrote) {
    if (!recallCard || graded) return;
    graded = true;
    gradeEl.hidden = true;
    const { learningState } = await import('./learning-state.js');
    learningState.recordReview({
      key: recallCard.key, lessonId: recallCard.lessonId, categoryId: 'kanji', prompt: recallCard.prompt, correctAnswer: recallCard.correctAnswer,
      correct: wrote, grade: writingGrade({ wrote, misses, hints }), source: 'flashcard',
      selectedAnswer: wrote ? 'Viết được' : 'Chưa viết được', now: new Date(),
    });
    setStatus(wrote ? `Đã ghi vào lịch ôn của chữ ${kanji}: viết được.` : `Đã ghi vào lịch ôn của chữ ${kanji}: chữ này sẽ quay lại sớm.`, 'done');
    overlay.querySelector('[data-writing-action="clear"]')?.focus();
  }

  /** Accept the finished stroke, or throw it away with a reason why. */
  function judgeStroke(points) {
    if (!guided()) {
      strokes.push(points);
      return;
    }
    const expected = guideStrokes[strokes.length];
    const drawn = points.map((point) => ({ x: point.x / canvas.width, y: point.y / canvas.height }));
    const verdict = matchStroke(drawn, expected);
    if (verdict.ok) commitStroke(points);
    else rejectStroke(verdict.reason);
  }

  function stopDemo() {
    cancelAnimationFrame(demoFrame);
    demoFrame = 0;
  }

  /** Draws the model stroke by stroke, in writing order, then gives the sheet back. */
  function playDemo() {
    if (!guided()) return;
    stopDemo();
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      demoStill = true;
      redraw();
      setStatus(`Thứ tự ${guideStrokes.length} nét được đánh số trên bảng. Bắt đầu viết là số tự ẩn.`);
      return;
    }
    const perStroke = 520;
    const started = performance.now();
    setStatus(`Thứ tự ${guideStrokes.length} nét…`);
    const frame = (now) => {
      if (closed) return;
      const elapsed = now - started;
      redraw();
      context.save();
      context.strokeStyle = 'rgba(196, 64, 48, .8)';
      context.lineWidth = 11;
      guideStrokes.forEach((stroke, position) => {
        const progress = Math.min(1, Math.max(0, (elapsed - position * perStroke) / perStroke));
        if (!progress) return;
        const points = canvasPoints(stroke);
        tracePath(points.slice(0, Math.max(2, Math.ceil(points.length * progress))));
      });
      context.restore();
      if (elapsed < guideStrokes.length * perStroke + 300) demoFrame = requestAnimationFrame(frame);
      else {
        demoFrame = 0;
        redraw();
        setStatus(progressMessage());
      }
    };
    demoFrame = requestAnimationFrame(frame);
  }

  function setMode(next) {
    mode = WRITING_MODES.some((entry) => entry.id === next) ? next : 'trace';
    sheet.dataset.mode = mode;
    if (guided()) hintEl.textContent = WRITING_MODES.find((entry) => entry.id === mode).hint;
    peekButton.hidden = !(guided() && mode === 'recall');
    peekUntil = 0;
    redraw();
    setStatus(progressMessage());
    updateGrade();
  }

  function close() {
    if (closed) return;
    closed = true;
    stopDemo();
    clearTimeout(peekTimer);
    modalDialog?.release();
    overlay.remove();
    if (activePad?.element === overlay) activePad = null;
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 && event.pointerType !== 'pen') return;
    if (finished()) return;
    event.preventDefault();
    if (demoFrame || demoStill) {
      stopDemo();
      demoStill = false;
      redraw();
    }
    // Same reason as js/kanji-sheet.js: a throwing capture must not cost the
    // learner their stroke.
    currentStroke = [pointerPoint(event, canvas)];
    try { canvas.setPointerCapture?.(event.pointerId); } catch { /* draw without it */ }
    drawSegment(context, currentStroke[0], currentStroke[0]);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!currentStroke) return;
    event.preventDefault();
    const next = pointerPoint(event, canvas);
    drawSegment(context, currentStroke[currentStroke.length - 1], next);
    currentStroke.push(next);
  });
  const finishStroke = (event) => {
    if (!currentStroke) return;
    event.preventDefault();
    const points = currentStroke;
    currentStroke = null;
    try {
      if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    } catch { /* never held it */ }
    judgeStroke(points);
    if (!guided()) redraw();
  };
  canvas.addEventListener('pointerup', finishStroke);
  canvas.addEventListener('pointercancel', finishStroke);
  // Same as the sheet: a pen drag is a text drag to the browser unless told
  // otherwise, and the selection highlight lands on top of the writing.
  sheet.addEventListener('selectstart', (event) => event.preventDefault());
  sheet.addEventListener('dragstart', (event) => event.preventDefault());

  overlay.addEventListener('click', (event) => {
    const action = event.target.closest('[data-writing-action]')?.dataset.writingAction;
    if (action === 'grade-yes' || action === 'grade-no') {
      void recordGrade(action === 'grade-yes');
    } else if (action === 'undo') {
      strokes.pop();
      redraw();
      setStatus(progressMessage());
      updateGrade();
    } else if (action === 'clear') {
      strokes.length = 0;
      currentStroke = null;
      misses = 0;
      hints = 0;
      redraw();
      setStatus(progressMessage());
      updateGrade();
    } else if (action === 'peek') {
      if (!guided() || finished()) return;
      hints += 1;
      peekUntil = Date.now() + 1600;
      redraw();
      setStatus(`Gợi ý nét ${strokes.length + 1}/${guideStrokes.length}.`);
      clearTimeout(peekTimer);
      peekTimer = setTimeout(() => { if (!closed) redraw(); }, 1650);
    } else if (action === 'demo') {
      playDemo();
    } else if (action === 'close' || event.target === overlay) {
      close();
    }
  });

  overlay.addEventListener('change', (event) => {
    if (event.target.matches('[data-writing-mode]')) setMode(event.target.value);
  });

  modalDialog = activateModalDialog(overlay, {
    trigger,
    initialFocus: overlay.querySelector('[aria-label="Đóng bảng luyện viết"]'),
    onEscape: close,
  });
  activePad = { element: overlay, close };

  // Guided mode arrives asynchronously. Until it does the pad behaves exactly
  // as it always did, so a slow network never blocks practice.
  void loadStrokeData().then((data) => {
    if (closed) return;
    const paths = data?.strokes?.[kanji];
    if (!Array.isArray(paths) || !paths.length) return;
    const viewBox = Number(data.viewBox) || 109;
    guideStrokes = paths
      .map((d) => samplePath(d, viewBox, 24))
      .filter((points) => points.length >= 2);
    if (!guideStrokes.length) return;
    // The font glyph would sit at its own size and position next to the real
    // outline, so it steps aside once the outline is available.
    sheet.dataset.guided = 'true';
    demoButton.hidden = false;
    overlay.querySelector('[data-writing-credit]').hidden = false;
    setMode(mode);
    // The kanji's own recall card, for the self-grade of a character written from memory.
    void import('./kanji-data.js').then((module) => module.loadKanjiIndex()).then(({ index }) => {
      const entry = index?.kanji?.get(kanji);
      if (closed || !entry?.key) return;
      recallCard = { key: entry.key, lessonId: entry.lessonId, prompt: entry.prompt, correctAnswer: entry.correctAnswer };
      updateGrade();
    }).catch(() => {});
    void loadHanViet().then(() => {
      if (closed) return;
      const reading = formatHanViet(hanVietOf(kanji));
      metaEl.textContent = [`${guideStrokes.length} nét`, reading].filter(Boolean).join(' · ');
      metaEl.hidden = false;
    });
  });

  return activePad;
}
