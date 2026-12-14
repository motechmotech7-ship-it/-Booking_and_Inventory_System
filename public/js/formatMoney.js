const currencyFormatter = new Intl.NumberFormat('en-NG', {
  style: 'currency',
  currency: 'NGN',
});

export function formatMoney(cents) {
  if (!Number.isSafeInteger(cents)) {
    throw new TypeError('Money must be an integer number of cents.');
  }
  return currencyFormatter.format(cents / 100);
}
