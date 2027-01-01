// Monthly contributions at the end of each month, compounded monthly.
export function savingsGrowth({ start, monthly, annualRate, years }) {
  const r = annualRate / 100 / 12;
  let balance = start;
  let paidIn = start;
  for (let m = 1; m <= Math.round(years * 12); m++) {
    balance = balance * (1 + r) + monthly;
    paidIn += monthly;
  }
  return { balance, paidIn, interest: balance - paidIn };
}

// A fixed-payment loan. extra is paid on top each month and shortens it.
export function loanPayment({ principal, annualRate, years, extra = 0 }) {
  const n = Math.round(years * 12);
  const r = annualRate / 100 / 12;
  const payment = r ? (principal * r) / (1 - (1 + r) ** -n) : principal / n;
  let balance = principal;
  let months = 0;
  let interest = 0;
  while (balance > 0.5 && months < 1200) {
    const due = balance * r;
    interest += due;
    balance = Math.max(0, balance + due - payment - extra);
    months++;
  }
  return { payment, months, interest, total: principal + interest };
}
