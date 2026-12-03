/* ===== 1. CONFIG ===== */
const CFG = { LEN: 5, TRIES: 6, FLIP_MS: 500, STEP_MS: 300 };
// Экономика: награда = WIN + PER_LEFT за каждую неиспользованную попытку
const ECO = { START: 30, WIN: 10, PER_LEFT: 2, RANDOM: 15, CHOSEN: 25, KEY: 'five-letters-wallet' };
const MQ = matchMedia('(prefers-reduced-motion: reduce)');
const EPOCH = new Date(2026, 0, 1);   // точка отсчёта «Слова дня»
const KB_ROWS = ['йцукенгшщзхъ', 'фывапролджэ', 'ячсмитьбю'];
const RANK = { absent: 1, present: 2, correct: 3 };
const LABEL = { correct: 'на своём месте', present: 'есть в слове, но на другом месте', absent: 'нет в слове' };

const VALID = new Set([...ANSWERS, ...ALLOWED]);

/* ===== 3. STATE ===== */
const ST = { hard: false, cb: false, noAnim: false, sound: false };            // настройки
const S = { mode: 'daily', answer: '', last: '', guesses: [], results: [], current: '', status: 'playing', busy: false, keys: {}, dayKey: '', dayNo: 0, counted: false, hints: {}, reward: 0 };
// Кошелёк переживает перезагрузку: баланс, оплаченное «Слово дня» и купленные в нём подсказки
const WALLET = { coins: ECO.START, paidDay: '', hintDay: '', hints: {} };
try {
  const w = JSON.parse(localStorage.getItem(ECO.KEY));
  if (w && Number.isFinite(w.coins)) Object.assign(WALLET, w);
} catch (e) { /* хранилище недоступно — монеты живут до закрытия страницы */ }
const saved = { daily: null, random: null };                                    // снимки партий по режимам
const STATS = { played: 0, wins: 0, streak: 0, best: 0, dist: [0, 0, 0, 0, 0, 0], lastWin: 0 };
const timers = new Set();
const tiles = [], rows = [], keyEls = {};
const $ = id => document.getElementById(id);
let modalAction = null, dayTimer = 0, audioCtx = null;
const reduced = () => MQ.matches || ST.noAnim;
const clone = o => ({ ...o, guesses: [...o.guesses], results: o.results.map(r => [...r]), keys: { ...o.keys }, hints: { ...o.hints }, busy: false });

/* ===== Сохранение ===== */
// Всё хранилище обёрнуто в try/catch: без него игра работает, но ничего не запоминает
const STORE = { stats: 'five-letters-stats', settings: 'five-letters-settings', daily: 'five-letters-daily' };
function load(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* без сохранения */ }
}
const isCount = v => Number.isInteger(v) && v >= 0;

function loadData() {
  const st = load(STORE.settings);
  if (st) for (const k in ST) if (typeof st[k] === 'boolean') ST[k] = st[k];
  const s = load(STORE.stats);
  if (s) {
    for (const k of ['played', 'wins', 'streak', 'best', 'lastWin']) if (isCount(s[k])) STATS[k] = s[k];
    if (Array.isArray(s.dist) && s.dist.length === CFG.TRIES && s.dist.every(isCount)) STATS.dist = [...s.dist];
  }
}
// Прогресс «Слова дня»: пишется сразу после принятой попытки, чтобы перезагрузка её не отменяла
function saveDaily() {
  if (S.mode !== 'daily') return;
  save(STORE.daily, { key: S.dayKey, word: S.answer, guesses: S.guesses, counted: S.counted, reward: S.reward });
}
function restoreDaily() {
  const o = freshState('daily'), d = load(STORE.daily);
  if (!d || d.key !== o.dayKey || d.word !== o.answer || !Array.isArray(d.guesses)) return o;
  o.guesses = d.guesses.filter(g => typeof g === 'string' && /^[а-я]{5}$/.test(g)).slice(0, CFG.TRIES);
  o.results = o.guesses.map(g => evaluateGuess(g, o.answer));
  o.guesses.forEach((g, i) => updateKeys(g, o.results[i], o.keys));
  if (o.guesses.includes(o.answer)) o.status = 'won';
  else if (o.guesses.length >= CFG.TRIES) o.status = 'lost';
  o.counted = d.counted === true;
  o.reward = isCount(d.reward) ? d.reward : 0;
  return o;
}

