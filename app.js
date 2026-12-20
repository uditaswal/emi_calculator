'use strict';

const $ = id => document.getElementById(id);

const PRESET_KEY = 'emi-calculator-presets';
const SESSION_KEY = 'emi-calculator-session';
const THEME_KEY = 'emi-calculator-theme';
const LAKH = 1e5;
const MAX_AMOUNT = 1e11;

const UNITS = {
  rupee: { label: '₹', size: 1 },
  hundred: { label: 'Hundred', size: 1e2 },
  thousand: { label: 'Thousand', size: 1e3 },
  lakh: { label: 'Lakh', size: 1e5 },
  million: { label: 'Million', size: 1e6 },
  crore: { label: 'Crore', size: 1e7 },
  billion: { label: 'Billion', size: 1e9 }
};

// Money fields hold rupees. `slider` is the usual drag range; typed values may go past it.
const FIELDS = {
  price: { parent: 'priceField', label: 'Purchase price', money: true, unit: 'lakh', min: 0, max: 2 * MAX_AMOUNT },
  loan: { parent: 'fields', label: 'Loan amount', money: true, unit: 'lakh', min: 1000, max: MAX_AMOUNT, slider: [1e5, 3e7, 50000] },
  down: { parent: 'fields', label: 'Down payment', money: true, unit: 'lakh', min: 0, max: MAX_AMOUNT, slider: [0, 1.5e7, 50000] },
  rate: { parent: 'fields', label: 'Annual interest rate', suffix: '%', min: 0, max: 15, slider: [0, 15, 0.05] },
  emi: { parent: 'emiField', label: 'Monthly EMI', money: true, unit: 'rupee', min: 1000, max: MAX_AMOUNT, slider: [1000, 500000, 1000] },
  tenure: { parent: 'tenureField', label: 'Loan tenure', suffix: 'years', integer: true, min: 1, max: 30, slider: [1, 30, 1] },
  extra: { parent: 'extraField', label: 'Extra monthly repayment', money: true, unit: 'rupee', min: 0, max: MAX_AMOUNT, slider: [0, 250000, 1000] },
  offset: { parent: 'offsetField', label: 'Monthly income that offsets the EMI', money: true, unit: 'rupee', min: 0, max: MAX_AMOUNT, slider: [0, 200000, 500], note: 'Rent, a tenant or anyone else paying part of it.' },
  income: { parent: 'incomeField', label: 'Monthly take-home income', money: true, unit: 'rupee', min: 0, max: MAX_AMOUNT }
};

// Fields in a group share a unit. Purchase amounts and monthly amounts differ too much in size to share one.
const UNIT_GROUPS = [['price', 'loan', 'down'], ['emi', 'extra', 'offset', 'income']];
const SMALLER_UNIT = { billion: 'million', million: 'thousand', crore: 'lakh', lakh: 'thousand', thousand: 'rupee', hundred: 'rupee' };

// price: null means "loan + down payment".
const DEFAULTS = { price: null, loan: 80 * LAKH, down: 30 * LAKH, rate: 7.25, tenure: 20, emi: 0, extra: 0, offset: 0, people: 3, mode: 'tenure' };

let state = { ...DEFAULTS };
let income = 0;
let autoUnits = true;
const units = Object.fromEntries(Object.entries(FIELDS).filter(([, f]) => f.money).map(([key, f]) => [key, f.unit]));

/* ---------- Formatting and maths ---------- */

const money = n => Number.isFinite(n) ? '₹' + Math.round(n).toLocaleString('en-IN') : '—';
const compact = n => n >= 1e7 ? '₹' + +(n / 1e7).toFixed(2) + ' Cr' : n >= 1e5 ? '₹' + +(n / 1e5).toFixed(2) + ' L' : money(n);
const duration = n => !Number.isFinite(n) ? 'Not repayable' : n === 0 ? '0 months' : [Math.floor(n / 12) ? Math.floor(n / 12) + ' yr' : '', n % 12 ? n % 12 + ' mo' : ''].filter(Boolean).join(' ');
const emiFor = (principal, r, n) => r === 0 ? principal / n : principal * r / -Math.expm1(-n * Math.log1p(r));
const loanFor = (payment, r, n) => r === 0 ? payment * n : payment * -Math.expm1(-n * Math.log1p(r)) / r;

