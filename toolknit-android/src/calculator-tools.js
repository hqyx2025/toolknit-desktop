import { calculateInterest, formatInterestMoney } from '@toolknit-desktop/features/interest-calculator/core.js';
import { calculateMortgage } from '@toolknit-desktop/features/mortgage-calculator/core.js';
import { BMI_INPUT_LIMITS, calculateBmi } from '@toolknit-desktop/features/bmi-calculator/core.js';
import { publishText } from './tool-ui.js';

const number = (name, label, value, min, max, step = 'any') =>
  `<label>${label}<input name="${name}" type="number" inputmode="decimal" value="${value}" min="${min}" max="${max}" step="${step}" required></label>`;
const select = (name, label, choices) =>
  `<label>${label}<select name="${name}">${choices.map(([value, title]) => `<option value="${value}">${title}</option>`).join('')}</select></label>`;

function scheduleTool(page, { fields, calculate, headings, update, fileName }) {
  page.innerHTML = `<form class="section">${fields}<button class="primary">计算</button>
    <output class="status" aria-live="polite"></output></form>
    <section class="section" id="schedule" hidden>
      <div class="table-scroll"><table><thead><tr>${headings.map(title => `<th scope="col">${title}</th>`).join('')}</tr></thead><tbody></tbody></table></div>
      <div class="actions"><button class="secondary" id="previous">上一页</button><button class="secondary" id="next">下一页</button></div>
      <span id="schedule-page"></span><button class="secondary" id="csv">保存 CSV</button><p role="status" id="csv-status"></p>
    </section>`;
  const form = page.querySelector('form');
  const output = form.querySelector('output');
  const schedule = page.querySelector('#schedule');
  const previous = page.querySelector('#previous');
  const next = page.querySelector('#next');
  let rows = [];
  let index = 0;
  const size = 20;
  function display() {
    const count = Math.ceil(rows.length / size);
    previous.disabled = index === 0;
    next.disabled = index + 1 >= count;
    page.querySelector('#schedule-page').textContent = `第 ${index + 1} / ${count} 页`;
    page.querySelector('tbody').innerHTML = rows.slice(index * size, (index + 1) * size)
      .map(row => `<tr>${row.map(value => `<td>${formatInterestMoney(value)}</td>`).join('')}</tr>`).join('');
  }
  previous.onclick = () => { index--; display(); };
  next.onclick = () => { index++; display(); };
  page.querySelector('#csv').onclick = () => {
    const csv = [headings.join(','), ...rows.map(row => row.map((value, i) => i === 0 ? value : value.toFixed(2)).join(','))].join('\r\n');
    void publishText('\ufeff' + csv, 'csv', fileName, page.querySelector('#csv-status'));
  };
  form.oninput = () => { schedule.hidden = true; output.textContent = ''; update?.(form); };
  update?.(form);
  form.onsubmit = event => {
    event.preventDefault();
    const result = calculate(Object.fromEntries(new FormData(form)));
    if (!result) {
      schedule.hidden = true;
      output.textContent = '请检查金额、利率与期限，每月定投的期限必须是整月';
      return;
    }
    output.textContent = result.summary;
    rows = result.rows;
    index = 0;
    display();
    schedule.hidden = false;
  };
}

function renderInterest(page) {
  scheduleTool(page, {
    fields: select('mode', '计息方式', [['simple', '单利'], ['compound', '复利'], ['recurring', '每月定投']])
      + number('principal', '本金（元）', 10000, .01, 90000000000000)
      + number('regularAmount', '每月投入（元）', 1000, .01, 90000000000000)
      + number('annualRate', '年利率（%）', 3, 0, 100) + number('termYears', '期限（年）', 1, 1 / 365, 100)
      + select('frequency', '复利频率', [['yearly', '每年'], ['monthly', '每月'], ['daily', '每日']]),
    headings: ['期次', '本期投入（元）', '本期利息（元）', '期末金额（元）'],
    fileName: 'ToolKnit-interest',
    update({ elements }) {
      for (const [name, visible] of [['frequency', elements.mode.value === 'compound'],
        ['principal', elements.mode.value !== 'recurring'], ['regularAmount', elements.mode.value === 'recurring']]) {
        elements[name].closest('label').hidden = !visible;
        elements[name].disabled = !visible;
      }
    },
    calculate(params) {
      const value = calculateInterest(params);
      if (!value) return null;
      return {
        summary: `累计投入 ${formatInterestMoney(value.totalInvested)} 元\n总利息 ${formatInterestMoney(value.totalInterest)} 元\n本息合计 ${formatInterestMoney(value.totalAmount)} 元`,
        rows: value.schedule.map(row => [row.period, row.invested, row.interest, row.balance])
      };
    }
  });
}

function renderMortgage(page) {
  scheduleTool(page, {
    fields: select('method', '还款方式', [['equalPayment', '等额本息'], ['equalPrincipal', '等额本金']])
      + number('amountWan', '贷款金额（万元）', 100, .01, 100000)
      + number('termYears', '期限（年）', 30, 1 / 12, 50)
      + number('annualRate', '年利率（%）', 3.5, .001, 30),
    headings: ['月份', '本金（元）', '利息（元）', '剩余本金（元）'],
    fileName: 'ToolKnit-mortgage',
    calculate(params) {
      const value = calculateMortgage(params);
      if (!value) return null;
      return {
        summary: `月供 ${value.monthlyDisplay} 元\n总利息 ${formatInterestMoney(value.totalInterest)} 元\n还款总额 ${formatInterestMoney(value.totalPayment)} 元`,
        rows: value.schedule.map(row => [row.month, row.principal, row.interest, row.remaining])
      };
    }
  });
}

function renderBmi(page) {
  const labels = { age: '年龄（岁）', height: '身高（cm）', weight: '体重（kg）', waist: '腰围（cm）', neck: '颈围（cm）', hip: '臀围（cm）' };
  page.innerHTML = `<form class="section">${select('gender', '性别', [['male', '男'], ['female', '女']])}
    ${select('mode', '体脂估算方法', [['simple', 'BMI 估算'], ['advanced', '身体围度估算']])}
    ${Object.entries(BMI_INPUT_LIMITS).map(([name, limits]) => number(name, labels[name], limits.default, limits.min, limits.max)).join('')}
    <button class="primary">计算</button><output aria-live="polite"></output></form>`;
  const form = page.querySelector('form');
  const output = form.querySelector('output');
  function update() {
    const advanced = form.elements.mode.value === 'advanced';
    for (const name of ['waist', 'neck', 'hip']) {
      const show = advanced && (name !== 'hip' || form.elements.gender.value === 'female');
      form.elements[name].closest('label').hidden = !show;
      form.elements[name].disabled = !show;
    }
    output.textContent = '';
  }
  form.oninput = update;
  update();
  form.onsubmit = event => {
    event.preventDefault();
    const value = calculateBmi(Object.fromEntries(new FormData(form)));
    const fat = value.bodyFat === null ? '请检查身体围度' : `${value.bodyFat.toFixed(1)}%`;
    output.textContent = `BMI ${value.bmi.toFixed(1)} kg/m²\n体脂率估算 ${fat}\n基础代谢估算 ${Math.round(value.bmr)} kcal/天`;
  };
}

export const calculatorTools = { 'interest-calc': renderInterest, 'mortgage-calc': renderMortgage, 'bmi-calc': renderBmi };
