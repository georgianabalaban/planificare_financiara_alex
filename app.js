/* ============================================================================
   Planificator Capital & Independență Financiară
   Motor de calcul + interfață. Vanilla JS, fără dependențe, rulează din file://
   ============================================================================ */
'use strict';

/* ----------------------------------------------------------------------------
   1. CONFIGURARE IMPLICITĂ (preluată din fișierele Excel ale familiei)
   Sumele de bază sunt LUNARE (EUR). Procentele se stochează ca zecimale (0.04 = 4%).
---------------------------------------------------------------------------- */
const DEFAULT_STATE = {
  settings: {
    currency: '€',
    startValue: 300000,   // Valoare Start
    years: 65,            // Orizont = anii de viață rămași (ex. 32 + 65 = vârsta 97)
    startYear: 2026,      // Anul calendaristic al primului an
    ageYou: 32,           // Vârsta ta acum (0 = ascunde coloana)
    ageSpouse: 30,        // Vârsta partenerei/partenerului acum
    inflation: 0.04,      // Inflatie
    capitalReturn: 0.08,  // Randament Mediu al capitalului
    // Pragul independenței financiare: 'living' = câștigul acoperă cheltuielile de
    // trai (curente + adiționale); 'total' = include și cheltuielile de investiții.
    fiBasis: 'living',
    // Mod de afișare: false = valori nominale (euro viitori); true = în banii de azi
    // (ajustate la inflație, putere de cumpărare reală). Nu afectează calculul, doar afișarea.
    displayReal: false,
    // Pensie: venit automat (indexat cu inflația) care începe când împlinești vârsta de
    // mai jos. Sumă LUNARĂ a gospodăriei. 0 = fără pensie.
    pensionMonthly: 1500,
    pensionStartAge: 64,
  },
  // Cele 3 fluxuri de bază (salariale + cheltuieli). amount = sumă LUNARĂ.
  // growth = creștere reală anuală (PESTE inflație; 0 = crește doar cu inflația).
  // Costuri investiții = taxe, TVA, abonamente, consultanță, pierderi FX etc. — NU
  // contribuții la capital (aporturile sunt la „Aport de capital" în elemente personalizate).
  streams: {
    salaries:           { label: 'Salarii',              amount: 7800, growth: 0 },
    currentExpenses:    { label: 'Cheltuieli curente',   amount: 4000, growth: 0 },
    investmentExpenses: { label: 'Costuri investiții (taxe, consultanță…)', amount: 1800, growth: 0 },
  },
  // Elemente personalizate, grupate pe CATEGORII (vezi `CATEGORIES`).
  // category determină gruparea (venit/cheltuială + sub-categorie); frequency
  // controlează periodicitatea: 'monthly' | 'annual' | 'oneoff'.
  // Fișă goală implicit: adaugi tu chiriile, copiii, ratele, aporturile etc.
  items: [],
  // Evenimente & ajustări pe ani: modifică un flux de bază pe un interval (maternitate,
  // part-time, demisie etc.). mode: 'scale' (×factor) | 'set' (sumă lunară fixă) | 'delta' (+/- lunar)
  // preset = șablonul de eveniment ales în UI (doar pentru afișare/UX).
  // Fișă goală implicit: adaugi tu evenimentele de viață.
  overrides: [],
};

/* ----------------------------------------------------------------------------
   1b. CATEGORII PENTRU ELEMENTELE PERSONALIZATE
   kind = income | expense.  bucket = cheia de agregare folosită în motor și tabel.
---------------------------------------------------------------------------- */
const CATEGORIES = {
  investment_income: { label: 'Venit din investiții (chirii)', kind: 'income',  bucket: 'investmentIncome' },
  benefit:           { label: 'Indemnizație / beneficiu',      kind: 'income',  bucket: 'customIncome' },
  other_income:      { label: 'Alt venit recurent',            kind: 'income',  bucket: 'customIncome' },
  injection:         { label: 'Aport de capital (o dată)',     kind: 'income',  bucket: 'injection' },
  children:          { label: 'Copii',                         kind: 'expense', bucket: 'children' },
  loan_personal:     { label: 'Rate achiziții personale',      kind: 'expense', bucket: 'loanPersonal' },
  loan_investment:   { label: 'Rate achiziții investiții',     kind: 'expense', bucket: 'loanInvestment' },
  other_expense:     { label: 'Alte cheltuieli adiționale',    kind: 'expense', bucket: 'otherExpense' },
};
function categoryOf(it) { return CATEGORIES[it && it.category] || CATEGORIES.other_expense; }

/* ----------------------------------------------------------------------------
   2. UTILITARE
---------------------------------------------------------------------------- */
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function uid(p) { return (p || 'id') + '_' + Math.random().toString(36).slice(2, 8); }
function num(v, d) { const n = parseFloat(v); return isFinite(n) ? n : (d || 0); }

// Factor de indexare la anul t: inflație (opțional) compusă cu creșterea proprie.
function indexFactor(t, inflation, useInflation, growth) {
  let f = 1;
  if (useInflation) f *= Math.pow(1 + inflation, t);
  f *= Math.pow(1 + (growth || 0), t);
  return f;
}