// Month-by-month reducing balance; the last payment is capped to what is still owed.
function amortize(principal, r, payment) {
  const never = { months: Infinity, interest: Infinity, rows: [] };
  if (payment <= 0 || (r > 0 && payment <= principal * r)) return never;
  const expected = r === 0 ? principal / payment : -Math.log1p(-principal * r / payment) / Math.log1p(r);
  if (!Number.isFinite(expected) || expected > 12000) return { months: Math.ceil(expected), interest: Infinity, rows: [] };

  let balance = principal, interest = 0, months = 0, yearPrincipal = 0, yearInterest = 0;
  const rows = [];
  // Stop under half a rupee so rounding residue on large loans does not add a month.
  while (balance > 0.5 && months < 12000) {
    const charge = balance * r;
    const paid = Math.min(balance, Math.max(0, payment - charge));
    balance -= paid;
    interest += charge;
    yearPrincipal += paid;
    yearInterest += charge;
    months++;
    if (months % 12 === 0 || balance <= 0.5) {
      rows.push({ year: Math.ceil(months / 12), principal: yearPrincipal, interest: yearInterest, balance: balance <= 0.5 ? 0 : balance });
      yearPrincipal = yearInterest = 0;
    }
  }
  return { months, interest, rows };
}

/* ---------- Fields ---------- */

const getValue = key => key === 'income' ? income : key === 'price' ? (state.price ?? state.loan + state.down) : state[key];
const setValue = (key, value) => { if (key === 'income') income = value; else state[key] = value; };
const sizeOf = key => FIELDS[key].money ? UNITS[units[key]].size : 1;

// Step down a unit when the amount would read as less than 0.1, e.g. ₹5 lakh stays in lakh rather than 0.05 crore.
function readableUnit(value, unit) {
  while (value > 0 && value / UNITS[unit].size < 0.1 && SMALLER_UNIT[unit]) unit = SMALLER_UNIT[unit];
  return unit;
}

// The other fields in the leader's group take its unit. Amounts do not change, only how they are shown.
function matchUnits(leader) {
  const group = UNIT_GROUPS.find(keys => keys.includes(leader));
  if (!autoUnits || !group) return;
  for (const key of group) {
    if (key !== leader) units[key] = readableUnit(getValue(key), units[leader]);
  }
}

function makeField(key) {
  const f = FIELDS[key];
  const div = document.createElement('div');
  const unitControl = f.money
    ? `<select id="${key}Unit" aria-label="${f.label} unit">${Object.entries(UNITS).map(([id, u]) => `<option value="${id}">${u.label}</option>`).join('')}</select>`
    : `<span class="suffix">${f.suffix}</span>`;
  div.innerHTML = `
    <div class="field-head">
      <label for="${key}Input">${f.label}</label>
      <div class="number"><input type="number" id="${key}Input" step="any" min="0" inputmode="${f.integer ? 'numeric' : 'decimal'}" placeholder="0">${unitControl}</div>
    </div>
    ${f.money ? `<div class="hint"><span id="${key}Hint"></span></div>` : ''}
    ${f.slider ? `<input type="range" id="${key}Range" step="${f.slider[2]}" aria-label="${f.label} slider"><div class="limits"><span id="${key}Min"></span><span id="${key}Max"></span></div>` : ''}
    ${f.note ? `<div class="sub">${f.note}</div>` : ''}`;
  $(f.parent).append(div);

  const input = $(key + 'Input');
  const typed = () => input.valueAsNumber * sizeOf(key);
  input.addEventListener('input', () => {
    const value = typed();
    if (Number.isFinite(value) && value >= f.min && value <= f.max && (!f.integer || Number.isInteger(value))) {
      setValue(key, value);
      render({ typing: key });
    }
  });
  input.addEventListener('change', () => {
    const value = typed();
    if (Number.isFinite(value)) setValue(key, Math.min(f.max, Math.max(f.min, f.integer ? Math.round(value) : value)));
    else if (key === 'price') state.price = null;
    else if (key === 'income' || key === 'offset' || key === 'extra') setValue(key, 0);
    // Only price and loan lead on typing, so editing a smaller amount never overrides their unit.
    if (key === 'price' || key === 'loan') matchUnits(key);
    render();
  });
  input.addEventListener('blur', () => render());

  if (f.money) {
    $(key + 'Unit').addEventListener('change', event => {
      units[key] = event.target.value;
      matchUnits(key);
      render();
    });
  }
  if (f.slider) {
    $(key + 'Range').addEventListener('input', event => { setValue(key, Number(event.target.value)); render({ dragging: key }); });
  }
}

