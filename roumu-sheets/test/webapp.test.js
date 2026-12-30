// Webアプリ（従業員マイページ・管理画面）の api() をモック上で検証
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const path = require('path');
const { load } = require('./gas-mock');

execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'build.js')]);
const NOW = '2026-11-14T06:00:00Z';

// 月給の社員3名（固定残業代・インセンティブ・社会保険あり）を投入する（月給の機能の検証用）
function seedMonthly(ctx) {
  const emps = [
    { code: '1001', name: '山田 太郎（デモ）', worker_type: '社員（月給）', birth_date: '1986-11-02', hire_date: '2024-09-01', pin: '1111', location: '五反田', base_salary: 300000, position_allowance: 30000, commute_allowance: 15000, fixed_ot_pay: 50000, fixed_ot_hours: 25, social_insurance: true, employment_insurance: true, health_std: 410000, pension_std: 410000, tax_column: '甲', dependents: 2, resident_tax_june: 21300, resident_tax_monthly: 20900 },
    { code: '1002', name: '佐藤 花子（デモ）', worker_type: '社員（月給）', birth_date: '1994-04-10', hire_date: '2025-04-01', pin: '2222', location: '赤坂', base_salary: 250000, commute_allowance: 12000, fixed_ot_pay: 40000, fixed_ot_hours: 20, social_insurance: true, employment_insurance: true, health_std: 300000, pension_std: 300000, tax_column: '甲', dependents: 0, resident_tax_june: 13600, resident_tax_monthly: 13000 },
    { code: '1003', name: '鈴木 一郎（デモ）', worker_type: '社員（月給）', birth_date: '1999-08-20', hire_date: '2026-11-16', pin: '3333', location: '五反田', base_salary: 230000, commute_allowance: 10000, fixed_ot_pay: 35000, fixed_ot_hours: 20, social_insurance: true, employment_insurance: true, health_std: 280000, pension_std: 280000, tax_column: '甲', dependents: 0, resident_tax_monthly: 9800 },
  ];
  emps.forEach((e) => ctx.append_('employees', e));
  for (const ym of ['2026-10', '2026-11']) {
    for (let d = 1; d <= 31; d++) {
      const date = `${ym}-${String(d).padStart(2, '0')}`;
      const wd = new Date(date + 'T00:00:00Z').getUTCDay();
      if (date >= '2026-11-14' || Number.isNaN(wd) || wd === 0 || wd === 6 || (ym === '2026-11' && d > 30)) continue;
      ctx.append_('attendance', { code: '1001', name: emps[0].name, work_date: date, clock_in: '09:00', clock_out: d % 3 === 0 ? '21:30' : '20:00', break_minutes: 60, work_place: '五反田' });
      ctx.append_('attendance', { code: '1002', name: emps[1].name, work_date: date, clock_in: '09:30', clock_out: d % 4 === 0 ? '22:45' : '19:30', break_minutes: 60, work_place: d % 2 ? '赤坂' : 'リモート' });
    }
  }
  ctx.append_('leaves', { code: '1002', name: emps[1].name, leave_date: '2026-10-15', days: 1, note: '私用' });
  ctx.refreshAll_();
}

function env(email) {
  const e = load({ now: NOW, email });
  e.ctx.menuSetup();
  seedMonthly(e.ctx);
  const api = (token, action, data) => e.ctx.api({ token, action, data });
  const ok = (r) => { assert.ok(r.ok, r.error); return r.result; };
  return { ...e, api, ok };
}

function adminToken(x) {
  x.ctx.__email = 'owner@example.com';
  const r = x.ok(x.api(null, 'auth.init', {}));
  assert.ok(r.me.isAdmin);
  return r.token;
}

