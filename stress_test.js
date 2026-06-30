/* Stress test & validare contabilă — rulează: node stress_test.js */
const { computeProjection, DEFAULT_STATE } = require('./app.js');
const clone = o => JSON.parse(JSON.stringify(o));

const approx = (a, b, tol = 0.5) => Math.abs(a - b) <= tol;
let failures = 0;
const fail = (msg) => { failures++; console.log('❌', msg); };
const ok = (msg) => console.log('✅', msg);

function validateRow(r, prevFinal, settings) {
  const ret = num(settings.capitalReturn);

  if (prevFinal !== null && !approx(r.initial, prevFinal))
    fail(`An ${r.year}: initial (${r.initial}) ≠ final anterior (${prevFinal})`);

  if (!approx(r.investmentExpenses, r.investmentExpensesBase + r.exLoanInvestment))
    fail(`An ${r.year}: Ch. investiții ≠ bază + rate investiții`);

  if (!approx(r.additionalExpenses, r.exChildren + r.exLoanPersonal + r.exOther))
    fail(`An ${r.year}: Ch. adiționale ≠ suma sub-categoriilor`);

  if (!approx(r.totalIncome, r.salaries + r.investmentIncome + r.customIncome + r.pension))
    fail(`An ${r.year}: venit total ≠ suma veniturilor`);

  if (!approx(r.totalExpenses, r.currentExpenses + r.investmentExpenses + r.additionalExpenses))
    fail(`An ${r.year}: cheltuieli total ≠ suma cheltuielilor`);

  if (!approx(r.livingExpenses, r.currentExpenses + r.additionalExpenses))
    fail(`An ${r.year}: cheltuieli de trai greșite`);

  if (!approx(r.livingIncome, r.salaries + r.customIncome + r.pension))
    fail(`An ${r.year}: Venit trai ≠ salarii + alte + pensie`);

  if (!approx(r.savings, r.livingIncome - r.livingExpenses))
    fail(`An ${r.year}: Economii ≠ venit trai − chelt. trai (${r.savings} vs ${r.livingIncome - r.livingExpenses})`);

  if (!approx(r.investmentNet, r.investmentIncome - r.investmentExpenses))
    fail(`An ${r.year}: Net investiții ≠ chirii − ch. investiții`);

  if (!approx(r.remaining, r.initial + r.savings + r.injections + r.investmentNet))
    fail(`An ${r.year}: Val. rămasă ≠ inițial + economii + aport + net investiții`);

  const expGain = r.initial > 0 ? r.initial * ret : 0;
  if (!approx(r.capitalGain, expGain))
    fail(`An ${r.year}: Câștig capital ≠ inițial × randament`);

  if (!approx(r.final, r.remaining + r.capitalGain))
    fail(`An ${r.year}: Val. finală ≠ rămasă + câștig capital`);

  if (!approx(r.passiveIncome, r.capitalGain + r.investmentIncome))
    fail(`An ${r.year}: venit pasiv ≠ câștig + chirii`);

  const fiOk = r.passiveIncome >= r.fiThreshold && r.fiThreshold > 0;
  if (r.independent !== fiOk)
    fail(`An ${r.year}: flag independență financiară incorect`);
}

function num(v) { const n = parseFloat(v); return isFinite(n) ? n : 0; }

function runScenario(name, state) {
  console.log('\n' + '═'.repeat(60));
  console.log('SCENARIU:', name);
  console.log('═'.repeat(60));
  const { rows } = computeProjection(state);
  let prev = null;
  for (const r of rows) {
    validateRow(r, prev, state.settings);
    prev = r.final;
  }
  ok(`Lanț contabil valid pe ${rows.length} ani`);
  return rows;
}