function syncField(key, { typing, dragging }) {
  const f = FIELDS[key];
  const value = getValue(key);
  const blank = key === 'income' && value === 0;
  if (f.money) $(key + 'Unit').value = units[key];
  if (typing !== key) $(key + 'Input').value = blank ? '' : String(Number((value / sizeOf(key)).toPrecision(12)));
  if (f.money && key !== 'price') $(key + 'Hint').textContent = blank ? '' : units[key] === 'rupee' ? (value >= 1e5 ? compact(value) : money(value)) : money(value);
  if (!f.slider) return;

  const range = $(key + 'Range');
  const [min, usualMax] = f.slider;
  // Stretch the slider for large typed values, but never while it is being dragged.
  if (dragging !== key) {
    let max = usualMax;
    if (value > usualMax) {
      const step = 10 ** Math.floor(Math.log10(value));
      max = Math.ceil(value * 1.25 / step) * step;
    }
    range.min = min;
    range.max = max;
    const show = f.money ? compact : n => key === 'rate' ? n + '%' : n + (n === 1 ? ' year' : ' years');
    $(key + 'Min').textContent = show(min);
    $(key + 'Max').textContent = show(max);
  }
  range.value = value;
  range.style.setProperty('--fill', (Number(range.value) - range.min) / (range.max - range.min) * 100 + '%');
}

/* ---------- Funding check ---------- */