test('ログイン：オーナーは管理者、未登録はログイン画面、PIN・管理者パスワード', () => {
  const x = env('');
  assert.strictEqual(x.ok(x.api(null, 'auth.init', {})).needLogin, true);
  assert.strictEqual(x.api(null, 'auth.pin', { code: '1001', pin: '9999' }).ok, false);
  const emp = x.ok(x.api(null, 'auth.pin', { code: '1001', pin: '1111' }));
  assert.strictEqual(emp.me.isAdmin, false);
  assert.strictEqual(x.api(emp.token, 'adm.dashboard', {}).ok, false); // 従業員は管理画面不可
  assert.strictEqual(x.api(null, 'auth.admin', { password: 'x' }).ok, false); // 未設定
  x.ctx.PropertiesService.getScriptProperties().setProperty('adminPwHash', x.ctx.sha256_('roumu:Secret-Pass-1'));
  assert.strictEqual(x.api(null, 'auth.admin', { password: 'wrong' }).ok, false);
  const adm = x.ok(x.api(null, 'auth.admin', { password: 'Secret-Pass-1' }));
  assert.ok(x.api(adm.token, 'adm.dashboard', {}).ok);
  assert.strictEqual(x.api('bogus', 'me.home', {}).relogin, true);
  assert.ok(adminToken(x));
});

test('従業員マイページ：打刻・勤怠・明細（他人の明細は見られない）・有給', () => {
  const x = env('');
  const t = adminToken(x);
  x.ok(x.api(t, 'adm.savePayInputs', { ym: '2026-10', rows: [{ code: '1002', incentive: 120000 }] }));
  x.ok(x.api(t, 'adm.confirmPayroll', { ym: '2026-10' }));
  const me = x.ok(x.api(null, 'auth.pin', { code: '1002', pin: '2222' })).token;
  const home = x.ok(x.api(me, 'me.home', {}));
  assert.strictEqual(home.latestSlip.net, 389883); // デモデータ（土曜出勤なし）での値。Node版の計算と一致
  assert.ok(x.ok(x.api(me, 'me.punch', { action: 'in', place: '赤坂' })).ok);
  const att = x.ok(x.api(me, 'me.attendance', { ym: '2026-10' }));
  assert.strictEqual(att.days.length, 31);
  assert.strictEqual(att.summary.overtime, '38:15');
  const slips = x.ok(x.api(me, 'me.slips', {}));
  assert.strictEqual(slips.length, 1);
  assert.match(x.ok(x.api(me, 'me.slip', { id: slips[0].id })).html, /給与明細書/);
  const other = x.ok(x.api(t, 'adm.payroll', { ym: '2026-10' })).rows.find((r) => r.code === '1001').pay.id;
  assert.strictEqual(x.api(me, 'me.slip', { id: other }).ok, false);
  assert.ok(x.ok(x.api(me, 'me.leave', {})).balance >= 0);
});

test('管理画面：従業員登録・編集（入社タスク・賃金変更検知）・退職・有給', () => {
  const x = env('');
  const t = adminToken(x);
  assert.strictEqual(x.api(t, 'adm.saveEmployee', { fields: { code: '1001', name: '重複', hire_date: '2026-12-01', pin: '1234' } }).ok, false);
  const r = x.ok(x.api(t, 'adm.saveEmployee', { fields: { code: '1004', name: '高橋 新人', hire_date: '2026-12-01', pin: '4444', base_salary: 240000, social_insurance: true, employment_insurance: true, tax_column: '甲' } }));
  assert.ok(r.created >= 5);
  const d = x.ok(x.api(t, 'adm.employee', { code: '1004' }));
  assert.strictEqual(d.emp.health_std, 240000);
  assert.ok(d.tasks.some((k) => k.title.includes('資格取得届')));
  d.emp.base_salary = 260000;
  const r2 = x.ok(x.api(t, 'adm.saveEmployee', { originalCode: '1004', fields: d.emp }));
  assert.strictEqual(r2.changes.length, 1);
  x.ok(x.api(t, 'adm.retire', { code: '1004', leave_date: '2027-03-31', leave_reason: '自己都合' }));
  assert.ok(x.ok(x.api(t, 'adm.employee', { code: '1004' })).tasks.some((k) => k.title.includes('資格喪失届')));
  x.ok(x.api(t, 'adm.addLeave', { code: '1001', date: '2026-11-20', days: 1 }));
  const lv = x.ok(x.api(t, 'adm.employee', { code: '1001' })).leave.usages;
  x.ok(x.api(t, 'adm.deleteLeave', { row: lv[0].row }));
  assert.strictEqual(x.ok(x.api(t, 'adm.employee', { code: '1001' })).leave.usages.length, 0);
});