/* ----------------------------------------------------------------------------
   3. MOTORUL DE PREVIZIUNE
   Returnează { rows: [...], summary: {...} }
---------------------------------------------------------------------------- */
function computeProjection(state) {
  const s = state.settings;
  const rows = [];
  let prevFinal = num(s.startValue);

  for (let t = 1; t <= s.years; t++) {
    const initial = prevFinal;

    // Pensie: venit automat de la vârsta configurată. Când pensia e activă,
    // salariile se opresc — pensia vine în locul lor.
    const ageYouAt = s.ageYou ? num(s.ageYou) + t : 0;
    const pensionActive = num(s.pensionMonthly) > 0 && num(s.pensionStartAge) > 0 && ageYouAt >= num(s.pensionStartAge);

    // --- fluxuri de bază (cu override-uri + indexare) ---
    const salaries            = pensionActive ? 0 : streamAnnual(state, 'salaries', t);
    const currentExpenses     = streamAnnual(state, 'currentExpenses', t);
    const investmentExpensesBase = streamAnnual(state, 'investmentExpenses', t);

    // --- elemente personalizate, agregate pe categorii ---
    let investmentIncome = 0; // venit pasiv din investiții (chirii) — contează la IF
    let customIncome = 0;     // alte venituri recurente (indemnizații, alt venit)
    let injections = 0;       // aporturi unice de capital
    const ex = { children: 0, loanPersonal: 0, loanInvestment: 0, otherExpense: 0 };

    for (const it of state.items) {
      const v = itemAnnual(state, it, t);
      if (v === 0) continue;
      const cat = categoryOf(it);
      if (cat.kind === 'income') {
        if (cat.bucket === 'injection') injections += v;
        else if (cat.bucket === 'investmentIncome') investmentIncome += v;
        else customIncome += v;
      } else {
        ex[cat.bucket] += v;
      }
    }
    // Ratele pentru achiziții investiționale (apartamente, terenuri) sunt tot o
    // investiție, deci se adună la „Cheltuieli investiții", nu la cele adiționale.
    const investmentExpenses = investmentExpensesBase + ex.loanInvestment;
    const additionalExpenses = ex.children + ex.loanPersonal + ex.otherExpense;

    // Valoarea anuală a pensiei (indexată cu inflația) când e activă.
    const pension = pensionActive ? num(s.pensionMonthly) * 12 * indexFactor(t, num(s.inflation), true, 0) : 0;

    const livingIncome  = salaries + customIncome + pension; // venit din muncă / altele — fără chirii
    const totalIncome   = livingIncome + investmentIncome;
    const totalExpenses = currentExpenses + investmentExpenses + additionalExpenses;
    const livingExpenses = currentExpenses + additionalExpenses; // cheltuieli de trai (fără investiții)
    const fiThreshold   = s.fiBasis === 'total' ? totalExpenses : livingExpenses;
    // Economii = bugetul gospodăriei (muncă − cheltuieli de trai), FĂRĂ chirii și fără ch. investiții.
    const savings       = livingIncome - livingExpenses;
    const investmentNet = investmentIncome - investmentExpenses; // flux net al investițiilor imobiliare etc.
    // Val. rămasă = capital lichid la final de an, ÎNAINTE de randament.
    const remaining     = initial + savings + injections + investmentNet;
    // Câștigul de capital se calculează din VALOAREA INIȚIALĂ de la începutul anului
    // (capitalul deja investit), nu din economiile/aporturile adăugate în cursul anului.
    // Randamentul se aplică doar capitalului pozitiv.
    const capitalGain   = initial > 0 ? initial * num(s.capitalReturn) : 0; // Randament Anual
    const final         = remaining + capitalGain;               // Val Finală
    // Venit pasiv total din investiții = randamentul capitalului + chiriile.
    const passiveIncome = capitalGain + investmentIncome;

    const row = {
      year: t,
      calYear: num(s.startYear) + t - 1,
      ageYou: s.ageYou ? num(s.ageYou) + t : null,
      ageSpouse: s.ageSpouse ? num(s.ageSpouse) + t : null,
      initial, salaries, investmentIncome, customIncome, pension,
      currentExpenses, investmentExpensesBase, investmentExpenses, additionalExpenses,
      exChildren: ex.children, exLoanPersonal: ex.loanPersonal,
      exLoanInvestment: ex.loanInvestment, exOther: ex.otherExpense,
      livingIncome, totalIncome, totalExpenses, livingExpenses, fiThreshold,
      savings, investmentNet, injections, remaining, capitalGain, passiveIncome, final,
      // Independența financiară: venitul pasiv (câștig capital + chirii) acoperă pragul.
      independent: passiveIncome >= fiThreshold && fiThreshold > 0,
      notes: lifeNotes(state, t),
    };
    rows.push(row);
    prevFinal = final;
  }

  return { rows, summary: summarize(rows, s) };
}

// Calculează indicatorii-cheie dintr-un set de rânduri (nominale SAU în banii de azi).
// FI și epuizarea sunt invariante la deflatare; vârful capitalului poate diferi.
function summarize(rows, settings) {
  let peak = { value: -Infinity, year: 0 };
  let fiYear = null, depletionYear = null;
  for (const r of rows) {
    if (r.final > peak.value) peak = { value: r.final, year: r.year };
    if (fiYear === null && r.independent) fiYear = r;
    if (depletionYear === null && r.final <= 0) depletionYear = r;
  }
  if (peak.year === 0) peak = { value: num(settings.startValue), year: 0 };
  return {
    fiYear, depletionYear, peak,
    turnaround: findTurnaround(rows),
    finalCapital: rows.length ? rows[rows.length - 1].final : num(settings.startValue),
  };
}

// Punctul de redresare: anul în care capitalul atinge minimul după o perioadă de
// scădere și apoi crește neîntrerupt până la finalul perioadei („de aici doar crește").
// Returnează null dacă nu există declin (capitalul crește din start) sau dacă încă
// scade la final (nu se redresează niciodată).
function findTurnaround(rows) {
  const N = rows.length;
  if (N < 3) return null;
  let t = N - 1;
  while (t > 0 && rows[t].final >= rows[t - 1].final) t--; // mergi înapoi prin creștere
  if (t === 0 || t === N - 1) return null;
  return rows[t]; // valea: mai jos decât anul precedent, urmată doar de creștere
}

// Transformă rândurile nominale în „banii de azi" (deflatare cu inflația), dacă e activ.
// Stocul de capital la început de an se deflatează cu (year-1), restul cu year, ca lanțul
// initial[t] == final[t-1] să rămână consistent.
function buildDisplayRows(rows, settings) {
  if (!settings.displayReal) return rows;
  const i = num(settings.inflation);
  const FLOW = ['salaries', 'investmentIncome', 'customIncome', 'pension', 'currentExpenses',
    'investmentExpensesBase', 'investmentExpenses',
    'additionalExpenses', 'exChildren', 'exLoanPersonal', 'exLoanInvestment', 'exOther',
    'livingIncome', 'totalIncome', 'totalExpenses', 'livingExpenses', 'fiThreshold',
    'savings', 'investmentNet', 'injections', 'remaining', 'capitalGain', 'passiveIncome', 'final'];
  return rows.map(r => {
    const dEnd = Math.pow(1 + i, r.year);
    const dStart = Math.pow(1 + i, r.year - 1);
    const o = Object.assign({}, r);
    o.initial = r.initial / dStart;
    FLOW.forEach(k => { o[k] = r[k] / dEnd; });
    return o;
  });
}

// Sumă lunară de bază a unui flux la anul t, după aplicarea override-urilor.
function streamMonthlyBase(state, key, t) {
  let base = num(state.streams[key].amount);
  for (const ov of state.overrides) {
    if (ov.stream !== key) continue;
    if (t < num(ov.startYear) || t > num(ov.endYear)) continue;
    if (ov.mode === 'set') base = num(ov.value);
    else if (ov.mode === 'scale') base *= num(ov.value);
    else if (ov.mode === 'delta') base += num(ov.value);
  }
  return base;
}

// Valoare anuală indexată a unui flux de bază (mereu indexat cu inflația).
function streamAnnual(state, key, t) {
  const base = streamMonthlyBase(state, key, t);
  const f = indexFactor(t, num(state.settings.inflation), true, num(state.streams[key].growth));
  return base * 12 * f;
}

