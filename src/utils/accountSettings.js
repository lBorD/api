// Recursos opcionais da conta. A dona liga ou desliga cada um em Configuracoes,
// e a funcionaria segue o que ela definiu. Chave ausente no banco = o padrao
// abaixo: recurso novo nasce desligado para todas as contas.
//
// Quase tudo e liga/desliga. A mensagem da confirmacao pelo WhatsApp (api#85)
// e texto, entao cada chave declara o proprio tipo.
const ACCOUNT_SETTINGS_SCHEMA = Object.freeze({
  discountEnabled: { type: 'boolean', default: false },
  flexibleDurationEnabled: { type: 'boolean', default: false },
  // Como ajustar a duracao: true = digitar + regua, false = so digitar. Nasce
  // ligada porque e o que ja estava publicado; so vale com a duracao flexivel.
  durationRulerEnabled: { type: 'boolean', default: true },
  // Marcar atendimento a domicilio (api#77).
  homeServiceEnabled: { type: 'boolean', default: false },
  // Card "Faturado ate aqui" no Financeiro (api#82). Nasce ligado porque so
  // mostra informacao na tela da dona, sem campo a mais no agendamento; ela
  // desliga se nao quiser ver.
  monthProgressEnabled: { type: 'boolean', default: true },
  // Confirmacao do atendimento pelo WhatsApp (api#85): a dona manda a mensagem
  // pronta, cliente por cliente, pela tela de confirmacao do app.
  whatsappConfirmationEnabled: { type: 'boolean', default: false },
  // Texto com os campos [Nome], [Dia], [Horario] e [Procedimentos], que o app
  // preenche. Vazio = o texto padrao do app; assim a copia padrao muda por OTA,
  // sem deploy da API.
  whatsappConfirmationTemplate: { type: 'text', default: '', maxLength: 1000 },
});

export const ACCOUNT_SETTINGS_DEFAULTS = Object.freeze(
  Object.fromEntries(
    Object.entries(ACCOUNT_SETTINGS_SCHEMA).map(([key, rule]) => [key, rule.default]),
  ),
);

const KNOWN_KEYS = Object.keys(ACCOUNT_SETTINGS_SCHEMA);

const isPlainObject = (value) => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
);

const hasStoredType = (rule, value) => (
  rule.type === 'text' ? typeof value === 'string' : typeof value === 'boolean'
);

// Sempre devolve todas as chaves conhecidas. Valor salvo do tipo errado cai no
// padrao em vez de vazar para o app.
export const resolveAccountSettings = (stored) => {
  const source = isPlainObject(stored) ? stored : {};

  return KNOWN_KEYS.reduce((settings, key) => {
    const rule = ACCOUNT_SETTINGS_SCHEMA[key];

    return {
      ...settings,
      [key]: hasStoredType(rule, source[key]) ? source[key] : rule.default,
    };
  }, {});
};

// Valida uma chave. Devolve `{ value }` (ja normalizado) ou `{ error }`.
const parseSettingValue = (key, value) => {
  const rule = ACCOUNT_SETTINGS_SCHEMA[key];

  if (rule.type === 'text') {
    if (typeof value !== 'string') {
      return { error: `${key} deve ser um texto.` };
    }

    const trimmed = value.trim();
    if (trimmed.length > rule.maxLength) {
      return { error: `${key} deve ter até ${rule.maxLength} caracteres.` };
    }

    return { value: trimmed };
  }

  if (typeof value !== 'boolean') {
    return { error: `${key} deve ser verdadeiro ou falso.` };
  }

  return { value };
};

// Atualizacao parcial: so chaves conhecidas, cada uma no seu tipo.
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

  const changes = {};

  for (const key of keys) {
    const { value, error } = parseSettingValue(key, body[key]);
    if (error) {
      return { error };
    }

    changes[key] = value;
  }

  return { changes };
};