/* ===== 4. LOGIC ===== */
// Чистая функция: два прохода, корректно обрабатывает повторяющиеся буквы
function evaluateGuess(guess, answer) {
  const res = Array(5).fill('absent');
  const left = {};
  for (let i = 0; i < 5; i++) {
    if (guess[i] === answer[i]) res[i] = 'correct';
    else left[answer[i]] = (left[answer[i]] || 0) + 1;
  }
  for (let i = 0; i < 5; i++) {
    if (res[i] === 'correct') continue;
    if (left[guess[i]] > 0) { res[i] = 'present'; left[guess[i]]--; }
  }
  return res;
}

function later(fn, ms) {
  const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
  timers.add(id);
}
function clearTimers() { timers.forEach(clearTimeout); timers.clear(); }

// «Слово дня»: локальная дата, индекс = дни от EPOCH по модулю длины ANSWERS
const dayNum = d => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
function today() {
  const no = dayNum(new Date()) - dayNum(EPOCH), n = ANSWERS.length;
  return { no, key: String(no), word: ANSWERS[((no % n) + n) % n] };
}

function pickAnswer() {
  let w;
  do { w = ANSWERS[Math.floor(Math.random() * ANSWERS.length)]; } while (w === S.last);
  S.last = w;
  return w;
}

function freshState(mode) {
  const t = today();
  const o = { mode, answer: mode === 'daily' ? t.word : pickAnswer(), dayKey: t.key, dayNo: t.no, guesses: [], results: [], current: '', status: 'playing', busy: false, keys: {}, counted: false, hints: {}, reward: 0 };
  if (mode === 'daily' && WALLET.hintDay === t.key) {   // вернуть уже оплаченные подсказки
    o.hints = { ...WALLET.hints };
    Object.values(o.hints).forEach(ch => { o.keys[ch] = 'correct'; });
  }
  return o;
}
function applyState(o) { Object.assign(S, clone(o)); buildBoard(); renderKeys(); renderMode(); }
function resetUi() { clearTimers(); $('toasts').textContent = ''; closeModal(); }

function setMode(mode) {
  if (S.busy || mode === S.mode) return;
  resetUi();
  saved[S.mode] = clone(S);
  let next = saved[mode];
  if (mode === 'daily' && (!next || next.dayKey !== today().key)) next = restoreDaily();
  if (mode === 'random' && !next) next = freshState('random');
  applyState(next);
}
function newRandom() {
  if (S.busy) return;
  resetUi();
  if (S.mode === 'daily') saved.daily = clone(S);
  applyState(freshState('random'));
}
// Смена дня при открытой игре: проверяем по таймеру, при возврате на вкладку и по фокусу
function checkDay() {
  if (S.mode !== 'daily' || S.dayKey === today().key) return;
  resetUi();
  saved.daily = null;
  applyState(freshState('daily'));
  toast('Наступил новый день — новое слово!', 2500);
}
function scheduleMidnight() {
  clearTimeout(dayTimer);
  const n = new Date(), next = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, 0, 0, 1);
  dayTimer = setTimeout(() => { checkDay(); scheduleMidnight(); }, next - n);
}

function addLetter(ch) {
  if (S.busy || S.status !== 'playing' || S.current.length >= CFG.LEN) return;
  S.current += ch;
  const r = S.guesses.length;
  renderRow(r);
  tone('key');
  const t = tiles[r][S.current.length - 1];
  t.classList.add('pop');
  t.addEventListener('animationend', () => t.classList.remove('pop'), { once: true });
}

function delLetter() {
  if (S.busy || S.status !== 'playing' || !S.current) return;
  S.current = S.current.slice(0, -1);
  renderRow(S.guesses.length);
}

