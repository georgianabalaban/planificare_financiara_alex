/* Validare motor (model v2): verifică invariantele de calcul și câteva valori
   calculate manual pentru anul 1. Rulează cu: node test_engine.js */
const { computeProjection, lifeNotes } = require('./app.js');

const state = {
  settings: { currency: '€', startValue: 300000, years: 12, startYear: 2026, ageYou: 0, ageSpouse: 0,
    inflation: 0.04, capitalReturn: 0.08, fiBasis: 'living', pensionMonthly: 0, pensionStartAge: 0 },
  streams: {
    salaries:           { label: 'Salarii', amount: 7800, growth: 0 },
    currentExpenses:    { label: 'Ch curente', amount: 4000, growth: 0 },
    investmentExpenses: { label: 'Ch investitii', amount: 1800, growth: 0 },
  },
  items: [
    { id: 'rent', name: 'Chirii', category: 'investment_income', amount: 1600, frequency: 'monthly', startYear: 1, endYear: 12, indexed: true,  growth: 0 },
    { id: 'base', name: 'baza',   category: 'other_expense',     amount: 1200, frequency: 'monthly', startYear: 1, endYear: 12, indexed: false, growth: 0 },
    { id: 'k1',   name: 'Copil 1', category: 'children',         amount: 600,  frequency: 'monthly', startYear: 2, endYear: 12, indexed: true,  growth: 0 },
    { id: 'rp',   name: 'Rată mașină', category: 'loan_personal',   amount: 500, frequency: 'monthly', startYear: 1, endYear: 5, indexed: false, growth: 0 },
    { id: 'ri',   name: 'Rată apartament', category: 'loan_investment', amount: 700, frequency: 'monthly', startYear: 3, endYear: 8, indexed: false, growth: 0 },
    { id: 'a1',   name: 'Aport', category: 'injection',          amount: 30000, frequency: 'oneoff', startYear: 1, endYear: 1, indexed: false, growth: 0 },
  ],
  overrides: [
    { id: 'm1', stream: 'salaries', startYear: 2, endYear: 3, mode: 'scale', value: 0.5, note: 'Maternitate', preset: 'maternity' },
  ],
};

const { rows } = computeProjection(state);
let pass = true;
const fail = (msg) => { pass = false; console.log('❌ ' + msg); };
const approx = (a, b) => Math.abs(a - b) < 0.5;

// 1. Invariante structurale pe toate rândurile
for (const r of rows) {
  // ratele de investiții NU mai intră la adiționale (sunt la „Ch. investiții")
  if (!approx(r.additionalExpenses, r.exChildren + r.exLoanPersonal + r.exOther))
    fail(`an ${r.year}: ch. adiționale ≠ suma categoriilor (copii + rate personale + alte)`);
  if (!approx(r.livingIncome, r.salaries + r.customIncome + r.pension))
    fail(`an ${r.year}: venit trai ≠ salarii + alte + pensie`);
  if (!approx(r.savings, r.livingIncome - r.livingExpenses))
    fail(`an ${r.year}: economii ≠ venit trai − chelt. trai (fără investiții)`);
  if (!approx(r.investmentNet, r.investmentIncome - r.investmentExpenses))
    fail(`an ${r.year}: net investiții greșit`);
  if (!approx(r.remaining, r.initial + r.savings + r.injections + r.investmentNet))
    fail(`an ${r.year}: val. rămasă greșită`);
  const expGain = r.initial > 0 ? r.initial * 0.08 : 0;
  if (!approx(r.capitalGain, expGain)) fail(`an ${r.year}: câștigul de capital nu e din valoarea inițială`);
  if (!approx(r.final, r.remaining + r.capitalGain)) fail(`an ${r.year}: val. finală greșită`);
  if (!approx(r.passiveIncome, r.capitalGain + r.investmentIncome)) fail(`an ${r.year}: venit pasiv greșit`);
  if (r.fiThreshold > 0 && r.independent !== (r.passiveIncome >= r.fiThreshold)) fail(`an ${r.year}: flag IF greșit`);
}

// 2. Valori calculate manual pentru anul 1
const y1 = rows[0];
const expect = { capitalGain: 24000, passiveIncome: 43968, final: 378528, investmentIncome: 19968 };
for (const k of Object.keys(expect)) {
  if (!approx(y1[k], expect[k])) fail(`an 1: ${k} = ${Math.round(y1[k])}, așteptat ${expect[k]}`);
}

// 2b. Rata de investiție (apartament, anii 3–8) intră la „Ch. investiții", nu la adiționale
const y3 = rows[2];
if (!approx(y3.exLoanInvestment, 700 * 12)) fail(`an 3: rata investiție = ${Math.round(y3.exLoanInvestment)}, așteptat 8400`);
if (y3.exLoanInvestment > 0 && !(y3.investmentExpenses > y3.exLoanInvestment))
  fail('an 3: rata de investiție nu e inclusă în Ch. investiții');

// 3. Note automate: copilul apare în anul 2; rata mașină se termină în anul 5
const has = (t, frag) => lifeNotes(state, t).some(n => n.includes(frag));
if (!has(2, 'Apare copil')) fail('lipsește nota „Apare copil" în anul 2');
if (!has(5, 'Se termină rata')) fail('lipsește nota „Se termină rata" în anul 5');
if (!has(2, 'Maternitate')) fail('lipsește nota de eveniment „Maternitate" în anul 2');

console.log('An 1:', JSON.stringify({
  salarii: Math.round(y1.salaries), chirii: Math.round(y1.investmentIncome),
  chAdit: Math.round(y1.additionalExpenses), economii: Math.round(y1.savings),
  castig: Math.round(y1.capitalGain), venitPasiv: Math.round(y1.passiveIncome), final: Math.round(y1.final),
}, null, 0));
console.log('Note an 2:', lifeNotes(state, 2).join(' | '));
console.log('\n' + (pass ? '✅ MOTOR VALIDAT — invariante + valori manuale corecte.' : '❌ TEST EȘUAT.'));
process.exit(pass ? 0 : 1);