function renderFunding(r, months) {
  const byEmi = state.mode === 'emi';
  const price = getValue('price');
  const financed = byEmi ? loanFor(state.emi, r, months) : state.loan;
  let gap = price - state.down - financed;
  // A rupee a month of rounding in a typed EMI is not a real mismatch.
  if (Math.abs(gap) <= (byEmi ? months : 1)) gap = 0;

  const funded = state.down + financed;
  const whole = Math.max(price, funded) || 1;
  const overlap = Math.max(0, -gap);
  const loanPart = Math.max(0, financed - overlap);
  $('downBar').style.width = Math.min(state.down, price) / whole * 100 + '%';
  $('loanBar').style.width = Math.max(0, Math.min(financed, price - state.down)) / whole * 100 + '%';
  $('gapBar').style.width = Math.abs(gap) / whole * 100 + '%';
  $('gapBar').className = gap > 0 ? 'short' : 'over';
  const share = n => price > 0 ? (n / price * 100).toFixed(1) + '%' : '—';
  $('downPct').textContent = '● Down payment ' + share(state.down);
  $('loanPct').textContent = (byEmi ? '● EMI covers ' : '● Loan ') + share(gap < 0 ? loanPart : financed);
  $('downPct').style.color = 'var(--down)';
  $('loanPct').style.color = 'var(--loan)';
  $('gapPct').textContent = gap > 0 ? 'Remaining ' + share(gap) : gap < 0 ? 'Excess ' + share(-gap) : '';

  const source = byEmi ? `${money(financed)} that ${money(state.emi)}/month repays in ${duration(months)}` : `${money(state.loan)} loan`;
  $('gap').className = 'gap' + (gap > 0 ? ' short' : gap < 0 ? ' over' : '');
  $('gapLabel').textContent = gap > 0 ? 'Remaining to arrange' : gap < 0 ? 'Excess over the price' : '✓ Fully funded';
  $('gapAmount').textContent = gap === 0 ? money(price) : money(Math.abs(gap));
  $('gapDetail').textContent = `${money(state.down)} down payment + ${source} = ${money(funded)}, against a price of ${money(price)}.`;

  const fixes = [];
  if (gap !== 0) {
    const needed = price - state.down;
    if (!byEmi && needed >= FIELDS.loan.min && needed <= FIELDS.loan.max) fixes.push(['Set loan to ' + compact(needed), () => { state.loan = needed; }]);
    const emiNeeded = Math.ceil(emiFor(needed, r, months));
    if (byEmi && emiNeeded >= FIELDS.emi.min && emiNeeded <= FIELDS.emi.max) fixes.push(['Set EMI to ' + money(emiNeeded), () => { state.emi = emiNeeded; }]);
    const downNeeded = Math.round(price - financed);
    if (downNeeded >= 0 && downNeeded <= FIELDS.down.max) fixes.push(['Set down payment to ' + compact(downNeeded), () => { state.down = downNeeded; }]);
  }
  // Rebuild only on change, so a focused button is not replaced under the user.
  const signature = fixes.map(([label]) => label).join('|');
  if ($('gapActions').dataset.signature !== signature) {
    $('gapActions').dataset.signature = signature;
    $('gapActions').replaceChildren(...fixes.map(([label, apply]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn';
      button.textContent = label;
      button.addEventListener('click', () => {
        // Keep the typed price fixed while the fix changes loan or down payment.
        state.price = price;
        apply();
        render();
      });
      return button;
    }));
  }

  const hint = $('priceHint');
  if (state.price === null) {
    hint.textContent = 'Auto: loan + down payment. Type a price to compare.';
  } else {
    const auto = document.createElement('button');
    auto.type = 'button';
    auto.className = 'link';
    auto.textContent = 'Use loan + down payment';
    auto.addEventListener('click', () => { state.price = null; render(); });
    hint.replaceChildren(money(price) + ' · ', auto);
  }
  return gap;
}

/* ---------- Render ---------- */