// Valoare anuală a unui element personalizat la anul t (0 dacă inactiv).
function itemAnnual(state, it, t) {
  if (t < num(it.startYear) || t > num(it.endYear)) return 0;
  let annual;
  if (it.frequency === 'monthly') annual = num(it.amount) * 12;
  else if (it.frequency === 'annual') annual = num(it.amount);
  else annual = num(it.amount); // oneoff
  const f = indexFactor(t, num(state.settings.inflation), !!it.indexed, num(it.growth));
  return annual * f;
}

/* ----------------------------------------------------------------------------
   3b. NOTE AUTOMATE PE AN
   Generează evenimentele care se petrec în anul t (apariție/plecare copil,
   început/sfârșit de rată, aport, schimbări de venit din ajustări, pensie).
---------------------------------------------------------------------------- */
function startNote(it) {
  const n = it.name;
  switch (it.category) {
    case 'children':        return '👶 Apare copil: ' + n;
    case 'loan_personal':   return '🚗 Achiziție personală – începe rata: ' + n;
    case 'loan_investment': return '🏢 Achiziție pt. investiție – începe rata: ' + n;
    case 'investment_income': return '🏠 Începe chiria: ' + n;
    case 'benefit':         return '🍼 Începe indemnizația: ' + n;
    case 'other_income':    return '➕ Venit nou: ' + n;
    default:                return '🧾 Cheltuială nouă: ' + n;
  }
}
function endNote(it) {
  const n = it.name;
  switch (it.category) {
    case 'children':        return '🎓 ' + n + ' pleacă de acasă';
    case 'loan_personal':
    case 'loan_investment': return '✅ Se termină rata: ' + n;
    case 'investment_income': return '⏹ Se termină chiria: ' + n;
    case 'benefit':         return '⏹ Se termină indemnizația: ' + n;
    case 'other_income':    return '⏹ Se termină venitul: ' + n;
    default:                return '✅ Se termină: ' + n;
  }
}
function lifeNotes(state, t) {
  const s = state.settings;
  const years = num(s.years);
  const out = [];
  for (const it of state.items) {
    const sy = num(it.startYear), ey = num(it.endYear);
    if (it.frequency === 'oneoff') {
      if (sy === t) out.push(it.category === 'injection' ? '💰 Aport de capital: ' + it.name : '• ' + it.name);
      continue;
    }
    if (sy === t && sy <= ey) out.push(startNote(it));
    if (ey === t && ey >= sy && ey < years) out.push(endNote(it));
  }
  for (const ov of (state.overrides || [])) {
    const sy = num(ov.startYear), ey = num(ov.endYear);
    const label = ov.note || 'Ajustare salariu';
    if (sy === t) out.push('🔧 ' + label);
    if (ey === t && ey >= sy && ey < years) out.push('↩ ' + label + ' – se încheie');
  }
  if (num(s.pensionMonthly) > 0 && num(s.ageYou) > 0 && num(s.pensionStartAge) > 0) {
    const ageNow = num(s.ageYou) + t;
    if (ageNow >= num(s.pensionStartAge) && (num(s.ageYou) + (t - 1)) < num(s.pensionStartAge)) {
      out.push('🏖 Începe pensia (salariile se opresc)');
    }
  }
  return out;
}

/* ----------------------------------------------------------------------------
   4. EXPORT PENTRU TESTARE ÎN NODE (codul UI de mai jos rulează doar în browser)
---------------------------------------------------------------------------- */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { DEFAULT_STATE, CATEGORIES, computeProjection, summarize, buildDisplayRows, streamAnnual, itemAnnual, indexFactor, lifeNotes };
}

/* ============================================================================
   5. INTERFAȚĂ (rulează doar în browser)
   ============================================================================ */
