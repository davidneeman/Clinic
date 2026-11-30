// The site without a first-treatment deposit (prices.deposit 0, as David can set it in the panel):
// paying by Bit or PayBox, any number books any way. The tests of other things (cards, reminders,
// dates, links…) use it; the deposit's own rules, new numbers paying it and known numbers not, are
// in deposit.test.js and client-import.test.js.
export const withoutDeposit = (config) => ({ ...config, prices: { ...config.prices, deposit: { price: 0 } } });
