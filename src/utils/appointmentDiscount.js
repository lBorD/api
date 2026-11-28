// Desconto do atendimento, sem mexer no snapshot de preco dos servicos. O
// agendamento guarda so o tipo e o valor informados; o abatimento em R$ sai
// daqui, sempre pela mesma regra, sobre a soma dos servicos (o `price`).
export const DISCOUNT_TYPES = ['amount', 'percent'];
export const MAX_DISCOUNT_PERCENT = 100;

const DECIMAL_TEXT = /^\d+(?:[.,]\d+)?$/;

export const toCents = (value) => Math.round(Number(value || 0) * 100);

const fromCents = (cents) => cents / 100;

const readValue = (item, key) => (
  typeof item?.get === 'function' ? item.get(key) : item?.[key]
);

// `undefined` = nao enviado (no PATCH, preserva o atual); `null` = sem desconto.
// Devolve `{ discount }` ou `{ error }`.
export const parseDiscountInput = (input) => {
  if (input === undefined) {
    return { discount: undefined };
  }

  if (input === null) {
    return { discount: null };
  }

  if (typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'discount invalido. Use { type, value } ou null.' };
  }

  if (!DISCOUNT_TYPES.includes(input.type)) {
    return { error: 'Tipo de desconto invalido. Use amount ou percent.' };
  }

  // Texto so como numero decimal simples ("12", "12,5"): Number() sozinho
  // aceitaria "0x10" como 16 e "1e2" como 100.
  const textValue = typeof input.value === 'string' ? input.value.trim() : null;
  let value = NaN;
  if (typeof input.value === 'number') {
    value = input.value;
  } else if (textValue !== null && DECIMAL_TEXT.test(textValue)) {
    value = Number(textValue.replace(',', '.'));
  }

  if (!Number.isFinite(value) || toCents(value) <= 0) {
    return { error: 'O valor do desconto deve ser maior que zero.' };
  }

  const roundedValue = fromCents(toCents(value));

  if (input.type === 'percent' && roundedValue > MAX_DISCOUNT_PERCENT) {
    return { error: 'O desconto em % nao pode passar de 100.' };
  }

  return { discount: { type: input.type, value: roundedValue } };
};

// O que esta gravado no agendamento. O Postgres devolve DECIMAL como texto.
export const getStoredDiscount = (appointment) => {
  const type = readValue(appointment, 'discountType');
  const value = Number(readValue(appointment, 'discountValue'));

  return DISCOUNT_TYPES.includes(type) && Number.isFinite(value) && value > 0
    ? { type, value }
    : null;
};

// Uma unica regra de arredondamento: o percentual e aplicado em centavos e
// arredondado para o centavo mais proximo. O percentual entra em centesimos de
// ponto (17,4% = 1740) para a conta ficar toda em inteiros; em ponto flutuante,
// um meio centavo exato (R$ 7,50 com 17,4%) arredondava para baixo.
export const calculateDiscountAmount = (subtotal, discount) => {
  if (!discount) {
    return 0;
  }

  const discountCents = discount.type === 'percent'
    ? Math.round((toCents(subtotal) * toCents(discount.value)) / 10000)
    : toCents(discount.value);

  return fromCents(discountCents);
};

// So o desconto em R$ consegue passar da soma dos servicos (o % para em 100).
export const discountExceedsSubtotal = (subtotal, discount) => (
  toCents(calculateDiscountAmount(subtotal, discount)) > toCents(subtotal)
);

export const calculateDiscountedTotal = (subtotal, discount) => (
  fromCents(toCents(subtotal) - toCents(calculateDiscountAmount(subtotal, discount)))
);

export const buildDiscountPayload = (subtotal, discount) => (
  discount
    ? {
      type: discount.type,
      value: discount.value,
      amount: calculateDiscountAmount(subtotal, discount),
    }
    : null
);