test('管理画面：勤怠の修正・削除と操作ログ', () => {
  const x = env('');
  const t = adminToken(x);
  x.ok(x.api(t, 'adm.saveAttendance', { code: '1001', date: '2026-11-02', clock_in: '9:00', clock_out: '18:00', break_minutes: 60, note: '打刻修正' }));
  let d = x.ok(x.api(t, 'adm.attendanceEmp', { code: '1001', ym: '2026-11' })).days.find((k) => k.date === '2026-11-02');
  assert.strictEqual(d.worked, '8:00');
  assert.ok(d.edited);
  x.ok(x.api(t, 'adm.saveAttendance', { code: '1001', date: '2026-11-02', clock_in: '', clock_out: '' }));
  d = x.ok(x.api(t, 'adm.attendanceEmp', { code: '1001', ym: '2026-11' })).days.find((k) => k.date === '2026-11-02');
  assert.strictEqual(d.clock_in, '');
  assert.ok(x.ok(x.api(t, 'adm.logs', {})).some((l) => l.action === '勤怠修正'));
  assert.ok(x.ok(x.api(t, 'adm.attendance', { ym: '2026-10' })).rows.length >= 2);
});

test('給与：計算・確定・取消・振込データ・仕訳CSV', () => {
  const x = env('');
  const t = adminToken(x);
  x.ok(x.api(t, 'adm.savePayInputs', { ym: '2026-10', rows: [{ code: '1002', incentive: 120000 }] }));
  let p = x.ok(x.api(t, 'adm.payroll', { ym: '2026-10' }));
  assert.strictEqual(p.payYm, '2026-11');
  assert.strictEqual(p.rows.find((r) => r.code === '1002').pay.net, 389883);
  assert.strictEqual(x.api(t, 'adm.transfer', { kind: 'payroll', key: '2026-10' }).ok, false); // 未確定
  x.ok(x.api(t, 'adm.confirmPayroll', { ym: '2026-10' }));
  const tr1 = x.ok(x.api(t, 'adm.transfer', { kind: 'payroll', key: '2026-10' }));
  assert.strictEqual(tr1.ok, false); // 口座未登録
  assert.ok(tr1.errors.some((e) => e.includes('委託者コード')));
  x.ok(x.api(t, 'adm.saveSettings', { values: { zengin_client_code: '1234567890', zengin_client_name: 'ｶ)ﾆｼﾞｶﾝｺﾞ', company_bank_code: '0005', company_bank_name: 'ﾐﾂﾋﾞｼ', company_branch_code: '001', company_branch_name: 'ﾎﾝﾃﾝ', company_account_number: '1234567' } }));
  for (const [code, kana] of [['1001', 'ヤマダ タロウ'], ['1002', 'サトウ ハナコ']]) {
    const e = x.ok(x.api(t, 'adm.employee', { code })).emp;
    Object.assign(e, { bank_code: '0001', bank_name: 'ミズホ', branch_code: '100', branch_name: 'トウキヨウ', account_type: '普通', account_number: '7654321', account_holder: kana });
    x.ok(x.api(t, 'adm.saveEmployee', { originalCode: code, fields: e }));
  }
  const tr = x.ok(x.api(t, 'adm.transfer', { kind: 'payroll', key: '2026-10' }));
  assert.ok(tr.ok, JSON.stringify(tr));
  assert.strictEqual(tr.count, 2);
  const file = x.rec.files.find((f) => f.name.startsWith('総合振込'));
  assert.strictEqual(file.blob.charset, 'Shift_JIS');
  file.blob.content.split('\r\n').filter(Boolean).forEach((l) => assert.strictEqual(l.length, 120));
  assert.match(file.blob.content, /2026-11-25|1125/);
  const j = x.ok(x.api(t, 'adm.journal', { kind: 'payroll', key: '2026-10' }));
  assert.ok(j.lines >= 4);
  const id = p.rows.find((r) => r.code === '1001').pay.id;
  assert.strictEqual(x.api(t, 'adm.unconfirmPayroll', { id }).ok, false); // 理由必須
  x.ok(x.api(t, 'adm.unconfirmPayroll', { id, reason: '入力ミス' }));
  p = x.ok(x.api(t, 'adm.payroll', { ym: '2026-10' }));
  assert.strictEqual(p.rows.find((r) => r.code === '1001').pay.status, '下書き');
});