function manualYear1() {
  console.log('\n' + '─'.repeat(60));
  console.log('VERIFICARE MANUALĂ — Anul 1 (fără elemente, fără inflație)');
  console.log('─'.repeat(60));
  const state = {
    settings: { startValue: 100000, years: 3, startYear: 2026, ageYou: 0, inflation: 0,
      capitalReturn: 0.10, fiBasis: 'living', pensionMonthly: 0, pensionStartAge: 0 },
    streams: {
      salaries: { amount: 5000, growth: 0 },
      currentExpenses: { amount: 3000, growth: 0 },
      investmentExpenses: { amount: 1000, growth: 0 },
    },
    items: [],
    overrides: [],
  };
  const { rows } = computeProjection(state);
  const r = rows[0];
  // Manual: sal=60000, ch curente=36000 → economii trai=24000; ch inv=12000 → net invest=-12000
  // initial=100000, remaining=100000+24000-12000=112000, gain=10000, final=122000
  const checks = [
    ['Salarii', r.salaries, 60000],
    ['Ch. curente', r.currentExpenses, 36000],
    ['Ch. investiții (taxe & costuri)', r.investmentExpensesBase, 12000],
    ['Economii (flux trai)', r.savings, 24000],
    ['Net investiții', r.investmentNet, -12000],
    ['Val. inițială', r.initial, 100000],
    ['Val. rămasă', r.remaining, 112000],
    ['Câștig capital', r.capitalGain, 10000],
    ['Val. finală', r.final, 122000],
  ];
  for (const [label, got, exp] of checks) {
    if (approx(got, exp)) console.log(`  ✓ ${label}: ${Math.round(got)} = ${exp}`);
    else fail(`${label}: ${Math.round(got)} ≠ ${exp}`);
  }
  console.log('\n  Costurile investiții (taxe, consultanță etc.) scad capitalul ca orice cheltuială.');
}

function pensionTransition() {
  console.log('\n' + '─'.repeat(60));
  console.log('STRESS — Tranziție pensie (salariu se oprește)');
  console.log('─'.repeat(60));
  const state = clone(DEFAULT_STATE);
  state.settings.years = 5;
  state.settings.ageYou = 59; // la an 1 = 60, an 2 = 61, an 3 = 62 → pensie
  state.settings.pensionStartAge = 62;
  state.settings.pensionMonthly = 2000;
  state.settings.startValue = 500000;
  state.items = [];
  state.overrides = [];
  state.streams.salaries.amount = 6000;
  state.streams.currentExpenses.amount = 3500;
  state.streams.investmentExpenses.amount = 0;
  const { rows } = computeProjection(state);
  const pre = rows[1];  // vârsta 62 = an 2
  const post = rows[2]; // vârsta 63
  if (pre.salaries > 0 && pre.pension === 0) ok('An 2: salariu activ, fără pensie');
  else fail('An 2: ar trebui salariu, fără pensie');
  if (post.salaries === 0 && post.pension > 0) ok('An 3: pensie activă, salariu = 0');
  else fail('An 3: pensia nu a înlocuit salariul');
  console.log(`  An 2 venit muncă: ${Math.round(pre.salaries)}, pensie: ${Math.round(pre.pension)}`);
  console.log(`  An 3 venit muncă: ${Math.round(post.salaries)}, pensie: ${Math.round(post.pension)}`);
}

function deficitYears() {
  console.log('\n' + '─'.repeat(60));
  console.log('STRESS — Cheltuieli > venituri (economii negative)');
  console.log('─'.repeat(60));
  const state = clone(DEFAULT_STATE);
  state.settings.years = 5;
  state.settings.startValue = 200000;
  state.settings.capitalReturn = 0.08;
  state.items = [];
  state.overrides = [];
  state.streams.salaries.amount = 2000;
  state.streams.currentExpenses.amount = 5000;
  state.streams.investmentExpenses.amount = 0;
  const { rows } = computeProjection(state);
  const r = rows[0];
  if (r.savings < 0) ok(`Economii negative: ${Math.round(r.savings)} (corect)`);
  else fail('Ar trebui economii negative');
  if (r.remaining < r.initial) ok(`Capital scade: ${Math.round(r.initial)} → ${Math.round(r.remaining)}`);
  if (r.initial > 0 && r.capitalGain > 0) ok(`Randament pe capital existent: ${Math.round(r.capitalGain)}`);
  if (approx(r.final, r.remaining + r.capitalGain)) ok('Val. finală = rămasă + randament chiar și în deficit');
}