// Сложный режим: зелёные буквы на своих местах, жёлтые обязаны присутствовать
function hardError(g) {
  const need = {};
  for (let r = 0; r < S.guesses.length; r++) {
    const cnt = {};
    for (let i = 0; i < 5; i++) {
      const p = S.guesses[r][i], s = S.results[r][i];
      if (s === 'correct' && g[i] !== p) return `${i + 1}-я буква должна быть «${p.toUpperCase()}»`;
      if (s !== 'absent') cnt[p] = (cnt[p] || 0) + 1;
    }
    for (const c in cnt) need[c] = Math.max(need[c] || 0, cnt[c]);
  }
  for (const c in need) if ([...g].filter(x => x === c).length < need[c]) return `Слово должно содержать «${c.toUpperCase()}»`;
  return '';
}

function submit() {
  if (S.busy || S.status !== 'playing') return;
  const r = S.guesses.length;
  const bad = S.current.length < CFG.LEN ? 'Не хватает букв' : !VALID.has(S.current) ? 'Нет такого слова' : (ST.hard ? hardError(S.current) : '');
  if (bad) { toast(bad); shake(r); tone('err'); return; }
  const guess = S.current, res = evaluateGuess(guess, S.answer);
  S.guesses.push(guess); S.results.push(res); S.current = ''; S.busy = true;
  saveDaily();
  renderRow(r, false);
  reveal(r, res, () => {
    updateKeys(guess, res);
    renderKeys();
    S.busy = false;
    announce(`Попытка ${r + 1}. ` + res.map((s, i) => guess[i].toUpperCase() + ' — ' + LABEL[s]).join('; '));
    const won = guess === S.answer, lost = !won && S.guesses.length >= CFG.TRIES;
    if (won || lost) { S.status = won ? 'won' : 'lost'; record(won); }
    renderInfo();
    if (S.status === 'playing') renderRow(S.guesses.length);
    if (won) { bounce(r); tone('win'); later(endGame, reduced() ? 0 : 1400); }
    else if (lost) later(endGame, 400);
  });
}

// Цвет клавиши только повышается: зелёный > жёлтый > серый
function updateKeys(guess, res, keys = S.keys) {
  [...guess].forEach((ch, i) => {
    if (RANK[res[i]] > (RANK[keys[ch]] || 0)) keys[ch] = res[i];
  });
}

/* --- Монеты и подсказки --- */
function saveWallet() {
  try { localStorage.setItem(ECO.KEY, JSON.stringify(WALLET)); } catch (e) { /* без сохранения */ }
}
function renderWallet() {
  $('coins').textContent = WALLET.coins;
  $('walletBtn').setAttribute('aria-label', `Монеты: ${WALLET.coins}. Купить подсказку`);
}
// Буква на позиции i уже известна: куплена или отмечена зелёным
const isKnown = i => i in S.hints || S.results.some(r => r[i] === 'correct');
const unknown = () => [0, 1, 2, 3, 4].filter(i => !isKnown(i));

function buyHint(i, price) {
  if (S.busy || S.status !== 'playing' || isKnown(i) || WALLET.coins < price) return;
  const ch = S.answer[i];
  WALLET.coins -= price;
  S.hints[i] = ch;
  S.keys[ch] = 'correct';
  if (S.mode === 'daily') { WALLET.hintDay = S.dayKey; WALLET.hints = { ...S.hints }; }
  saveWallet(); renderWallet(); renderKeys(); renderRow(S.guesses.length); renderInfo();
  closeModal();
  const msg = `${i + 1}-я буква — «${ch.toUpperCase()}»`;
  toast(msg, 2500); announce(msg); tone('correct');
}