function render(source = {}) {
  const r = state.rate / 1200;
  const months = state.tenure * 12;
  const byEmi = state.mode === 'emi';
  const base = byEmi ? state.emi : emiFor(state.loan, r, months);
  if (!byEmi) state.emi = base;

  const total = base + state.extra;
  const net = total - state.offset;
  const baseline = amortize(state.loan, r, base);
  const actual = amortize(state.loan, r, total);
  const valid = Number.isFinite(actual.interest);

  for (const key of Object.keys(FIELDS)) syncField(key, source);
  const gap = renderFunding(r, months);

  $('emiField').hidden = !byEmi;
  $('tenureField').querySelector('label').textContent = byEmi ? 'Target tenure' : 'Loan tenure';
  for (const [id, active] of [['modeTenure', !byEmi], ['modeEmi', byEmi]]) {
    $(id).classList.toggle('active', active);
    $(id).setAttribute('aria-pressed', active);
  }
  for (const button of $('people').children) {
    const active = Number(button.dataset.n) === state.people;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active);
  }
  $('derived').textContent = byEmi
    ? `This EMI closes the ${compact(state.loan)} loan in ${duration(baseline.months)} (before extra payments).`
    : `Calculated base EMI: ${money(base)}`;

  const label = state.offset === 0 ? 'Total monthly payment' : net >= 0 ? 'Net monthly payment' : 'Net monthly surplus';
  $('monthlyLabel').textContent = label;
  $('monthly').textContent = money(Math.abs(net));
  $('monthlyNote').textContent = state.offset > 0
    ? `${money(total)} payment − ${money(state.offset)} income`
    : state.extra > 0 ? `${money(base)} EMI + ${money(state.extra)} extra` : '';
  $('perPerson').textContent = money(Math.max(0, net) / state.people);
  $('duration').textContent = duration(actual.months);

  $('baseEmi').textContent = money(base);
  $('interest').textContent = money(actual.interest);
  $('saved').textContent = valid && Number.isFinite(baseline.interest) ? money(Math.max(0, baseline.interest - actual.interest)) : '—';
  $('timeSaved').textContent = valid && Number.isFinite(baseline.months) ? duration(Math.max(0, baseline.months - actual.months)) : '—';
  $('purchase').textContent = money(state.loan + state.down);
  $('repayment').textContent = valid ? money(state.loan + actual.interest) : '—';
  const allIn = state.loan + state.down + actual.interest;
  $('allIn').textContent = valid ? money(allIn) : '—';
  $('netCostRow').hidden = !(valid && state.offset > 0);
  if (valid) $('netCost').textContent = money(allIn - state.offset * actual.months);

  $('chartGroup').hidden = !valid;
  $('schedule').hidden = !valid;
  if (valid) {
    const a = state.loan / allIn * 100;
    const b = (state.loan + actual.interest) / allIn * 100;
    $('donut').style.background = `conic-gradient(var(--loan) 0% ${a}%, var(--interest) ${a}% ${b}%, var(--down) ${b}% 100%)`;
    $('donutTotal').textContent = compact(allIn);
    $('legendLoan').textContent = money(state.loan);
    $('legendInterest').textContent = money(actual.interest);
    $('legendDown').textContent = money(state.down);
    $('scheduleBody').innerHTML = actual.rows.map(x => `<tr><td>${x.year}</td><td>${money(x.principal)}</td><td>${money(x.interest)}</td><td>${money(x.balance)}</td></tr>`).join('');
  }

  const ratio = income > 0 ? Math.max(0, net) / income * 100 : null;
  const tone = ratio === null ? '' : ratio <= 30 ? 'good' : ratio <= 40 ? 'caution' : 'high';
  $('affordabilityResult').className = 'affordability ' + tone;
  $('incomeRatio').textContent = ratio === null ? '—' : ratio.toFixed(1) + '%';
  $('incomeGuidance').textContent = {
    '': 'Enter income to see the payment share.',
    good: 'At or below 30% of take-home income.',
    caution: 'Review other debts and regular expenses.',
    high: 'This may leave less room for other costs.'
  }[tone];

  let warning = '';
  if (total <= state.loan * r) warning = `This payment does not cover more than the first month’s interest (${money(state.loan * r)}). Increase the EMI or extra repayment to reduce the principal.`;
  else if (!valid) warning = 'The repayment duration is too long to display reliably. Increase the monthly payment.';
  else if (actual.months > 360) warning = 'Estimated duration exceeds 30 years. Many lenders may not offer this tenure.';
  else if (!Number.isFinite(baseline.months)) warning = 'The base EMI alone does not repay the loan. The extra monthly payment is essential for this result.';
  $('warning').hidden = !warning;
  $('warning').textContent = warning;

  $('summaryLabel').textContent = label;
  $('summaryValue').textContent = money(Math.abs(net)) + ' /mo';
  $('summaryGap').textContent = gap > 0 ? compact(gap) + ' short' : gap < 0 ? compact(-gap) + ' excess' : '';

  saveSession();
}

/* ---------- Saved values and presets ---------- */