if (typeof document !== 'undefined') {
(function () {
  const STORAGE_KEY = 'planif_capital_v3';
  const SCEN_KEY = 'planif_capital_scenarios_v3';

  let state = loadState();

  /* ---------- formatare ---------- */
  const nf0 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });
  function money(v) {
    const sym = state.settings.currency || '€';
    if (!isFinite(v)) v = 0;
    return nf0.format(Math.round(v)) + ' ' + sym;
  }
  function compact(v) {
    const sym = state.settings.currency || '€';
    const a = Math.abs(v);
    if (a >= 1e6) return (v / 1e6).toLocaleString('ro-RO', { maximumFractionDigits: 2 }) + ' mil';
    if (a >= 1e3) return Math.round(v / 1e3) + 'k';
    return Math.round(v) + '';
  }
  function pct(v) { return (v * 100).toLocaleString('ro-RO', { maximumFractionDigits: 2 }) + '%'; }

  /* ---------- persistență ---------- */
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return migrate(JSON.parse(raw));
    } catch (e) {}
    return clone(DEFAULT_STATE);
  }
  function migrate(st) {
    // asigură toate cheile (compatibilitate la versiuni viitoare)
    const base = clone(DEFAULT_STATE);
    st.settings = Object.assign({}, base.settings, st.settings || {});
    st.streams = {
      salaries:           Object.assign({}, base.streams.salaries, (st.streams || {}).salaries),
      currentExpenses:    Object.assign({}, base.streams.currentExpenses, (st.streams || {}).currentExpenses),
      investmentExpenses: Object.assign({}, base.streams.investmentExpenses, (st.streams || {}).investmentExpenses),
    };
    if (!Array.isArray(st.items)) st.items = clone(base.items);
    if (!Array.isArray(st.overrides)) st.overrides = clone(base.overrides);
    // siguranță: orice element fără categorie validă cade pe „alte cheltuieli"
    st.items.forEach(it => { if (!CATEGORIES[it.category]) it.category = 'other_expense'; });
    return st;
  }
  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  /* ---------- get/set prin cale (data-bind) ---------- */
  function getPath(obj, path) { return path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj); }
  function setPath(obj, path, val) {
    const keys = path.split('.'); const last = keys.pop();
    const tgt = keys.reduce((o, k) => o[k], obj); tgt[last] = val;
  }

  /* ---------- randare globală ---------- */
  let lastResult = null;
  function renderAll() {
    const nominal = computeProjection(state);
    // Construiește vederea (nominal sau „în banii de azi") și recalculează indicatorii
    // pe rândurile afișate (vârful real poate fi în alt an decât cel nominal).
    const rows = buildDisplayRows(nominal.rows, state.settings);
    const display = { rows, summary: summarize(rows, state.settings) };
    lastResult = display;
    renderKPIs(display);
    renderTable(display);
    renderChart(display);
    updateRealMode();
    saveState();
  }
  function updateRealMode() {
    const on = !!state.settings.displayReal;
    document.body.classList.toggle('real-mode', on);
    const badge = document.getElementById('real-badge');
    if (badge) badge.style.display = on ? 'inline-flex' : 'none';
  }

  /* ---------- KPI-uri ---------- */
  function fiCountdown(fi) {
    if (!fi) return '';
    const wait = fi.year - 1;
    if (wait <= 0) return 'acum';
    if (wait === 1) return 'în 1 an';
    return `în ${wait} ani`;
  }

  function renderKPIs(result) {
    const sm = result.summary;
    const fi = sm.fiYear;
    const tr = sm.turnaround;
    const fiEl = document.getElementById('kpi-fi-year');
    if (fiEl) {
      if (fi) {
        let txt = `${fi.calYear} · ${fiCountdown(fi)}`;
        if (fi.ageYou) txt += ` · vârsta ${fi.ageYou}`;
        fiEl.textContent = txt;
      } else {
        fiEl.textContent = '—';
      }
      fiEl.title = fi
        ? `Independență financiară în ${fi.calYear} (anul ${fi.year} al planului` +
          (fi.ageYou ? `, vârsta ${fi.ageYou}` : '') + ')'
        : '';
    }
    setText('kpi-fi-sub', fi ? `an ${fi.year}` : 'nu se atinge');

    if (tr) {
      setText('kpi-turn', tr.calYear);
      setText('kpi-turn-sub', (tr.ageYou ? `vârsta ${tr.ageYou}` : `an ${tr.year}`) +
        ` · min ${compactMoney(tr.final)}`);
    } else {
      const rws = result.rows;
      const growEnd = rws.length > 1 && rws[rws.length - 1].final >= rws[rws.length - 2].final;
      setText('kpi-turn', '—');
      setText('kpi-turn-sub', growEnd ? 'fără declin' : 'scade la final');
    }

    const dep = sm.depletionYear;
    setText('kpi-depletion', dep ? dep.calYear : '—');
    setText('kpi-depletion-sub', dep ? `an ${dep.year}` : 'OK');

    setText('kpi-final', compactMoney(sm.finalCapital));
    setText('kpi-final-sub', `${state.settings.years} ani`);

    const banner = document.getElementById('fi-banner');
    const basisTxt = state.settings.fiBasis === 'total' ? 'chelt. totale' : 'chelt. trai';
    if (fi) {
      banner.className = 'banner';
      banner.innerHTML = '';
    } else if (tr) {
      banner.className = 'banner ok';
      banner.innerHTML = `<strong>Redresare ${tr.calYear}</strong>` +
        (tr.ageYou ? ` (vârsta ${tr.ageYou})` : '') +
        `: minim ${compactMoney(tr.final)}, apoi creștere. IF pe ${basisTxt} nu se atinge.`;
    } else {
      banner.className = 'banner warn';
      banner.innerHTML = `<strong>Fără redresare</strong> — capitalul scade` +
        (sm.depletionYear ? ` până la epuizare (${sm.depletionYear.calYear})` : ' până la final') + '.';
    }
  }
  function compactMoney(v) { return compact(v) + ' ' + (state.settings.currency || '€'); }
  function setText(id, t) { const el = document.getElementById(id); if (el) el.textContent = t; }

  /* ---------- legare inputuri statice (settings + streams) ---------- */
  // Listenerii se atașează O SINGURĂ DATĂ (la init). Valorile se reîncarcă din
  // state cu syncStaticInputs() la import/reset/schimbare scenariu.
  function bindStaticInputs() {
    document.querySelectorAll('[data-bind]').forEach(el => {
      const path = el.getAttribute('data-bind');
      const fmt = el.getAttribute('data-fmt');
      el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => {
        let val = el.value;
        if (el.type === 'checkbox') val = el.checked;
        else if (el.type === 'number') val = num(el.value);
        if (fmt === 'percent') val = num(el.value) / 100;
        setPath(state, path, val);
        renderAll();
      });
    });
    syncStaticInputs();
  }
  function syncStaticInputs() {
    document.querySelectorAll('[data-bind]').forEach(el => {
      const path = el.getAttribute('data-bind');
      let v = getPath(state, path);
      if (el.type === 'checkbox') { el.checked = !!v; return; }
      if (el.getAttribute('data-fmt') === 'percent') v = num(v) * 100;
      el.value = v;
    });
  }

  /* ---------- elemente personalizate ---------- */
  function renderItems() {
    const body = document.getElementById('items-body');
    body.innerHTML = '';
    state.items.forEach(it => body.appendChild(itemRow(it)));
  }
  // Opțiunile selectorului de categorie, grupate pe venituri / cheltuieli.
  const CATEGORY_OPTS = (() => {
    const inc = [], exp = [];
    Object.keys(CATEGORIES).forEach(k => {
      const opt = `<option value="${k}">${CATEGORIES[k].label}</option>`;
      (CATEGORIES[k].kind === 'income' ? inc : exp).push(opt);
    });
    return `<optgroup label="Venituri">${inc.join('')}</optgroup>` +
           `<optgroup label="Cheltuieli">${exp.join('')}</optgroup>`;
  })();
  function itemRow(it) {
    const card = document.createElement('div');
    const cls = () => 'edit-card ' + (categoryOf(it).kind === 'income' ? 'income' : 'expense');
    card.className = cls();
    card.innerHTML = `
      <div class="edit-card-row">
        <label class="f-name">Denumire<input class="i-name" value="${escapeAttr(it.name)}" placeholder="Denumire"></label>
        <label>Categorie<select class="i-cat">${CATEGORY_OPTS}</select></label>
        <label>Frecv.<select class="i-freq">
          <option value="monthly">Lunar</option>
          <option value="annual">Anual</option>
          <option value="oneoff">O dată</option>
        </select></label>
        <label>Sumă<input class="i-amount num" type="number" value="${it.amount}"></label>
        <label>Interval<span class="range-pair"><input class="i-start ynum" type="number" min="1" value="${it.startYear}"><span class="dash">–</span><input class="i-end ynum" type="number" min="1" value="${it.endYear}"></span></label>
        <label>Creșt.%<input class="i-growth num" type="number" step="0.5" value="${it.growth * 100}"></label>
        <label class="chk" title="Indexat cu inflația">Idx<input class="i-idx" type="checkbox" ${it.indexed ? 'checked' : ''}></label>
        <button class="del" title="Șterge">✕</button>
      </div>`;
    card.querySelector('.i-cat').value = it.category;
    card.querySelector('.i-freq').value = it.frequency;
    const upd = () => {
      it.name = card.querySelector('.i-name').value;
      it.category = card.querySelector('.i-cat').value;
      it.amount = num(card.querySelector('.i-amount').value);
      it.frequency = card.querySelector('.i-freq').value;
      it.startYear = num(card.querySelector('.i-start').value);
      it.endYear = num(card.querySelector('.i-end').value);
      it.indexed = card.querySelector('.i-idx').checked;
      it.growth = num(card.querySelector('.i-growth').value) / 100;
      card.className = cls();
      renderAll();
    };
    card.querySelectorAll('input,select').forEach(el => el.addEventListener('input', upd));
    card.querySelector('.del').addEventListener('click', () => {
      state.items = state.items.filter(x => x.id !== it.id);
      renderItems(); renderAll();
    });
    return card;
  }
  function addItem() {
    state.items.push({ id: uid('it'), name: 'Element nou', category: 'other_expense', amount: 500,
      frequency: 'monthly', startYear: 1, endYear: state.settings.years, indexed: true, growth: 0 });
    renderItems(); renderAll();
  }

  /* ---------- ajustări pe ani (override-uri) ---------- */
  function renderOverrides() {
    const body = document.getElementById('overrides-body');
    body.innerHTML = '';
    state.overrides.forEach(ov => body.appendChild(overrideRow(ov)));
  }
  // Șabloane de evenimente de viață: pre-completează flux/mod/valoare/notă, dar
  // toate câmpurile rămân editabile.
  const EVENT_PRESETS = {
    maternity: { label: '🍼 Maternitate / creștere copil', stream: 'salaries', mode: 'scale', value: 0.5, note: 'Maternitate' },
    parttime:  { label: '🕒 Part-time / muncă redusă',     stream: 'salaries', mode: 'scale', value: 0.6, note: 'Part-time' },
    quit:      { label: '🛑 Demisie / oprire job',         stream: 'salaries', mode: 'scale', value: 0,   note: 'Fără salariu (demisie)' },
    raise:     { label: '📈 Avansare / mărire salariu',    stream: 'salaries', mode: 'scale', value: 1.2, note: 'Mărire salariu' },
    expenses:  { label: '🏷 Schimbare cheltuieli curente', stream: 'currentExpenses', mode: 'scale', value: 1.1, note: 'Schimbare cheltuieli' },
    custom:    { label: '⚙️ Personalizat',                 stream: 'salaries', mode: 'scale', value: 1,   note: '' },
  };
  const MODE_LABEL = {
    scale: 'Procent din normal (× factor)',
    set:   'Setează sumă fixă (€/lună)',
    delta: 'Adaugă/scade (€/lună)',
  };
  function overrideSummary(ov) {
    const stream = state.streams[ov.stream];
    const name = stream ? stream.label : ov.stream;
    const sy = num(ov.startYear), ey = num(ov.endYear);
    const cy = y => num(state.settings.startYear) + y - 1;
    const period = sy === ey ? `anul ${sy} (${cy(sy)})` : `anii ${sy}–${ey} (${cy(sy)}–${cy(ey)})`;
    let effect;
    if (ov.mode === 'scale') effect = `${name} × ${num(ov.value)} (≈ ${Math.round(num(ov.value) * 100)}% din normal)`;
    else if (ov.mode === 'set') effect = `${name} = ${money(num(ov.value))}/lună`;
    else effect = `${name} ${num(ov.value) >= 0 ? '+' : ''}${money(num(ov.value))}/lună`;
    return `În ${period}: ${effect}.`;
  }
  function overrideRow(ov) {
    const card = document.createElement('div');
    card.className = 'edit-card override';
    const streamOpts = Object.keys(state.streams)
      .map(k => `<option value="${k}">${state.streams[k].label}</option>`).join('');
    const presetOpts = Object.keys(EVENT_PRESETS)
      .map(k => `<option value="${k}">${EVENT_PRESETS[k].label}</option>`).join('');
    const modeOpts = Object.keys(MODE_LABEL)
      .map(k => `<option value="${k}">${MODE_LABEL[k]}</option>`).join('');
    card.innerHTML = `
      <div class="edit-card-row">
        <label class="f-name">Eveniment<select class="o-preset">${presetOpts}</select></label>
        <label class="f-name">Notă<input class="o-note" value="${escapeAttr(ov.note || '')}" placeholder="Ex: Maternitate copil 1"></label>
        <label>Interval (ani)<span class="range-pair"><input class="o-start ynum" type="number" min="1" value="${ov.startYear}"><span class="dash">–</span><input class="o-end ynum" type="number" min="1" value="${ov.endYear}"></span></label>
        <button class="del" title="Șterge">✕</button>
      </div>
      <div class="edit-card-row adv">
        <label>Flux afectat<select class="o-stream">${streamOpts}</select></label>
        <label>Cum se modifică<select class="o-mode">${modeOpts}</select></label>
        <label>Valoare<input class="o-value num" type="number" step="0.1" value="${ov.value}"></label>
      </div>
      <p class="ov-summary"></p>`;
    card.querySelector('.o-preset').value = EVENT_PRESETS[ov.preset] ? ov.preset : 'custom';
    card.querySelector('.o-stream').value = ov.stream;
    card.querySelector('.o-mode').value = ov.mode;
    const refreshSummary = () => { card.querySelector('.ov-summary').textContent = overrideSummary(ov); };
    const upd = () => {
      ov.stream = card.querySelector('.o-stream').value;
      ov.startYear = num(card.querySelector('.o-start').value);
      ov.endYear = num(card.querySelector('.o-end').value);
      ov.mode = card.querySelector('.o-mode').value;
      ov.value = num(card.querySelector('.o-value').value);
      ov.note = card.querySelector('.o-note').value;
      refreshSummary();
      renderAll();
    };
    card.querySelectorAll('input,select').forEach(el => {
      if (!el.classList.contains('o-preset')) el.addEventListener('input', upd);
    });
    card.querySelector('.o-preset').addEventListener('change', e => {
      const p = EVENT_PRESETS[e.target.value];
      ov.preset = e.target.value;
      if (p) {
        ov.stream = p.stream; ov.mode = p.mode; ov.value = p.value;
        if (e.target.value !== 'custom') ov.note = p.note; // șablonul își pune și nota
      }
      renderOverrides(); renderAll();
    });
    card.querySelector('.del').addEventListener('click', () => {
      state.overrides = state.overrides.filter(x => x.id !== ov.id);
      renderOverrides(); renderAll();
    });
    refreshSummary();
    return card;
  }
  function addOverride() {
    const p = EVENT_PRESETS.maternity;
    state.overrides.push({ id: uid('ov'), stream: p.stream, startYear: 2,
      endYear: 3, mode: p.mode, value: p.value, note: p.note, preset: 'maternity' });
    renderOverrides(); renderAll();
  }

  /* ---------- tabel previziune ---------- */
  let expandAdit = false;
  let expandInv = false;
  try { expandAdit = localStorage.getItem('planif_expand_adit') === '1'; } catch (e) {}
  try { expandInv = localStorage.getItem('planif_expand_inv') === '1'; } catch (e) {}
  function renderTable(result) {
    const wrap = document.getElementById('table-wrap');
    const showAge = !!state.settings.ageYou;
    const basisTotal = state.settings.fiBasis === 'total';
    const pragLabel = basisTotal ? 'Prag IF (chelt. totale)' : 'Prag IF (chelt. trai)';

    const aditToggle = `<span class="col-toggle" id="adit-toggle" title="Detaliază pe categorii">${expandAdit ? '▾' : '▸'}</span>`;
    const invToggle = `<span class="col-toggle" id="inv-toggle" title="Detaliază pe categorii">${expandInv ? '▾' : '▸'}</span>`;
    const aditHead = expandAdit
      ? `<th class="h-expense cat-col">Copii</th><th class="h-expense cat-col">Rate personale</th><th class="h-expense cat-col">Alte adiț.</th><th class="h-expense">Ch. adiț. ${aditToggle}</th>`
      : `<th class="h-expense">Ch. adiționale ${aditToggle}</th>`;
    const invHead = expandInv
      ? `<th class="h-invest-cost cat-col">Taxe &amp; costuri</th><th class="h-invest-cost cat-col">Rate investiții</th><th class="h-invest-cost">Ch. investiții ${invToggle}</th>`
      : `<th class="h-invest-cost">Ch. investiții ${invToggle}</th>`;

    const idCount = showAge ? 3 : 2;
    const livingCount = 2 + 1 + (expandAdit ? 4 : 1) + 1 + 1; // sal, alte ven, ch.curente, adit, chelt trai, economii
    const investCount = 1 + (expandInv ? 3 : 1) + 1 + 5; // chirii, ch inv, net, inițial, aport, rămasă, randament, final
    const ifCount = 3;

    let h = '<table class="proj"><thead>' +
      '<tr class="grp-row">' +
        `<th colspan="${idCount}" class="grp-info">An / Info</th>` +
        `<th colspan="${livingCount}" class="grp-living">Flux de trai (cash)</th>` +
        `<th colspan="${investCount}" class="grp-invest">Investiții &amp; portofoliu</th>` +
        `<th colspan="${ifCount}" class="grp-if">Independență financiară</th>` +
        '<th class="grp-info"></th>' +
      '</tr>' +
      '<tr class="detail-row">' +
        '<th>An</th><th>Calendar</th>' + (showAge ? '<th>Vârstă</th>' : '') +
        // — flux de trai —
        '<th class="h-living">Salarii / pensie</th><th class="h-living">Alte venituri</th>' +
        '<th class="h-expense">Ch. curente</th>' + aditHead +
        '<th class="h-expense">Chelt. trai</th><th class="h-living-result">Economii</th>' +
        // — investiții & portofoliu —
        '<th class="h-invest">Chirii</th>' + invHead +
        '<th class="h-invest-result" title="Chirii − cheltuieli investiții">Net investiții</th>' +
        '<th class="h-portfolio">Val. inițială</th><th class="h-portfolio">Aport</th>' +
        '<th class="h-portfolio">Val. rămasă</th><th class="h-portfolio" title="Randament pe valoarea de la începutul anului">+ Randament</th>' +
        '<th class="h-portfolio-final">Val. finală</th>' +
        // — IF —
        '<th class="h-if" title="Chirii + randament portofoliu">Venit pasiv</th>' +
        `<th class="h-if">${pragLabel}</th>` +
        '<th class="h-if">Acoperire IF</th>' +
        '<th class="note-col">Note</th>' +
      '</tr></thead><tbody>';

    const trYear = result.summary.turnaround ? result.summary.turnaround.year : -1;
    for (const r of result.rows) {
      const cls = r.final <= 0 ? ' class="neg-row"' : (r.year === trYear ? ' class="tr-row"' : (r.independent ? ' class="fi-row"' : ''));
      const mark = (r.year === trYear ? ' ▼' : '') + (r.independent ? ' ★' : '');
      const tdCat = v => `<td class="cat-col">${money(v)}</td>`;
      const invCells = expandInv
        ? tdCat(-r.investmentExpensesBase) + tdCat(-r.exLoanInvestment) + td(-r.investmentExpenses)
        : td(-r.investmentExpenses);
      const aditCells = expandAdit
        ? tdCat(-r.exChildren) + tdCat(-r.exLoanPersonal) + tdCat(-r.exOther) + td(-r.additionalExpenses)
        : td(-r.additionalExpenses);
      const notes = (r.notes && r.notes.length) ? r.notes.map(n => escapeHtml(n)).join('<br>') : '';
      const coverPct = r.fiThreshold > 0 ? Math.round(r.passiveIncome / r.fiThreshold * 100) : null;
      const coverCls = coverPct === null ? '' : (coverPct >= 100 ? ' cover-ok' : (coverPct >= 75 ? ' cover-warn' : ' cover-low'));
      const coverTxt = coverPct === null ? '—' : coverPct + '%';

      h += `<tr${cls}>` +
        `<td>${r.year}${mark}</td><td>${r.calYear}</td>` +
        (showAge ? `<td>${r.ageYou || ''}</td>` : '') +
        // flux de trai
        td(r.salaries + r.pension) + td(r.customIncome) +
        td(-r.currentExpenses) + aditCells + td(-r.livingExpenses) + tdSigned(r.savings) +
        // investiții & portofoliu
        tdSigned(r.investmentIncome) + invCells + `<td class="invest-net ${r.investmentNet < 0 ? 'neg' : 'pos'}">${money(r.investmentNet)}</td>` +
        td(r.initial) + td(r.injections) + td(r.remaining) + tdSigned(r.capitalGain) +
        `<td class="strong">${money(r.final)}</td>` +
        // IF
        `<td class="passive-total${r.independent ? ' fi-hit' : ''}">${money(r.passiveIncome)}</td>` +
        `<td>${money(r.fiThreshold)}</td>` +
        `<td class="cover-cell${coverCls}">${coverTxt}</td>` +
        `<td class="note-cell">${notes}</td>` +
        '</tr>';
    }
    h += '</tbody></table>';
    wrap.innerHTML = h;
    const aditEl = document.getElementById('adit-toggle');
    if (aditEl) aditEl.addEventListener('click', () => {
      expandAdit = !expandAdit;
      try { localStorage.setItem('planif_expand_adit', expandAdit ? '1' : '0'); } catch (e) {}
      if (lastResult) renderTable(lastResult);
    });
    const invEl = document.getElementById('inv-toggle');
    if (invEl) invEl.addEventListener('click', () => {
      expandInv = !expandInv;
      try { localStorage.setItem('planif_expand_inv', expandInv ? '1' : '0'); } catch (e) {}
      if (lastResult) renderTable(lastResult);
    });
  }
  function td(v) { return `<td>${money(v)}</td>`; }
  function tdSigned(v) { return `<td class="${v < 0 ? 'neg' : 'pos'}">${money(v)}</td>`; }

  /* ---------- grafic SVG: două panouri (capital sus, fluxuri jos) ---------- */
  function renderChart(result) {
    const host = document.getElementById('chart');
    const rows = result.rows;
    if (!rows.length) { host.innerHTML = ''; return; }

    const W = 960, H = 470, m = { t: 22, r: 24, b: 38, l: 70 };
    const iw = W - m.l - m.r;
    const n = rows.length;
    // Două panouri suprapuse pe aceeași axă de timp: CAPITAL (sus) și FLUXURI (jos).
    // Sunt separate intenționat — capitalul și fluxurile au mărimi total diferite
    // (milioane vs. zeci de mii), așa că pe un singur grafic ar înșela ochiul.
    const innerH = H - m.t - m.b;
    const gap = 34;
    const capH = Math.round((innerH - gap) * 0.6);
    const flowH = innerH - gap - capH;
    const capTop = m.t, capBot = capTop + capH;
    const flowTop = capBot + gap, flowBot = flowTop + flowH;

    const basisTotal = state.settings.fiBasis === 'total';
    const expLabel = basisTotal ? 'Cheltuieli totale' : 'Cheltuieli de trai';
    const capital = rows.map(r => r.final);
    const expenses = rows.map(r => r.fiThreshold); // linia relevantă pentru pragul IF
    const gains = rows.map(r => r.passiveIncome);  // câștig capital + chirii (venit pasiv)
    const legExp = document.getElementById('leg-exp');
    if (legExp) legExp.textContent = expLabel;

    const maxCap = Math.max(1, ...capital);
    // Panoul de fluxuri e scalat pe PRAGUL de cheltuieli (cu spațiu deasupra). Venitul
    // din investiții se vede traversând pragul (momentul independenței); dacă ulterior
    // crește mult, e limitat la marginea de sus a panoului (valoarea exactă e în tooltip).
    const maxExp = Math.max(1, ...expenses);
    const maxFlow = maxExp * 1.8;

    const x = i => m.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
    const yCap = v => capTop + capH - (Math.max(0, v) / maxCap) * capH;
    const clampFlow = y => Math.max(flowTop, Math.min(flowBot, y));
    const yFlow = v => clampFlow(flowTop + flowH - (Math.max(0, v) / maxFlow) * flowH);

    const path = (arr, yf) => arr.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + yf(v).toFixed(1)).join(' ');
    const capArea = path(capital, yCap) + ` L${x(n - 1).toFixed(1)} ${capBot} L${x(0).toFixed(1)} ${capBot} Z`;

    // grilă + etichete pentru fiecare panou (capital sus, fluxuri jos), pe stânga
    let grid = '', yl = '';
    const capSteps = 4;
    for (let i = 0; i <= capSteps; i++) {
      const yy = capTop + (capH * i / capSteps);
      grid += `<line x1="${m.l}" y1="${yy}" x2="${m.l + iw}" y2="${yy}" class="grid"/>`;
      yl += `<text x="${m.l - 8}" y="${yy + 4}" class="axis-l">${compact(maxCap * (capSteps - i) / capSteps)}</text>`;
    }
    const flowSteps = 3;
    for (let i = 0; i <= flowSteps; i++) {
      const yy = flowTop + (flowH * i / flowSteps);
      grid += `<line x1="${m.l}" y1="${yy}" x2="${m.l + iw}" y2="${yy}" class="grid"/>`;
      yl += `<text x="${m.l - 8}" y="${yy + 4}" class="axis-l">${compact(maxFlow * (flowSteps - i) / flowSteps)}</text>`;
    }
    // etichete axă X (an calendaristic), sub panoul de jos
    let xl = '';
    const stepX = Math.max(1, Math.round(n / 8));
    for (let i = 0; i < n; i += stepX) {
      xl += `<text x="${x(i)}" y="${flowBot + 22}" class="axis-x">${rows[i].calYear}</text>`;
    }

    // markeri verticali (traversează ambele panouri)
    const fi = result.summary.fiYear;
    let fiMark = '';
    if (fi) {
      const xi = x(fi.year - 1);
      fiMark = `<line x1="${xi}" y1="${capTop}" x2="${xi}" y2="${flowBot}" class="fi-line"/>` +
        `<text x="${xi}" y="${capTop - 6}" class="fi-label">IF ${fi.calYear}</text>`;
    }
    const trn = result.summary.turnaround;
    let trMark = '';
    if (trn) {
      const xt = x(trn.year - 1), yt = yCap(trn.final);
      const anchor = xt > m.l + iw * 0.8 ? 'end' : (xt < m.l + iw * 0.2 ? 'start' : 'middle');
      trMark = `<line x1="${xt}" y1="${capTop}" x2="${xt}" y2="${flowBot}" class="tr-line"/>` +
        `<circle cx="${xt}" cy="${yt}" r="5" class="tr-dot"/>` +
        `<text x="${xt}" y="${yt + 22}" class="tr-label" text-anchor="${anchor}">Redresare ${trn.calYear}</text>`;
    }

    const svg = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" id="chart-svg">
      ${grid}${fiMark}${trMark}
      <path d="${capArea}" class="cap-area"/>
      <path d="${path(capital, yCap)}" class="cap-line"/>
      <path d="${path(expenses, yFlow)}" class="exp-line"/>
      <path d="${path(gains, yFlow)}" class="gain-line"/>
      ${yl}${xl}
      <text x="${m.l}" y="${capTop - 6}" class="axis-title">Capital total (€)</text>
      <text x="${m.l}" y="${flowTop - 8}" class="axis-title">${expLabel} vs. venit din investiții (€/an)</text>
      <g id="hover-layer"></g>
    </svg>`;
    host.innerHTML = svg;

    // tooltip la hover
    const svgEl = document.getElementById('chart-svg');
    const hover = document.getElementById('hover-layer');
    const tip = document.getElementById('chart-tip');
    svgEl.addEventListener('mousemove', ev => {
      const pt = svgEl.getBoundingClientRect();
      const px = (ev.clientX - pt.left) / pt.width * W;
      let i = Math.round((px - m.l) / (iw / Math.max(1, n - 1)));
      i = Math.max(0, Math.min(n - 1, i));
      const r = rows[i];
      hover.innerHTML =
        `<line x1="${x(i)}" y1="${capTop}" x2="${x(i)}" y2="${flowBot}" class="hover-line"/>` +
        `<circle cx="${x(i)}" cy="${yCap(r.final)}" r="4" class="dot cap"/>` +
        `<circle cx="${x(i)}" cy="${yFlow(r.fiThreshold)}" r="4" class="dot exp"/>` +
        `<circle cx="${x(i)}" cy="${yFlow(r.passiveIncome)}" r="4" class="dot gain"/>`;
      tip.style.display = 'block';
      tip.style.left = Math.min(pt.width - 200, (ev.clientX - pt.left) + 14) + 'px';
      const isTurn = result.summary.turnaround && result.summary.turnaround.year === r.year;
      tip.innerHTML = `<strong>Anul ${r.year} · ${r.calYear}</strong>` + (r.ageYou ? ` (vârsta ${r.ageYou})` : '') +
        `<div><span class="sw cap"></span>Capital: <b>${money(r.final)}</b></div>` +
        `<div><span class="sw exp"></span>${expLabel}: <b>${money(r.fiThreshold)}</b></div>` +
        `<div><span class="sw gain"></span>Venit din investiții: <b>${money(r.passiveIncome)}</b></div>` +
        `<div class="tip-detail">↳ câștig capital ${money(r.capitalGain)}` +
        (r.investmentIncome ? ` + chirii ${money(r.investmentIncome)}` : '') + `</div>` +
        (r.pension ? `<div><span class="sw" style="background:var(--tr)"></span>Pensie: <b>${money(r.pension)}</b></div>` : '') +
        (isTurn ? `<div class="tip-tr">▼ Punct de redresare (minim, apoi crește)</div>` : '') +
        (r.independent ? `<div class="tip-fi">★ Independență financiară</div>` : '');
    });
    svgEl.addEventListener('mouseleave', () => { hover.innerHTML = ''; tip.style.display = 'none'; });
  }

  /* ---------- scenarii salvate ---------- */
  function loadScenarios() { try { return JSON.parse(localStorage.getItem(SCEN_KEY)) || {}; } catch (e) { return {}; } }
  function saveScenarios(o) { localStorage.setItem(SCEN_KEY, JSON.stringify(o)); }
  function refreshScenarioSelect() {
    const sel = document.getElementById('scenario-select');
    const sc = loadScenarios();
    sel.innerHTML = '<option value="">— scenarii salvate —</option>' +
      Object.keys(sc).map(k => `<option value="${escapeAttr(k)}">${escapeHtml(k)}</option>`).join('');
  }

  /* ---------- import/export ---------- */
  function exportJSON() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'planificare-capital.json';
    a.click();
  }
  function importJSON(file) {
    const fr = new FileReader();
    fr.onload = () => {
      try { state = migrate(JSON.parse(fr.result)); fullRender(); }
      catch (e) { alert('Fișier invalid.'); }
    };
    fr.readAsText(file);
  }
  function exportCSV() {
    const r = lastResult || computeProjection(state);
    const head = ['An','Calendar','Salarii/pensie','Alte venituri','Ch curente',
      'Ch aditionale','Copii','Rate personale','Alte aditionale','Chelt trai','Economii',
      'Chirii','Ch investitii','Taxe costuri investitii','Rate investitii','Net investitii',
      'Val initiala','Aport','Val ramasa','Randament','Val finala',
      'Venit pasiv','Prag IF','Acoperire IF pct','Note'];
    const csvCell = s => '"' + String(s).replace(/"/g, '""') + '"';
    const lines = [head.join(',')];
    for (const x of r.rows) {
      const cover = x.fiThreshold > 0 ? Math.round(x.passiveIncome / x.fiThreshold * 100) : '';
      const nums = [x.year, x.calYear, x.salaries + x.pension, x.customIncome,
        x.currentExpenses, x.additionalExpenses, x.exChildren, x.exLoanPersonal, x.exOther, x.livingExpenses, x.savings,
        x.investmentIncome, x.investmentExpenses, x.investmentExpensesBase, x.exLoanInvestment, x.investmentNet,
        x.initial, x.injections, x.remaining, x.capitalGain, x.final,
        x.passiveIncome, x.fiThreshold, cover]
        .map(v => Math.round(v));
      lines.push(nums.join(',') + ',' + csvCell((x.notes || []).join(' | ')));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'previziune-capital' + (state.settings.displayReal ? '-banii-de-azi' : '-nominal') + '.csv';
    a.click();
  }

  /* ---------- escape ---------- */
  function escapeAttr(s) { return String(s == null ? '' : s).replace(/"/g, '&quot;'); }
  function escapeHtml(s) { return String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }

  /* ---------- evenimente statice ---------- */
  function wireStatic() {
    document.getElementById('add-item').addEventListener('click', addItem);
    document.getElementById('add-override').addEventListener('click', addOverride);
    document.getElementById('btn-export').addEventListener('click', exportJSON);
    document.getElementById('btn-csv').addEventListener('click', exportCSV);
    document.getElementById('file-import').addEventListener('change', e => { if (e.target.files[0]) importJSON(e.target.files[0]); });
    document.getElementById('btn-reset').addEventListener('click', () => {
      if (confirm('Resetezi la valorile implicite? Configurarea curentă se pierde.')) {
        state = clone(DEFAULT_STATE); fullRender();
      }
    });
    document.getElementById('btn-scenario-save').addEventListener('click', () => {
      const name = prompt('Nume scenariu (ex: „Demisie la 40", „Best case"):');
      if (!name) return;
      const sc = loadScenarios(); sc[name] = state; saveScenarios(sc); refreshScenarioSelect();
      document.getElementById('scenario-select').value = name;
    });
    document.getElementById('scenario-select').addEventListener('change', e => {
      const sc = loadScenarios(); const v = e.target.value;
      if (v && sc[v]) { state = migrate(clone(sc[v])); fullRender(); }
    });
    document.getElementById('btn-scenario-del').addEventListener('click', () => {
      const sel = document.getElementById('scenario-select'); const v = sel.value;
      if (v) { const sc = loadScenarios(); delete sc[v]; saveScenarios(sc); refreshScenarioSelect(); }
    });
    // secțiuni pliabile
    document.querySelectorAll('.panel > h2.collapsible').forEach(h => {
      h.addEventListener('click', () => h.parentElement.classList.toggle('collapsed'));
    });
    // pliere/afișare a întregii coloane de configurare
    const toggleConfig = () => {
      const on = !document.body.classList.contains('cfg-collapsed');
      document.body.classList.toggle('cfg-collapsed', on);
      try { localStorage.setItem(UICOLLAPSE, on ? '1' : '0'); } catch (e) {}
    };
    document.getElementById('collapse-config').addEventListener('click', toggleConfig);
    document.getElementById('reopen-config').addEventListener('click', toggleConfig);
  }
  const UICOLLAPSE = 'planif_cfg_collapsed';
  function applyConfigCollapsed() {
    try { document.body.classList.toggle('cfg-collapsed', localStorage.getItem(UICOLLAPSE) === '1'); } catch (e) {}
  }

  /* ---------- randare completă (la import / reset / scenariu) ---------- */
  function fullRender() {
    syncStaticInputs();   // doar reîncarcă valorile (listenerii rămân atașați)
    renderItems();
    renderOverrides();
    renderAll();
  }

  /* ---------- init ---------- */
  function init() {
    bindStaticInputs();   // atașează listenerii + sincronizează valorile
    renderItems();
    renderOverrides();
    wireStatic();
    applyConfigCollapsed();
    refreshScenarioSelect();
    renderAll();
  }
  document.addEventListener('DOMContentLoaded', init);
})();
}