function showShop() {
  if (S.busy) return;
  const have = `<p>У вас монет: <b>${WALLET.coins}</b></p>`;
  const rules = `<p class="note">За победу: ${ECO.WIN} монет и ещё ${ECO.PER_LEFT} за каждую неиспользованную попытку. «Слово дня» оплачивается один раз в день.</p>`;
  const free = unknown();
  let body;
  if (S.status !== 'playing') body = '<p>Партия окончена. Подсказки доступны во время игры.</p>';
  else if (!free.length) body = '<p>Все буквы уже известны.</p>';
  else {
    const btn = (act, text, price) => `<button class="alt buy" data-act="${act}"${WALLET.coins < price ? ' disabled' : ''}>${text} — ${price} <i class="coin" aria-label="монет"></i></button>`;
    body = btn('random', 'Случайная буква', ECO.RANDOM) + btn('choose', 'Выбрать клетку', ECO.CHOSEN) +
      (WALLET.coins < ECO.RANDOM ? '<p>Пока не хватает монет.</p>' : '');
  }
  showModal('Подсказки', have + body + rules, 'Закрыть', null);
}

function showCells() {
  const cells = [0, 1, 2, 3, 4].map(i => {
    const known = isKnown(i);
    return `<button class="cell" data-act="cell" data-i="${i}" aria-label="${i + 1}-я буква${known ? ', уже известна' : ''}"${known ? ' disabled' : ''}>${known ? S.answer[i].toUpperCase() : i + 1}</button>`;
  }).join('');
  showModal('Какую букву открыть?', `<p>Стоимость: ${ECO.CHOSEN} монет.</p><div class="cells">${cells}</div>`, 'Отмена', null);
}

function payReward() {
  if (S.mode === 'daily') {
    if (WALLET.paidDay === S.dayKey) return 0;
    WALLET.paidDay = S.dayKey;
  }
  const sum = ECO.WIN + ECO.PER_LEFT * (CFG.TRIES - S.guesses.length);
  WALLET.coins += sum;
  saveWallet(); renderWallet();
  return sum;
}

function record(won) {
  if (S.counted) return;
  S.counted = true;
  S.reward = won ? payReward() : 0;
  // статистика и отметка «учтено» записываются вместе (в конце функции)
  STATS.played++;
  if (won) {
    STATS.wins++; STATS.streak++; STATS.best = Math.max(STATS.best, STATS.streak);
    STATS.dist[S.guesses.length - 1]++; STATS.lastWin = S.guesses.length;
  } else { STATS.streak = 0; STATS.lastWin = 0; }
  save(STORE.stats, STATS);
  saveDaily();
}

function plural(n) { return n === 1 ? 'попытку' : n < 5 ? 'попытки' : 'попыток'; }