test('賞与：計算・確定（賞与支払届タスク）・明細・マイページに表示', () => {
  const x = env('');
  const t = adminToken(x);
  x.ok(x.api(t, 'adm.savePayInputs', { ym: '2026-10', rows: [] }));
  x.ok(x.api(t, 'adm.confirmPayroll', { ym: '2026-10' }));
  const b0 = x.ok(x.api(t, 'adm.bonus', { payDate: '2026-12-10' }));
  assert.ok(b0.rows.find((r) => r.code === '1002').prevSalary > 0);
  const msg = x.ok(x.api(t, 'adm.saveBonus', { payDate: '2026-12-10', rows: [{ code: '1001', amount: 600000, rate: '4.084' }, { code: '1002', amount: 500999, rate: '' }] }));
  assert.match(msg, /算出率/);
  const b = x.ok(x.api(t, 'adm.bonus', { payDate: '2026-12-10' })).rows.find((r) => r.code === '1002').bonus;
  assert.strictEqual(b.health, 24625);
  assert.strictEqual(b.withholding, 0);
  x.ok(x.api(t, 'adm.confirmBonus', { payDate: '2026-12-10' }));
  assert.ok(x.ok(x.api(t, 'adm.tasks', {})).some((k) => k.title.includes('賞与支払届') && k.due === '2026-12-15'));
  assert.match(x.ok(x.api(t, 'adm.bonusSlips', { payDate: '2026-12-10' })), /2名分/);
  assert.strictEqual(x.ok(x.api(t, 'adm.bonusList', {}))[0].count, 2);
  const me = x.ok(x.api(null, 'auth.pin', { code: '1001', pin: '1111' })).token;
  const slips = x.ok(x.api(me, 'me.slips', {}));
  assert.strictEqual(slips[0].kind, '賞与');
  assert.match(x.ok(x.api(me, 'me.slip', { id: slips[0].id })).html, /賞与明細書/);
});

test('年末調整：自動集計・計算・12月給与への反映', () => {
  const x = env('');
  const t = adminToken(x);
  x.ok(x.api(t, 'adm.savePayInputs', { ym: '2026-10', rows: [] }));
  x.ok(x.api(t, 'adm.confirmPayroll', { ym: '2026-10' }));
  const y = x.ok(x.api(t, 'adm.yearEnd', { year: '2026' }));
  const row = y.rows.find((r) => r.code === '1002');
  assert.ok(row.auto.salaryIncome > 0);
  assert.ok(row.auto.withheld > 0);
  const saved = x.ok(x.api(t, 'adm.saveYearEnd', { year: '2026', rows: [{ code: '1002', lifeInsurance: 40000, spouseType: 'なし' }] })).rows.find((r) => r.code === '1002').saved;
  assert.strictEqual(saved.status, '計算済み');
  assert.ok(saved.diff < 0); // 1ヶ月分しか支払がないので還付
  const msg = x.ok(x.api(t, 'adm.reflectYearEnd', { year: '2026' }));
  assert.match(msg, /1名分/);
  const p = x.ok(x.api(t, 'adm.payroll', { ym: '2026-11' })).rows.find((r) => r.code === '1002');
  assert.strictEqual(p.input.yearEndAdjustment, saved.diff);
  const slip = x.ok(x.api(t, 'adm.slip', { id: p.pay.id })).html;
  assert.match(slip, /年末調整過不足/);
});

test('タスク・設定・ダッシュボード', () => {
  const x = env('');
  const t = adminToken(x);
  const dash = x.ok(x.api(t, 'adm.dashboard', {}));
  assert.ok(dash.alerts.tasks.length > 0);
  const task = x.ok(x.api(t, 'adm.tasks', {}))[0];
  x.ok(x.api(t, 'adm.updateTask', { row: task.row, status: '完了', note: '11/14提出' }));
  assert.ok(x.ok(x.api(t, 'adm.tasks', { status: '完了' })).some((k) => k.note === '11/14提出' && k.completed_at));
  x.ok(x.api(t, 'adm.addTask', { title: '就業規則の見直し', due: '2026-12-01' }));
  assert.ok(x.ok(x.api(t, 'adm.tasks', {})).some((k) => k.title === '就業規則の見直し'));
  assert.strictEqual(x.ok(x.api(t, 'adm.saveSettings', { values: { pay_day: '20' } })), 1);
  assert.strictEqual(x.ok(x.api(t, 'adm.settings', {})).find((s) => s.key === 'pay_day').value, '20');
  assert.ok(x.ok(x.api(t, 'adm.refresh', {})));
});