// Presets store loan, down payment and price in lakh, so older exports keep working.
const toPresetValues = s => ({ ...s, loan: s.loan / LAKH, down: s.down / LAKH, price: s.price === null ? null : s.price / LAKH });
const fromPresetValues = v => ({
  price: v.price == null ? null : v.price * LAKH,
  loan: v.loan * LAKH,
  down: v.down * LAKH,
  rate: v.rate,
  tenure: v.tenure,
  emi: v.emi,
  extra: v.extra,
  offset: v.offset ?? 0,
  people: v.people,
  mode: v.mode
});

function validPreset(p) {
  if (!p || typeof p !== 'object' || typeof p.name !== 'string' || !p.name.trim() || p.name.trim().length > 40 || !p.values || typeof p.values !== 'object') return false;
  const v = p.values;
  const within = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
  return (v.mode === 'tenure' || v.mode === 'emi')
    && within(v.loan, FIELDS.loan.min / LAKH, MAX_AMOUNT / LAKH)
    && within(v.down, 0, MAX_AMOUNT / LAKH)
    && within(v.rate, 0, 15)
    && within(v.tenure, 1, 30) && Number.isInteger(v.tenure)
    && within(v.emi, v.mode === 'emi' ? FIELDS.emi.min : 0, MAX_AMOUNT)
    && within(v.extra, 0, MAX_AMOUNT)
    && within(v.people, 1, 5) && Number.isInteger(v.people)
    && (v.offset == null || within(v.offset, 0, MAX_AMOUNT))
    && (v.price == null || within(v.price, 0, 2 * MAX_AMOUNT / LAKH));
}

function saveSession() {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ values: toPresetValues(state), income, units, autoUnits }));
  } catch (error) { /* Storage can be blocked; the calculator still works without it. */ }
}

function loadSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY));
    if (!saved) return;
    if (validPreset({ name: 'session', values: saved.values })) state = fromPresetValues(saved.values);
    if (Number.isFinite(saved.income) && saved.income >= 0) income = saved.income;
    if (typeof saved.autoUnits === 'boolean') autoUnits = saved.autoUnits;
    for (const key of Object.keys(units)) if (Object.hasOwn(UNITS, saved.units?.[key])) units[key] = saved.units[key];
  } catch (error) { /* Ignore unreadable saved values and start from the defaults. */ }
}

const starter = (name, values) => ({ name, values: { price: null, emi: 0, extra: 0, offset: 0, people: 1, mode: 'tenure', ...values } });
const builtinPresets = [
  starter('Thar · car loan', { loan: 15, down: 5, rate: 9, tenure: 5 }),
  starter('Baleno · car loan', { loan: 8, down: 2, rate: 9, tenure: 5 }),
  starter('₹1 Cr loan', { loan: 100, down: 0, rate: 7.25, tenure: 20 }),
  starter('₹50 L loan', { loan: 50, down: 0, rate: 7.25, tenure: 20 }),
  starter('₹10 L loan', { loan: 10, down: 0, rate: 7.25, tenure: 10 }),
  starter('₹5 L loan', { loan: 5, down: 0, rate: 7.25, tenure: 5 }),
  starter('₹2 L monthly EMI', { loan: 100, down: 0, rate: 8.5, tenure: 20, emi: 200000, mode: 'emi' })
];
let customPresets = [];
let editingPreset = null;

const setPresetStatus = message => { $('presetStatus').textContent = message; };

function saveCustomPresets() {
  try {
    localStorage.setItem(PRESET_KEY, JSON.stringify(customPresets));
    return true;
  } catch (error) {
    setPresetStatus('Could not save presets to this browser.');
    return false;
  }
}

function loadCustomPresets() {
  try {
    const saved = localStorage.getItem(PRESET_KEY);
    if (saved === null) return;
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed) || parsed.length > 100 || !parsed.every(validPreset)) throw new Error('Invalid saved presets');
    customPresets = parsed.map(p => ({ name: p.name.trim(), values: p.values }));
  } catch (error) {
    customPresets = [];
    setPresetStatus('Saved presets could not be loaded.');
  }
}

