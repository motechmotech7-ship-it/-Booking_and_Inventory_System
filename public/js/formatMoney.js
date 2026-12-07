const currencyFormatter = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'GBP',
});

export function formatMoney(cents) {
  if (!Number.isSafeInteger(cents)) {
    throw new TypeError('Money must be an integer number of cents.');
  }
  return currencyFormatter.format(cents / 100);
}