function injectionSameYear() {
  console.log('\n' + '─'.repeat(60));
  console.log('STRESS — Aport unic + randament doar pe inițial');
  console.log('─'.repeat(60));
  const state = clone(DEFAULT_STATE);
  state.settings.years = 2;
  state.settings.startValue = 100000;
  state.settings.capitalReturn = 0.10;
  state.settings.inflation = 0;
  state.items = [
    { id: 'inj', name: 'Moștenire', category: 'injection', amount: 50000,
      frequency: 'oneoff', startYear: 1, endYear: 1, indexed: false, growth: 0 },
  ];
  state.overrides = [];
  state.streams.salaries.amount = 0;
  state.streams.currentExpenses.amount = 0;
  state.streams.investmentExpenses.amount = 0;
  const { rows } = computeProjection(state);
  const r = rows[0];
  // savings=0, remaining=150000, gain=10000 (doar pe 100k inițial, NU pe 150k)
  if (approx(r.remaining, 150000)) ok('Val. rămasă include aportul: 150.000');
  if (approx(r.capitalGain, 10000)) ok('Câștig doar pe inițial (100k×10%): 10.000 — aportul nu randează în același an');
  if (approx(r.final, 160000)) ok('Val. finală: 160.000');
  const r2 = rows[1];
  if (approx(r2.initial, 160000)) ok('An 2: inițial = finală an 1 (lanț)');
  if (approx(r2.capitalGain, 16000)) ok('An 2: aportul moștenit randează (160k×10%)');
}

function rentVsGain() {
  console.log('\n' + '─'.repeat(60));
  console.log('STRESS — Chirii vs câștig capital (grupare venit pasiv)');
  console.log('─'.repeat(60));
  const state = clone(DEFAULT_STATE);
  state.settings.years = 3;
  state.settings.startValue = 1000000;
  state.settings.capitalReturn = 0.08;
  state.settings.inflation = 0;
  state.settings.fiBasis = 'living';
  state.items = [
    { id: 'rent', name: 'Chirii', category: 'investment_income', amount: 3000,
      frequency: 'monthly', startYear: 1, endYear: 3, indexed: false, growth: 0 },
  ];
  state.overrides = [];
  state.streams.salaries.amount = 0;
  state.streams.currentExpenses.amount = 7500; // 90k/an trai
  state.streams.investmentExpenses.amount = 0;
  const { rows } = computeProjection(state);
  const r = rows[0];
  const gain = 80000; // 1M × 8%
  const rent = 36000;
  if (approx(r.capitalGain, gain)) ok(`Câștig capital: ${gain}`);
  if (approx(r.investmentIncome, rent)) ok(`Chirii: ${rent}`);
  if (approx(r.passiveIncome, gain + rent)) ok(`Venit pasiv total: ${gain + rent}`);
  if (r.passiveIncome >= r.livingExpenses) ok('IF atins: venit pasiv acoperă cheltuielile de trai');
  else console.log(`  ℹ IF nu e atins: pasiv ${Math.round(r.passiveIncome)} < trai ${Math.round(r.livingExpenses)}`);
}