test('届出書類：タスクから書類を判定・各書類の表示とPDF作成', () => {
  const x = env('');
  const t = adminToken(x);
  // 鈴木さん（入社予定）の入社手続きタスクに資格取得届が紐づく
  const tasks = x.ok(x.api(t, 'adm.tasks', {}));
  const tk = tasks.find((k) => k.title.includes('被保険者資格取得届') && k.title.includes('健康保険'));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(tk.filing)), { type: 'shakai_get', code: '1003' });
  const f = x.ok(x.api(t, 'adm.filing', tk.filing));
  assert.match(f.html, /記入内容シート/);
  assert.ok(f.missing.some((m) => m.includes('マイナンバー')));
  // 会社情報を設定すると要記入が減る
  x.ok(x.api(t, 'adm.saveSettings', { values: { company_address: '東京都品川区西五反田', company_rep: '代表 一郎', company_tel: '03-0000-0000', shakai_office_symbol: '01-ﾆｼﾞ', shakai_office_number: '12345' } }));
  const f2 = x.ok(x.api(t, 'adm.filing', tk.filing));
  assert.ok(f2.missing.length < f.missing.length);
  const pdf = x.ok(x.api(t, 'adm.filingPdf', tk.filing));
  assert.ok(pdf.url && pdf.name.includes('資格取得届'));
  // 退職者がいないと喪失届は作れない
  assert.strictEqual(x.api(t, 'adm.filing', { type: 'shakai_loss', code: '1001' }).ok, false);
  x.ok(x.api(t, 'adm.retire', { code: '1001', leave_date: '2026-12-31', leave_reason: '自己都合' }));
  for (const type of ['shakai_loss', 'koyou_loss', 'jumin_ido']) assert.ok(x.ok(x.api(t, 'adm.filing', { type, code: '1001' })).html);
  assert.ok(x.ok(x.api(t, 'adm.tasks', {})).some((k) => k.filing && k.filing.type === 'jumin_ido'));
  // 算定基礎・賞与支払届
  assert.match(x.ok(x.api(t, 'adm.filing', { type: 'santei', year: '2026' })).html, /算定基礎届/);
  x.ok(x.api(t, 'adm.saveBonus', { payDate: '2026-12-10', rows: [{ code: '1002', amount: 300000, rate: '4.084' }] }));
  x.ok(x.api(t, 'adm.confirmBonus', { payDate: '2026-12-10' }));
  const bt = x.ok(x.api(t, 'adm.tasks', {})).find((k) => k.filing && k.filing.type === 'bonus_pay');
  assert.match(x.ok(x.api(t, 'adm.filing', bt.filing)).html, /賞与支払届/);
  const tg = x.ok(x.api(t, 'adm.filingTargets', {}));
  assert.strictEqual(Object.keys(tg.types).length, 9);
});

test('打刻・勤怠修正・画面表示で給与が自動計算される（確定済みは変わらない）', () => {
  const x = env('');
  const t = adminToken(x);
  const pay = (ym, code) => x.ctx.read_('payroll').find((p) => p.ym === ym && p.code === code);
  // 退勤打刻だけで今月（2026-11）の給与（下書き）ができる
  assert.strictEqual(pay('2026-11', '1002'), undefined);
  const me = x.ok(x.api(null, 'auth.pin', { code: '1002', pin: '2222' })).token;
  x.ok(x.api(me, 'me.punch', { action: 'in' }));
  assert.strictEqual(pay('2026-11', '1002'), undefined); // 出勤だけではまだ計算しない
  assert.ok(x.ok(x.api(me, 'me.punch', { action: 'out' })).ok);
  const p1 = pay('2026-11', '1002');
  assert.strictEqual(p1.status, '下書き');
  assert.ok(p1.calculated_at);
  assert.ok(!pay('2026-11', '1001')); // 他の人は計算しない
  // 管理者が勤怠を修正すると、その人の給与がすぐ変わる
  const before = pay('2026-11', '1002').overtime;
  x.ok(x.api(t, 'adm.saveAttendance', { code: '1002', date: '2026-11-02', clock_in: '09:00', clock_out: '23:00', break_minutes: 60 }));
  assert.notStrictEqual(pay('2026-11', '1002').overtime, before);
  // 給与計算画面を開くだけで全員分が計算される
  const r = x.ok(x.api(t, 'adm.payroll', { ym: '2026-10' }));
  assert.ok(r.rows.filter((row) => row.pay).length >= 2);
  assert.ok(r.rows.every((row) => !row.pay || row.pay.calculated_at));
  // 確定後は、勤怠を修正しても給与は変わらない
  x.ok(x.api(t, 'adm.confirmPayroll', { ym: '2026-10' }));
  const net = pay('2026-10', '1002').net;
  x.ok(x.api(t, 'adm.saveAttendance', { code: '1002', date: '2026-10-05', clock_in: '09:00', clock_out: '23:30', break_minutes: 60 }));
  x.ok(x.api(t, 'adm.payroll', { ym: '2026-10' }));
  assert.strictEqual(pay('2026-10', '1002').net, net);
  assert.strictEqual(pay('2026-10', '1002').status, '確定');
});