function presetDetails({ values: v }) {
  return v.mode === 'emi' ? 'Monthly EMI ' + money(v.emi) : `${compact(v.loan * LAKH)} loan · ${v.rate}% · ${v.tenure} yr`;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makePresetCard(preset, editable) {
  const item = element('article', 'preset-item');
  const apply = element('button', 'preset-select');
  apply.type = 'button';
  apply.append(element('span', 'preset-name', preset.name), element('span', 'preset-detail', presetDetails(preset)));
  apply.addEventListener('click', () => {
    state = fromPresetValues(preset.values);
    if (autoUnits) units.loan = readableUnit(state.loan, units.loan);
    matchUnits('loan');
    render();
    $('presetDrawer').close();
  });
  item.append(apply);
  if (!editable) return item;

  const controls = element('div', 'preset-controls');
  const edit = element('button', 'btn', 'Edit');
  edit.type = 'button';
  edit.addEventListener('click', () => openPresetEditor(preset));
  const remove = element('button', 'btn delete', 'Delete');
  remove.type = 'button';
  remove.addEventListener('click', () => {
    if (!window.confirm(`Delete the preset "${preset.name}"?`)) return;
    customPresets = customPresets.filter(saved => saved !== preset);
    const saved = saveCustomPresets();
    renderPresets();
    if (saved) setPresetStatus('Preset deleted.');
  });
  controls.append(edit, remove);
  item.append(controls);
  return item;
}

function renderPresets() {
  $('builtinPresets').replaceChildren(...builtinPresets.map(p => makePresetCard(p, false)));
  $('presets').replaceChildren(...customPresets.map(p => makePresetCard(p, true)));
  $('customPresetGroup').hidden = customPresets.length === 0;
}

const PRESET_INPUTS = { price: 'presetPrice', loan: 'presetLoan', down: 'presetDown', rate: 'presetRate', tenure: 'presetTenure', emi: 'presetEmi', extra: 'presetExtra', offset: 'presetOffset', people: 'presetPeople' };

function openPresetEditor(preset) {
  editingPreset = preset;
  const values = preset ? preset.values : toPresetValues(state);
  $('presetDialogTitle').textContent = preset ? 'Edit preset' : 'Add preset';
  $('presetName').value = preset ? preset.name : '';
  for (const [key, id] of Object.entries(PRESET_INPUTS)) $(id).value = values[key] ?? (key === 'offset' ? 0 : '');
  $('presetMode').value = values.mode;
  $('presetFormError').textContent = '';
  $('presetDrawer').close();
  $('presetDialog').showModal();
  $('presetName').focus();
}

$('presetForm').addEventListener('submit', event => {
  event.preventDefault();
  const values = Object.fromEntries(Object.entries(PRESET_INPUTS).map(([key, id]) => [key, $(id).valueAsNumber]));
  if ($('presetPrice').value === '') values.price = null;
  const preset = { name: $('presetName').value.trim(), values: { ...values, mode: $('presetMode').value } };
  const fail = message => { $('presetFormError').textContent = message; };
  if (!validPreset(preset)) return fail('Check the preset name and loan values. A monthly EMI needs at least ₹1,000.');

  const current = customPresets.indexOf(editingPreset);
  const duplicate = customPresets.findIndex(p => p.name.toLowerCase() === preset.name.toLowerCase());
  if (duplicate >= 0 && duplicate !== current) return fail('A preset with that name already exists. Choose another name.');
  if (current < 0 && customPresets.length >= 100) return fail('You can save up to 100 presets.');

  if (current >= 0) customPresets[current] = preset;
  else customPresets.push(preset);
  const saved = saveCustomPresets();
  renderPresets();
  $('presetDialog').close();
  if (saved) setPresetStatus('Preset saved in this browser.');
});

$('presetFile').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  if (file.size > 1024 * 1024) return setPresetStatus('Import file is too large (maximum 1 MB).');
  try {
    const parsed = JSON.parse(await file.text());
    if (!Array.isArray(parsed) || parsed.length > 100 || !parsed.every(validPreset)) throw new Error('Invalid preset file');
    const merged = [...customPresets];
    for (const item of parsed) {
      const preset = { name: item.name.trim(), values: item.values };
      const existing = merged.findIndex(p => p.name.toLowerCase() === preset.name.toLowerCase());
      if (existing >= 0) merged[existing] = preset;
      else merged.push(preset);
    }
    if (merged.length > 100) throw new Error('Too many presets');
    customPresets = merged;
    const saved = saveCustomPresets();
    renderPresets();
    if (saved) setPresetStatus(`${parsed.length} preset${parsed.length === 1 ? '' : 's'} imported.`);
  } catch (error) {
    setPresetStatus('Import failed. Choose a valid presets JSON file.');
  }
});