const EMOJI = { correct: '🟩', present: '🟨', absent: '⬛' };
function shareText() {
  const title = S.mode === 'daily' ? `Пять букв — слово дня №${S.dayNo + 1}` : 'Пять букв — случайное слово';
  const score = S.status === 'won' ? S.guesses.length : 'X';
  return `${title} ${score}/${CFG.TRIES}\n\n` + S.results.map(r => r.map(s => EMOJI[s]).join('')).join('\n');
}
// Копирование: Clipboard API → execCommand → окно с текстом для ручного копирования
async function shareResult() {
  const text = shareText();
  try { await navigator.clipboard.writeText(text); toast('Результат скопирован'); return; } catch (e) { /* пробуем запасной путь */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;opacity:0';
  document.body.append(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove();
  if (ok) { toast('Результат скопирован'); return; }
  showModal('Скопируйте результат', `<textarea class="share" readonly rows="8" aria-label="Результат">${text}</textarea>`, 'Закрыть', null);
  $('mb').querySelector('textarea').select();
}

function applySettings() {
  const r = document.documentElement;
  r.dataset.cb = ST.cb ? '1' : '0';
  r.dataset.anim = ST.noAnim ? 'off' : 'on';
}

// Звук через Web Audio API; по умолчанию выключен, контекст создаётся по требованию
function tone(kind) {
  if (!ST.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const seq = { key: [[520, .04]], correct: [[880, .09]], present: [[660, .09]], absent: [[330, .09]], err: [[160, .18]], win: [[523, .12], [659, .12], [784, .12], [1047, .25]] }[kind] || [];
    let t = audioCtx.currentTime;
    seq.forEach(([f, d]) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = kind === 'err' ? 'square' : 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(.001, t); g.gain.exponentialRampToValueAtTime(.12, t + .01); g.gain.exponentialRampToValueAtTime(.001, t + d);
      o.connect(g); g.connect(audioCtx.destination); o.start(t); o.stop(t + d + .02);
      t += d;
    });
  } catch (e) { /* звук недоступен — игра работает без него */ }
}

/* ===== 5. RENDER ===== */
function buildBoard() {
  const b = $('board');
  b.textContent = '';
  tiles.length = 0; rows.length = 0;
  for (let r = 0; r < CFG.TRIES; r++) {
    const row = document.createElement('div');
    row.className = 'row'; row.setAttribute('role', 'row');
    const line = [];
    for (let c = 0; c < CFG.LEN; c++) {
      const t = document.createElement('div');
      t.className = 'tile'; t.setAttribute('role', 'gridcell');
      row.append(t); line.push(t);
    }
    b.append(row); rows.push(row); tiles.push(line);
    renderRow(r);
  }
  renderInfo();
}

function renderRow(r, withStatus = true) {
  const done = r < S.guesses.length;
  const word = done ? S.guesses[r] : (r === S.guesses.length ? S.current : '');
  tiles[r].forEach((t, c) => {
    const typed = word[c] || '';
    const hint = !typed && r === S.guesses.length && S.status === 'playing' ? S.hints[c] || '' : '';
    const ch = typed || hint;
    t.dataset.h = hint ? '1' : '';
    const st = done && withStatus ? S.results[r][c] : '';
    t.textContent = ch.toUpperCase();
    t.dataset.f = typed ? '1' : '';
    t.dataset.s = st;
    t.setAttribute('aria-label', ch ? ch.toUpperCase() + (hint ? ', подсказка' : st ? ', ' + LABEL[st] : '') : 'пусто');
  });
}

function renderMode() {
  $('tabDaily').setAttribute('aria-pressed', S.mode === 'daily');
  $('tabRandom').setAttribute('aria-pressed', S.mode === 'random');
}

// Строка состояния над табло: режим и номер попытки
function renderInfo() {
  const letters = [0, 1, 2, 3, 4].map(i => isKnown(i) ? S.answer[i].toUpperCase() : '·');
  $('known').textContent = letters.join('');
  $('known').setAttribute('aria-label', 'Известные буквы: ' + letters.map(l => l === '·' ? 'неизвестно' : l).join(', '));
  $('infoL').textContent = S.mode === 'daily' ? `Слово дня №${S.dayNo + 1}` : 'Случайное слово';
  $('infoR').textContent = S.status === 'won' ? 'Слово угадано' : S.status === 'lost' ? 'Слово не угадано' : `Попытка ${Math.min(S.guesses.length + 1, CFG.TRIES)} из ${CFG.TRIES}`;
}

function mkKey(k, text, label, wide) {
  const b = document.createElement('button');
  b.className = 'key' + (wide ? ' wide' : '');
  b.dataset.k = k; b.textContent = text; b.setAttribute('aria-label', label);
  keyEls[k] = b;
  return b;
}

function buildKeys() {
  const kb = $('kb');
  kb.textContent = '';
  KB_ROWS.forEach((letters, i) => {
    const row = document.createElement('div');
    row.className = 'krow';
    if (i === 2) row.append(mkKey('Enter', 'ВВОД', 'Ввод', true));
    [...letters].forEach(ch => row.append(mkKey(ch, ch.toUpperCase(), ch.toUpperCase())));
    if (i === 2) row.append(mkKey('Back', '⌫', 'Стереть', true));
    kb.append(row);
  });
}

function renderKeys() {
  for (const k in keyEls) {
    const s = S.keys[k];
    if (s) { keyEls[k].dataset.s = s; keyEls[k].setAttribute('aria-label', k.toUpperCase() + ', ' + LABEL[s]); }
    else { delete keyEls[k].dataset.s; if (k.length === 1) keyEls[k].setAttribute('aria-label', k.toUpperCase()); }
  }
}

// Переворот плиток с задержкой; цвет применяется на середине переворота
function reveal(r, res, done) {
  const step = reduced() ? 0 : CFG.STEP_MS, half = reduced() ? 0 : CFG.FLIP_MS / 2;
  res.forEach((s, i) => {
    const t = tiles[r][i];
    later(() => t.classList.add('flip'), i * step);
    later(() => {
      t.dataset.s = s;
      t.setAttribute('aria-label', S.guesses[r][i].toUpperCase() + ', ' + LABEL[s]);
      tone(s);
    }, i * step + half);
  });
  later(done, reduced() ? 0 : 4 * step + CFG.FLIP_MS);
}

function bounce(r) {
  tiles[r].forEach((t, i) => {
    t.classList.remove('flip');
    t.style.setProperty('--d', (reduced() ? 0 : i * 100) + 'ms');
    t.classList.add('bounce');
  });
}

function shake(r) {
  const row = rows[r];
  row.classList.remove('shake');
  void row.offsetWidth;
  row.classList.add('shake');
  row.addEventListener('animationend', () => row.classList.remove('shake'), { once: true });
}

function toast(msg, ms = 1500) {
  const d = document.createElement('div');
  d.className = 'toast';
  d.textContent = msg;
  $('toasts').prepend(d);
  setTimeout(() => d.remove(), ms);
}
function announce(t) { $('sr').textContent = t; }   // сообщение для скринридеров (aria-live)

function showModal(title, html, btn, action) {
  $('mt').textContent = title;
  $('mb').innerHTML = html;
  $('mbtn').textContent = btn;
  modalAction = action;
  $('modal').hidden = false;
  $('mbtn').focus();
}
function closeModal() {
  if ($('modal').hidden) return;
  $('modal').hidden = true;
  if (document.activeElement) document.activeElement.blur();   // чтобы Enter снова отправлял слово
}

function endGame() {
  const won = S.status === 'won', n = S.guesses.length;
  const msg = won ? `<p>Вы угадали слово за ${n} ${plural(n)}.</p><p>${S.reward ? `<i class="coin"></i> <b>+${S.reward}</b>, всего монет: ${WALLET.coins}` : 'Монеты за это «Слово дня» уже получены.'}</p>` : `<p>Загаданное слово: <b>${S.answer.toUpperCase()}</b></p>`;
  const acts = '<button class="alt" data-act="share">Поделиться</button><button class="alt" data-act="stats">Статистика</button>';
  announce(won ? `Победа! Слово угадано за ${n} ${plural(n)}.` : `Поражение. Загаданное слово: ${S.answer}.`);
  showModal(won ? 'Победа! 🎉' : 'Не угадали', msg + acts, S.mode === 'daily' ? 'Случайное слово' : 'Новая игра', newRandom);
}

function showStats() {
  const p = STATS.played, pct = p ? Math.round(100 * STATS.wins / p) : 0, mx = Math.max(1, ...STATS.dist);
  const num = (v, l) => `<div class="num"><b>${v}</b><span>${l}</span></div>`;
  const bars = STATS.dist.map((v, i) => `<div class="hist"><span>${i + 1}</span><div class="trk"><i${STATS.lastWin === i + 1 ? ' class="cur"' : ''} style="width:${Math.max(9, 100 * v / mx)}%">${v}</i></div></div>`).join('');
  const share = S.status !== 'playing' ? '<button class="alt" data-act="share">Поделиться результатом</button>' : '';
  showModal('Статистика', `<div class="nums">${num(p, 'сыграно')}${num(pct + '%', 'побед')}${num(STATS.streak, 'серия')}${num(STATS.best, 'лучшая')}</div><h3>Победы по числу попыток</h3>${bars}${share}<p class="note">Статистика хранится в этом браузере.</p>`, 'Закрыть', null);
}

function showSettings() {
  const row = (k, t, d) => `<label class="set"><span><b>${t}</b><small>${d}</small></span><input type="checkbox" data-set="${k}"${ST[k] ? ' checked' : ''}></label>`;
  showModal('Настройки',
    row('hard', 'Сложный режим', 'Найденные подсказки нужно использовать в следующих попытках') +
    row('cb', 'Режим для дальтоников', 'Контрастные цвета: оранжевый и синий') +
    row('noAnim', 'Отключить анимации', 'Без переворота плиток и тряски') +
    row('sound', 'Звук', 'Короткие сигналы при вводе и проверке'), 'Готово', null);
}

function showHelp() {
  showModal('Как играть', `
    <img class="avatar" src="img/icon.svg" width="72" height="72" alt="">
    <p>Угадайте слово из 5 букв за 6 попыток. После каждой попытки плитки меняют цвет.</p>
    <div class="ex">
      <div class="tile" data-f="1" data-s="correct">К</div>
      <div class="tile" data-f="1" data-s="present">О</div>
      <div class="tile" data-f="1" data-s="absent">Т</div>
    </div>
    <ul>
      <li><b>Зелёная</b> — буква стоит на своём месте.</li>
      <li><b>Жёлтая</b> — буква есть в слове, но на другом месте.</li>
      <li><b>Серая</b> — такой буквы в слове нет.</li>
    </ul>
    <p>За отгаданное слово начисляются монеты. На них можно открыть случайную букву (${ECO.RANDOM}) или букву в выбранной клетке (${ECO.CHOSEN}).</p>
    <p>«Слово дня» одинаково для всех в этот день. Буква «ё» считается как «е».</p>`, 'Играть', null);
}

/* ===== 6. INPUT ===== */
function handleKey(k) {
  if (k === 'Enter') submit();
  else if (k === 'Back') delLetter();
  else addLetter(k);
}

function onKeyDown(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (!$('modal').hidden) {
    if (e.key === 'Escape') closeModal();
    else if (e.key === 'Tab') {   // фокус остаётся внутри окна
      const f = [...$('modal').querySelectorAll('button:not(:disabled),input,textarea')], i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i === f.length - 1 ? 0 : i + 1)].focus();
    }
    return;
  }
  if (e.key === 'Enter') {
    if (e.target.closest && e.target.closest('button')) return;
    e.preventDefault(); submit();
  } else if (e.key === 'Backspace') {
    delLetter();
  } else {
    // Английская раскладка не проходит проверку; «ё» → «е»
    const ch = e.key.toLowerCase().replace('ё', 'е');
    if (/^[а-я]$/.test(ch)) addLetter(ch);
  }
}