test('時給のインターン・業務委託：自動計算・支払明細・勤務状況（リアルタイム）', () => {
  const x = load({ now: NOW, email: 'owner@example.com' });
  x.ctx.menuSetup();
  x.ctx.menuSeedDemo();
  const ok = (r) => { assert.ok(r.ok, r.error); return r.result; };
  const t = ok(x.ctx.api({ action: 'auth.init' })).token;
  const p = ok(x.ctx.api({ token: t, action: 'adm.payroll', data: { ym: '2026-10' } }));
  const pay = (code) => x.ctx.read_('payroll').find((r) => r.ym === '2026-10' && r.code === code);
  // インターン：時給×時間（社会保険なし）
  const intern = pay('1001');
  assert.strictEqual(intern.kind, '給与');
  assert.ok(intern['e:基本給（時給）'] > 0);
  assert.ok(intern['e:通勤手当（非課税）'] > 0);
  assert.strictEqual(intern['d:健康保険料'], 0);
  // 業務委託：報酬＋消費税、給与の控除なし
  const fee = pay('1002');
  assert.strictEqual(fee.kind, '業務委託報酬');
  assert.strictEqual(fee['e:消費税'], Math.floor(fee['e:業務委託報酬'] * 0.1));
  assert.strictEqual(fee.net, fee['e:業務委託報酬'] + fee['e:消費税']);
  assert.ok(p.rows.length === 2);
  const slip = ok(x.ctx.api({ token: t, action: 'adm.slip', data: { id: p.rows.find((r) => r.code === '1002').pay.id } })).html;
  assert.match(slip, /支払明細書（業務委託報酬）/);
  // 業務委託は有給・36協定の対象外
  const me = ok(x.ctx.api({ action: 'auth.pin', data: { code: '1002', pin: '2222' } })).token;
  assert.strictEqual(ok(x.ctx.api({ token: me, action: 'me.leave' })).notApplicable, true);
  const home = ok(x.ctx.api({ token: me, action: 'me.home' }));
  assert.strictEqual(home.status.contractor, true);
  // 打刻するとダッシュボードに「勤務中」と表示される
  ok(x.ctx.api({ token: me, action: 'me.punch', data: { action: 'in', place: 'リモート' } }));
  const dash = ok(x.ctx.api({ token: t, action: 'adm.dashboard' }));
  const live = dash.live.find((l) => l.code === '1002');
  assert.strictEqual(live.state, '勤務中');
  assert.strictEqual(live.type, '業務委託（時給）');
  assert.ok(dash.live.find((l) => l.code === '1001').month !== '0:00');
  ok(x.ctx.api({ token: me, action: 'me.punch', data: { action: 'out' } }));
  assert.strictEqual(ok(x.ctx.api({ token: t, action: 'adm.dashboard' })).live.find((l) => l.code === '1002').state, '退勤済み');
  // インターン（週3日）は比例付与
  const lv = ok(x.ctx.api({ token: t, action: 'adm.employee', data: { code: '1001' } })).leave;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(lv.grants.map((g) => g.days))), [5, 6]);
});

