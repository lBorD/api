// Recursos opcionais da conta. A dona liga ou desliga cada um em Configuracoes,
// e a funcionaria segue o que ela definiu. Chave ausente no banco = o padrao
// abaixo: recurso novo nasce desligado para todas as contas.
export const ACCOUNT_SETTINGS_DEFAULTS = Object.freeze({
  discountEnabled: false,
  flexibleDurationEnabled: false,
  // Como ajustar a duracao: true = digitar + regua, false = so digitar. Nasce
  // ligada porque e o que ja estava publicado; so vale com a duracao flexivel.
  durationRulerEnabled: true,
  // Marcar atendimento a domicilio (api#77).
  homeServiceEnabled: false,
  // Card "Faturado ate aqui" no Financeiro (api#82). Nasce ligado porque so
  // mostra informacao na tela da dona, sem campo a mais no agendamento; ela
  // desliga se nao quiser ver.
  monthProgressEnabled: true,
});

const KNOWN_KEYS = Object.keys(ACCOUNT_SETTINGS_DEFAULTS);

const isPlainObject = (value) => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
);

// Sempre devolve todas as chaves conhecidas. Valor salvo que nao seja booleano
// cai no padrao em vez de vazar para o app.
export const resolveAccountSettings = (stored) => {
  const source = isPlainObject(stored) ? stored : {};

  return KNOWN_KEYS.reduce((settings, key) => ({
    ...settings,
    [key]: typeof source[key] === 'boolean' ? source[key] : ACCOUNT_SETTINGS_DEFAULTS[key],
  }), {});
};

// Atualizacao parcial: so chaves conhecidas e so booleanos.
// Devolve `{ changes }` ou `{ error }`.
export const parseAccountSettingsChanges = (body) => {
  if (!isPlainObject(body)) {
    return { error: 'Envie as preferências como objeto.' };
  }

  const keys = Object.keys(body);

  if (keys.length === 0) {
    return { error: 'Informe ao menos uma preferência.' };
  }

  const unknownKey = keys.find((key) => !KNOWN_KEYS.includes(key));
  if (unknownKey) {
    return { error: `Preferência desconhecida: ${unknownKey}.` };
  }

  const invalidKey = keys.find((key) => typeof body[key] !== 'boolean');
  if (invalidKey) {
    return { error: `${invalidKey} deve ser verdadeiro ou falso.` };
  }

  return { changes: { ...body } };
};