$('exportPresets').addEventListener('click', () => {
  if (customPresets.length === 0) return setPresetStatus('Add a preset before exporting.');
  const url = URL.createObjectURL(new Blob([JSON.stringify(customPresets, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'emi-calculator-presets.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  setPresetStatus('Presets exported.');
});

/* ---------- Page controls ---------- */

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('themeToggle').textContent = theme === 'dark' ? '☀ Light mode' : '☾ Dark mode';
}

let storedTheme = null;
try { storedTheme = localStorage.getItem(THEME_KEY); } catch (error) { /* Storage blocked. */ }
applyTheme(storedTheme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

$('themeToggle').addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(theme);
  try { localStorage.setItem(THEME_KEY, theme); } catch (error) { /* Storage blocked. */ }
});

$('openPresets').addEventListener('click', () => {
  $('presetDrawer').showModal();
  $('openPresets').setAttribute('aria-expanded', 'true');
  $('closePresets').focus();
});
$('closePresets').addEventListener('click', () => $('presetDrawer').close());
$('presetDrawer').addEventListener('close', () => $('openPresets').setAttribute('aria-expanded', 'false'));
$('presetDrawer').addEventListener('click', event => { if (event.target === $('presetDrawer')) $('presetDrawer').close(); });
$('presetDialog').addEventListener('close', () => $('openPresets').focus());
$('addPreset').addEventListener('click', () => openPresetEditor(null));
$('presetClose').addEventListener('click', () => $('presetDialog').close());
$('presetCancel').addEventListener('click', () => $('presetDialog').close());
$('importPresets').addEventListener('click', () => $('presetFile').click());

$('modeEmi').addEventListener('click', () => {
  if (state.mode === 'emi') return;
  state.emi = Math.round(emiFor(state.loan, state.rate / 1200, state.tenure * 12));
  state.mode = 'emi';
  render();
});
$('modeTenure').addEventListener('click', () => {
  if (state.mode === 'tenure') return;
  const months = amortize(state.loan, state.rate / 1200, state.emi).months;
  state.tenure = Number.isFinite(months) ? Math.max(1, Math.min(30, Math.round(months / 12))) : 30;
  state.mode = 'tenure';
  render();
});
// Reset clears the loan scenario; take-home income and unit choices are kept.
$('reset').addEventListener('click', () => { state = { ...DEFAULTS }; render(); });

for (let n = 1; n <= 5; n++) {
  const button = element('button', '', n);
  button.type = 'button';
  button.dataset.n = n;
  button.setAttribute('aria-label', n === 1 ? '1 person' : n + ' people');
  button.addEventListener('click', () => { state.people = n; render(); });
  $('people').append(button);
}

new IntersectionObserver(([entry]) => $('summaryBar').classList.toggle('show', !entry.isIntersecting)).observe($('hero'));

loadSession();
Object.keys(FIELDS).forEach(makeField);
$('autoUnits').checked = autoUnits;
$('autoUnits').addEventListener('change', event => {
  autoUnits = event.target.checked;
  matchUnits('loan');
  matchUnits('emi');
  render();
});
loadCustomPresets();
renderPresets();
render();