test('招待メール：本人がメールアドレスとパスワードを登録し、以後はパスワードでログイン', () => {
  const x = env('');
  const adm = adminToken(x);
  x.ctx.__email = '';
  // メール未登録の人には送れない
  const bad = x.api(adm, 'adm.sendInvite', { code: '1003' });
  assert.ok(!bad.ok);
  // メール登録して招待
  const e = x.ok(x.api(adm, 'adm.employee', { code: '1001' })).emp;
  assert.equal(e.account, '未招待');
  const emps = x.ctx.read_('employees');
  x.ctx.update_('employees', emps.find((r) => r.code === '1001')._row, { email: 'yamada@example.com' });
  x.ok(x.api(adm, 'adm.sendInvite', { code: '1001' }));
  const mail = x.rec.mails[x.rec.mails.length - 1][0];
  assert.equal(mail.to, 'yamada@example.com');
  const token = /invite=([0-9a-f-]{36})/.exec(mail.body)[1];
  assert.equal(x.ok(x.api(adm, 'adm.employee', { code: '1001' })).emp.account, '招待中');
  // 招待画面
  const info = x.ok(x.api(null, 'auth.inviteInfo', { token }));
  assert.equal(info.email, 'yamada@example.com');
  // 弱いパスワード・不一致は拒否
  assert.ok(!x.api(null, 'auth.register', { token, email: 'yamada2@example.com', password: 'short1', password2: 'short1' }).ok);
  assert.ok(!x.api(null, 'auth.register', { token, email: 'yamada2@example.com', password: 'abcdefg123', password2: 'abcdefg124' }).ok);
  const r = x.ok(x.api(null, 'auth.register', { token, email: 'Yamada2@example.com', password: 'abcdefg123', password2: 'abcdefg123' }));
  assert.ok(r.token);
  // リンクは1回のみ
  assert.ok(!x.api(null, 'auth.inviteInfo', { token }).ok);
  // メールアドレスが更新され、パスワードはシートに残らない
  const row = x.ctx.read_('employees').find((r) => r.code === '1001');
  assert.equal(row.email, 'yamada2@example.com');
  assert.ok(!JSON.stringify(x.ctx.read_('employees')).includes('abcdefg123'));
  // メール＋パスワードでログイン、PINは使えない、間違いは拒否
  assert.ok(x.ok(x.api(null, 'auth.pin', { code: 'yamada2@example.com', pin: 'abcdefg123' })).token);
  assert.ok(!x.api(null, 'auth.pin', { code: '1001', pin: String(row.pin) }).ok);
  assert.ok(!x.api(null, 'auth.pin', { code: 'yamada2@example.com', pin: 'wrong12345' }).ok);
  assert.equal(x.ok(x.api(adm, 'adm.employee', { code: '1001' })).emp.account, '登録済み');
  // 再設定メール：古いパスワードは新しい登録まで有効、再登録後は新しいパスワード
  x.ok(x.api(adm, 'adm.sendInvite', { code: '1001' }));
  const t2 = /invite=([0-9a-f-]{36})/.exec(x.rec.mails[x.rec.mails.length - 1][0].body)[1];
  x.ok(x.api(null, 'auth.register', { token: t2, email: 'yamada2@example.com', password: 'newpass9999', password2: 'newpass9999' }));
  assert.ok(x.ok(x.api(null, 'auth.pin', { code: '1001', pin: 'newpass9999' })).token);
  // 一括招待：メール未登録の人は送れなかった人として返す
  const msg = x.ok(x.api(adm, 'adm.sendInvites', {}));
  assert.match(msg, /送れなかった人/);
  // doGet は招待トークンを画面に渡す
  const html = x.ctx.doGet({ parameter: { invite: t2 } }).html;
  assert.ok(html.includes("var INVITE_TOKEN = '" + t2 + "';"));
  assert.ok(x.ctx.doGet({ parameter: { invite: '<script>' } }).html.includes("var INVITE_TOKEN = '';"));
});