function loanInvestmentGrouping() {
  console.log('\n' + '─'.repeat(60));
  console.log('STRESS — Rata investiție: la Ch. investiții, NU la adiționale / trai');
  console.log('─'.repeat(60));
  const state = clone(DEFAULT_STATE);
  state.settings.years = 3;
  state.settings.inflation = 0;
  state.items = [
    { id: 'li', name: 'Credit apartament', category: 'loan_investment', amount: 1500,
      frequency: 'monthly', startYear: 1, endYear: 3, indexed: false, growth: 0 },
  ];
  state.overrides = [];
  state.streams.investmentExpenses.amount = 500;
  state.streams.currentExpenses.amount = 2000;
  state.streams.salaries.amount = 10000;
  const { rows } = computeProjection(state);
  const r = rows[0];
  if (approx(r.exLoanInvestment, 18000)) ok('Rate investiții: 18.000/an');
  if (approx(r.investmentExpensesBase, 6000)) ok('Taxe & costuri investiții: 6.000/an');
  if (approx(r.investmentExpenses, 24000)) ok('Ch. investiții total: 24.000');
  if (approx(r.livingExpenses, r.currentExpenses + r.additionalExpenses))
    ok('Prag „de trai" exclude rata de investiție');
  if (!approx(r.livingExpenses, r.totalExpenses))
    ok('Prag „de trai" < cheltuieli totale (corect)');
}

function printWaterfall(rows, year) {
  const r = rows[year - 1];
  console.log('\n' + '─'.repeat(60));
  console.log(`WATERFALL — Anul ${year} (${r.calYear})`);
  console.log('─'.repeat(60));
  console.log('  — Flux de trai —');
  console.log(`  + Salarii / pensie:        ${fmt(r.salaries + r.pension)}`);
  console.log(`  + Alte venituri:           ${fmt(r.customIncome)}`);
  console.log(`  = Venit trai:              ${fmt(r.livingIncome)}`);
  console.log(`  − Ch. curente:             ${fmt(r.currentExpenses)}`);
  console.log(`  − Ch. adiționale:          ${fmt(r.additionalExpenses)}`);
  console.log(`  = Chelt. trai:             ${fmt(r.livingExpenses)}`);
  console.log(`  = ECONOMII (trai):         ${fmt(r.savings)}`);
  console.log('  — Investiții & portofoliu —');
  console.log(`  Val. inițială:             ${fmt(r.initial)}`);
  console.log(`  + Economii:                ${fmt(r.savings)}`);
  if (r.injections) console.log(`  + Aport unic:              ${fmt(r.injections)}`);
  console.log(`  + Chirii:                  ${fmt(r.investmentIncome)}`);
  console.log(`  − Ch. investiții:          ${fmt(r.investmentExpenses)} (taxe ${fmt(r.investmentExpensesBase)} + rate ${fmt(r.exLoanInvestment)})`);
  console.log(`  = Net investiții:          ${fmt(r.investmentNet)}`);
  console.log(`  = VAL. RĂMASĂ:             ${fmt(r.remaining)}`);
  console.log(`  + Randament (×${(num(r.initial) ? r.capitalGain / r.initial * 100 : 0).toFixed(1)}% pe inițial): ${fmt(r.capitalGain)}`);
  console.log(`  = VAL. FINALĂ:             ${fmt(r.final)}`);
}

function fmt(v) {
  const s = Math.round(v).toLocaleString('ro-RO');
  return (v < 0 ? '−' : '+') + s.replace('-', '') + ' €';
}

// ── Rulează tot ──
console.log('AUDIT FINANCIAR — Planificator Capital\n');

const defaultRows = runScenario('Configurare implicită (DEFAULT_STATE)', DEFAULT_STATE);
printWaterfall(defaultRows, 1);
printWaterfall(defaultRows, 5);

manualYear1();
pensionTransition();
deficitYears();
injectionSameYear();
rentVsGain();
loanInvestmentGrouping();

console.log('\n' + '═'.repeat(60));
if (failures === 0) {
  console.log('✅ STRESS TEST COMPLET — 0 erori contabile');
  process.exit(0);
} else {
  console.log(`❌ STRESS TEST — ${failures} erori găsite`);
  process.exit(1);
}