function bindInput() {
  $('kb').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    handleKey(b.dataset.k);
    b.blur();
  });
  document.addEventListener('keydown', onKeyDown);
  const on = (id, fn) => $(id).addEventListener('click', e => { fn(); e.currentTarget.blur(); });
  on('walletBtn', showShop); on('hintBtn', showShop); on('helpBtn', showHelp); on('statsBtn', showStats); on('setBtn', showSettings);
  on('tabDaily', () => setMode('daily')); on('tabRandom', () => setMode('random')); on('newBtn', newRandom);
  $('mbtn').addEventListener('click', () => { const a = modalAction; closeModal(); if (a) a(); });
  $('modal').addEventListener('click', e => { if (e.target === $('modal')) closeModal(); });
  $('mb').addEventListener('click', e => {
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const act = a.dataset.act;
    if (act === 'share') shareResult();
    else if (act === 'stats') showStats();
    else if (act === 'choose') showCells();
    else if (act === 'cell') buyHint(Number(a.dataset.i), ECO.CHOSEN);
    else if (act === 'random') {
      const free = unknown();
      buyHint(free[Math.floor(Math.random() * free.length)], ECO.RANDOM);
    }
  });
  $('mb').addEventListener('change', e => {
    const k = e.target.dataset.set;
    if (!k) return;
    ST[k] = e.target.checked;
    save(STORE.settings, ST);
    applySettings();
    if (k === 'sound') tone('key');
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDay(); });
  window.addEventListener('focus', checkDay);
}

/* ===== 7. INIT ===== */
buildKeys();
bindInput();
loadData();
applySettings();
renderWallet();
applyState(restoreDaily());
// Страницу закрыли во время переворота плиток — доучитываем законченную партию
if (S.status !== 'playing' && !S.counted) { record(S.status === 'won'); renderInfo(); }
scheduleMidnight();
if (!S.guesses.length) showHelp();