test('社員名簿から取り込み：インターン・業務委託だけを反映（追加・退職・休職・メール変更）', () => {
  const { Spreadsheet } = require('./gas-mock.js');
  const x = env('');
  const adm = adminToken(x);
  const book = new Spreadsheet();
  const sh = book.insertSheet('社員名簿');
  const head = ['呼び名', '氏名', '役割', '状態', 'メール', '入社日', '退職日'];
  const rows = [
    ['A', '正社員 一郎', 'CA', '勤務中', 'ca@example.com', new Date('2026-10-01T00:00:00+09:00'), ''],
    ['B', '学生 花子', 'インターン', '勤務中', 'intern@example.com', new Date('2026-05-20T00:00:00+09:00'), ''],
    ['C', '学生 休子', 'インターン', '休職中', 'kyu@example.com', new Date('2026-05-18T00:00:00+09:00'), ''],
    ['D', '委託 太郎', '業務委託', '勤務中', 'itaku@example.com', '', ''],
    ['E', '委託 退子', '業務委託', '退職', 'taishoku@example.com', new Date('2026-06-12T00:00:00+09:00'), ''],
    ['F', '委託 新子', '業務委託', '入社前', 'shin@example.com', new Date('2026-11-20T00:00:00+09:00'), ''],
  ];
  sh.getRange(1, 1, rows.length + 1, head.length).setValues([head, ...rows]);
  x.rec.books['https://docs.google.com/spreadsheets/d/ROSTER/edit'] = book;
  // URL未設定はエラー
  assert.ok(!x.api(adm, 'adm.syncRoster', {}).ok);
  const set = x.ss.getSheetByName('設定');
  const vals = set.getDataRange().getValues();
  const i = vals.findIndex((r) => r[0] === 'roster_url');
  assert.ok(i > 0, '設定に roster_url がある');
  set.getRange(i + 1, 3).setValue('https://docs.google.com/spreadsheets/d/ROSTER/edit');
  const msg = x.ok(x.api(adm, 'adm.syncRoster', {}));
  assert.match(msg, /追加：学生 花子/);
  assert.ok(!msg.includes('正社員'));
  assert.ok(!msg.includes('委託 退子')); // 未登録の退職者は取り込まない
  let emps = x.ctx.read_('employees');
  const hana = emps.find((e) => e.name === '学生 花子');
  assert.equal(hana.worker_type, 'インターン（時給）');
  assert.equal(hana.hire_date, '2026-05-20');
  assert.match(String(hana.pin), /^\d{6}$/);
  assert.equal(emps.find((e) => e.name === '委託 太郎').worker_type, '業務委託（時給）');
  assert.equal(emps.find((e) => e.name === '学生 休子').on_leave, true);
  assert.match(msg, /委託 太郎さん：名簿の入社日が空/);
  // 業務委託の開始タスクが作られる
  assert.ok(x.ctx.read_('tasks').some((t) => t.name === '委託 新子' && /業務委託契約書/.test(t.title)));
  // 2回目は変更なし
  assert.match(x.ok(x.api(adm, 'adm.syncRoster', {})), /変更はありません/);
  // 名簿で退職（退職日なし）・メール変更・復帰
  sh.getRange(3, 4).setValue('退職');
  sh.getRange(5, 5).setValue('new-itaku@example.com');
  sh.getRange(4, 4).setValue('勤務中');
  const msg2 = x.ok(x.api(adm, 'adm.syncRoster', {}));
  assert.match(msg2, /学生 花子（退職日/);
  assert.match(msg2, /退職日が空のため/);
  emps = x.ctx.read_('employees');
  assert.ok(emps.find((e) => e.name === '学生 花子').leave_date);
  assert.equal(emps.find((e) => e.name === '学生 休子').on_leave, false);
  // 名前一致でメール更新（同じ人として扱う）
  assert.equal(emps.filter((e) => e.name === '委託 太郎').length, 1);
  assert.equal(emps.find((e) => e.name === '委託 太郎').email, 'new-itaku@example.com');
  // 勤務状況：休職中の表示
  sh.getRange(4, 4).setValue('休職中');
  x.ok(x.api(adm, 'adm.syncRoster', {}));
  const live = x.ok(x.api(adm, 'adm.dashboard', {})).live;
  assert.equal(live.find((p) => p.name === '学生 休子').state, '休職中');
  // 入社日が空の人も在籍として扱う（勤務状況・詳細画面・給与計算）
  assert.ok(live.some((p) => p.name === '委託 太郎'));
  const taro = x.ctx.read_('employees').find((e) => e.name === '委託 太郎');
  x.ok(x.api(adm, 'adm.employee', { code: taro.code }));
  assert.ok(x.ok(x.api(adm, 'adm.payroll', { ym: '2026-11' })).rows.some((r) => r.name === '委託 太郎'));
});
