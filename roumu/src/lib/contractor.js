// 業務委託（時給）の報酬計算
// 業務委託は労働者ではないため、割増賃金・有給・社会保険・雇用保険・住民税の特別徴収はない。
// ・報酬＝時給×稼働時間（円未満切捨て）。打刻は「報酬計算のための稼働時間の記録」として扱う
// ・消費税：外税なら報酬の10%を加算（インボイス登録の有無は請求書側で確認）、内税・免税なら加算しない
// ・源泉徴収：所得税法204条の報酬（原稿料・デザイン・講演・コンサルタント等）に当たる人だけ。
//   同一人への1回の支払が100万円以下は10.21%、超える部分は20.42%（請求書で消費税が区分されていれば税抜額が対象）
// ・立替経費（交通費の実費精算など）は報酬に含めず、消費税・源泉の対象外として加算
function calculateFee({ emp, att, input = {}, ym, payYm }) {
  const n = (v) => Number(v || 0);
  const notes = [];
  const rate = n(emp.hourly_rate);
  const hours = n(att.worked) / 60;
  const fee = Math.floor(rate * hours);
  const incentive = n(input.incentive); // 成果報酬など（任意）
  const feeTotal = fee + incentive;
  const taxMode = emp.tax_mode || '外税';
  const tax = /外税/.test(taxMode) ? Math.floor(feeTotal * 0.1) : 0;
  let withholding = 0;
  if (emp.contractor_withholding) {
    withholding = feeTotal <= 1000000 ? Math.floor(feeTotal * 0.1021) : Math.floor((feeTotal - 1000000) * 0.2042 + 102100);
  }
  if (input.withholdingOverride !== undefined && input.withholdingOverride !== '' && input.withholdingOverride !== null) withholding = n(input.withholdingOverride);
  const expenses = n(input.otherAllowance);
  const otherDeduction = n(input.otherDeduction);

  const earnings = [];
  const E = (label, amount, hint = '') => amount && earnings.push({ label, amount, hint });
  E('業務委託報酬', fee, `${rate.toLocaleString()}円 × ${hours.toFixed(2)}h（稼働 ${n(att.workDays)}日）`);
  E('成果報酬', incentive);
  E('消費税', tax, '報酬×10%（外税）');
  E('立替経費', expenses, input.otherAllowanceLabel || '交通費などの実費精算（消費税・源泉の対象外）');
  const deductions = [];
  if (withholding) deductions.push({ label: '源泉所得税', amount: withholding, hint: '報酬に対する源泉徴収（10.21%）' });
  if (otherDeduction) deductions.push({ label: 'その他控除', amount: otherDeduction, hint: input.otherDeductionLabel || '' });

  if (!rate) notes.push('時給（報酬単価）が未登録です');
  if (/外税/.test(taxMode) && !emp.invoice_number) notes.push('インボイス登録番号が未登録です（未登録の事業者の場合、消費税の仕入税額控除に制限があります）');
  notes.push('業務委託報酬は給与ではありません。請求書（インボイス）と照合してから支払ってください');

  const gross = earnings.reduce((t, l) => t + l.amount, 0);
  const deductionTotal = deductions.reduce((t, l) => t + l.amount, 0);
  return {
    ym, payYm, contractor: true, gross, deductionTotal, net: gross - deductionTotal, taxable: feeTotal,
    health: 0, child: 0, pension: 0, employment: 0, withholding, residentTax: 0, care: false,
    healthStd: 0, pensionStd: 0, baseDays: n(att.workDays), remuneration: 0, hourly: rate,
    lines: { earnings, deductions, notes },
  };
}

module.exports = { calculateFee };
