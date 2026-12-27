const test = require('node:test');
const assert = require('node:assert');
const { calculate } = require('../src/lib/payroll');
const { calculateFee } = require('../src/lib/contractor');
const { leaveStatus } = require('../src/lib/leave');
const { hireTasks, leaveTasks } = require('../src/lib/procedures');

const S = { health_rate: 9.85, care_rate: 1.62, child_support_rate: 0.23, pension_rate: 18.3, employment_rate_employee: 0.5, child_support_start_ym: '2026-05', min_wage: 1226 };
const intern = { worker_type: 'インターン（時給）', hourly_rate: 1300, commute_per_day: 500, social_insurance: 0, employment_insurance: 0, tax_column: '甲', dependents: 0, birth_date: '2004-05-01' };

test('インターン（時給）：時給×時間＋割増・通勤手当（日額）・源泉', () => {
  const att = { worked: 6000, overtimeUpTo60: 300, overtimeOver60: 0, holiday: 0, night: 120, workDays: 12 };
  const r = calculate({ emp: intern, s: S, att, input: {}, ym: '2026-11', payYm: '2026-12' });
  const get = (l) => (r.lines.earnings.find((x) => x.label === l) || {}).amount;
  assert.strictEqual(get('基本給（時給）'), 130000);
  assert.strictEqual(get('時間外割増'), 1625);
  assert.strictEqual(get('深夜労働手当'), 650);
  assert.strictEqual(get('通勤手当（非課税）'), 6000);
  assert.strictEqual(r.gross, 138275);
  assert.strictEqual(r.withholding, 1520);
  assert.strictEqual(r.health + r.pension + r.employment, 0);
  assert.strictEqual(r.baseDays, 12);
  assert.ok(!r.lines.notes.some((x) => x.includes('最低賃金')));
  const low = calculate({ emp: { ...intern, hourly_rate: 1100 }, s: S, att, input: {}, ym: '2026-11', payYm: '2026-12' });
  assert.ok(low.lines.notes.some((x) => x.includes('最低賃金')));
});

test('業務委託（時給）：報酬・消費税（外税）・源泉・立替経費', () => {
  const emp = { worker_type: '業務委託（時給）', hourly_rate: 2500, tax_mode: '外税', invoice_number: 'T1234567890123' };
  const att = { worked: 4800, workDays: 10 };
  const r = calculateFee({ emp, att, input: { otherAllowance: 3000 }, ym: '2026-11', payYm: '2026-12' });
  assert.strictEqual(r.gross, 200000 + 20000 + 3000);
  assert.strictEqual(r.net, 223000);
  assert.ok(r.contractor);
  const w = calculateFee({ emp: { ...emp, contractor_withholding: true }, att, input: {}, ym: '2026-11', payYm: '2026-12' });
  assert.strictEqual(w.withholding, 20420);
  assert.strictEqual(w.net, 220000 - 20420);
  const inner = calculateFee({ emp: { ...emp, tax_mode: '内税' }, att, input: {}, ym: '2026-11', payYm: '2026-12' });
  assert.strictEqual(inner.gross, 200000);
  const big = calculateFee({ emp: { ...emp, hourly_rate: 10000, contractor_withholding: true }, att: { worked: 9000, workDays: 20 }, input: {}, ym: '2026-11', payYm: '2026-12' });
  assert.strictEqual(big.withholding, Math.floor((1500000 - 1000000) * 0.2042 + 102100));
});

test('有給の比例付与（週3日）と通常付与', () => {
  const st = leaveStatus('2025-04-01', [], '2026-11-14', { weeklyDays: 3 });
  assert.deepStrictEqual(st.grants.map((g) => g.days), [5, 6]);
  assert.strictEqual(st.obligation, null); // 10日未満は年5日義務の対象外
  const full = leaveStatus('2025-04-01', [], '2026-11-14', { weeklyDays: 3, weeklyHours: 32 });
  assert.deepStrictEqual(full.grants.map((g) => g.days), [10, 11]);
});

test('業務委託とインターンの手続きタスク', () => {
  const c = hireTasks({ id: 'c1', hire_date: '2026-12-01', worker_type: '業務委託（時給）', social_insurance: 1, employment_insurance: 1 });
  assert.ok(c.some((t) => t.title.includes('業務委託契約書')));
  assert.ok(!c.some((t) => t.title.includes('資格取得届')));
  const ce = leaveTasks({ id: 'c1', leave_date: '2027-03-31', worker_type: '業務委託（時給）' });
  assert.strictEqual(ce.find((t) => t.source_key.endsWith(':shiharai')).due, '2028-01-31');
  const i = hireTasks({ id: 'i1', hire_date: '2026-12-01', worker_type: 'インターン（時給）', social_insurance: 0, employment_insurance: 0 });
  assert.ok(i.some((t) => t.title.includes('学生かどうか')));
  assert.ok(!i.some((t) => t.title.includes('資格取得届')));
});

test('社会保険に加入していない人には標準報酬月額の警告を出さない', () => {
  const att = { worked: 3000, overtimeUpTo60: 0, overtimeOver60: 0, holiday: 0, night: 0, workDays: 8 };
  const r = calculate({ emp: intern, s: S, att, input: {}, ym: '2026-11', payYm: '2026-12' });
  assert.ok(!r.lines.notes.some((x) => x.includes('標準報酬月額')));
});
