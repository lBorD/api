import Appointment from '../../src/models/Appointment.js';
import CalendarConnection from '../../src/models/CalendarConnection.js';
import { encryptToken } from '../../src/services/googleTokenCrypto.js';
import { syncAppointmentToGoogle } from '../../src/services/googleCalendarSyncService.js';

const assignableModel = (values) => ({
  ...values,
  update: jest.fn(async function update(nextValues) {
    Object.assign(this, nextValues);
    return this;
  }),
});

const buildAppointment = (overrides = {}) => assignableModel({
  id: 10,
  userId: 1,
  startAt: new Date('2026-06-01T14:00:00.000Z'),
  endAt: new Date('2026-06-01T15:00:00.000Z'),
  price: 200,
  depositAmount: 60,
  status: 'scheduled',
  notes: 'Atendimento',
  client: { name: 'Ana', phone: '+5511999999999' },
  services: [{
    serviceId: 2,
    serviceName: 'Maquiagem',
    price: 200,
    estimatedTime: 60,
    sortOrder: 0,
  }],
  ...overrides,
});

describe('googleCalendarSyncService', () => {
  beforeEach(() => {
    process.env.GOOGLE_OAUTH_CLIENT_ID = 'google-client-id';
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = '12345678901234567890123456789012';
    global.fetch = jest.fn();
  });

  it('renova access token expirado e cria evento no Google Calendar', async () => {
    const connection = assignableModel({
      userId: 1,
      provider: 'google',
      enabled: true,
      calendarId: 'primary',
      accessTokenEncrypted: encryptToken('expired-access-token'),
      refreshTokenEncrypted: encryptToken('refresh-token'),
      accessTokenExpiresAt: new Date(Date.now() - 1000),
    });
    const appointment = buildAppointment();

    CalendarConnection.findOne.mockResolvedValue(connection);
    global.fetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: 'fresh-access-token',
          expires_in: 3600,
          scope: 'https://www.googleapis.com/auth/calendar.events',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ id: 'google-event-1' }),
      });

    await syncAppointmentToGoogle({ appointment, userId: 1, action: 'upsert' });

    expect(global.fetch).toHaveBeenLastCalledWith(
      'https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer fresh-access-token',
        }),
      }),
    );
    const eventPayload = JSON.parse(global.fetch.mock.calls[1][1].body);
    const description = eventPayload.description.replace(/\u00a0/g, ' ');
    expect(description).toContain('Valor: R$ 200,00');
    expect(description).toContain('Sinal: R$ 60,00');
    expect(description).toContain('Falta pagar: R$ 140,00');
    expect(description).not.toContain('Desconto');
    expect(description).not.toContain('domicilio');
    expect(appointment.update).toHaveBeenCalledWith(expect.objectContaining({
      googleCalendarId: 'primary',
      googleEventId: 'google-event-1',
      googleSyncStatus: 'synced',
      syncError: null,
    }));
  });

  it('marca falha quando o Google Calendar rejeita a sincronizacao', async () => {
    const connection = assignableModel({
      userId: 1,
      provider: 'google',
      enabled: true,
      calendarId: 'primary',
      accessTokenEncrypted: encryptToken('access-token'),
      refreshTokenEncrypted: encryptToken('refresh-token'),
      accessTokenExpiresAt: new Date(Date.now() + 3600 * 1000),
    });
    const appointment = buildAppointment();

    CalendarConnection.findOne.mockResolvedValue(connection);
    global.fetch.mockResolvedValueOnce({
      ok: false,
      text: async () => JSON.stringify({ error: { message: 'Quota exceeded' } }),
    });

    await syncAppointmentToGoogle({ appointment, userId: 1, action: 'upsert' });

    expect(appointment.update).toHaveBeenCalledWith(expect.objectContaining({
      googleSyncStatus: 'failed',
      syncError: 'Quota exceeded',
    }));
    expect(connection.update).toHaveBeenCalledWith(expect.objectContaining({
      lastSyncStatus: 'failed',
      lastSyncError: 'Quota exceeded',
    }));
  });

  it('inclui o desconto na descricao e calcula o que falta sobre o total', async () => {
    const connection = assignableModel({
      userId: 1,
      provider: 'google',
      enabled: true,
      calendarId: 'primary',
      accessTokenEncrypted: encryptToken('access-token'),
      refreshTokenEncrypted: encryptToken('refresh-token'),
      accessTokenExpiresAt: new Date(Date.now() + 3600 * 1000),
    });
    const appointment = buildAppointment({
      price: 120,
      depositAmount: 30,
      discountType: 'percent',
      discountValue: '10.00',
    });

    CalendarConnection.findOne.mockResolvedValue(connection);
    global.fetch.mockResolvedValueOnce({
      ok: true,
      text: async () => JSON.stringify({ id: 'google-event-2' }),
    });

    await syncAppointmentToGoogle({ appointment, userId: 1, action: 'upsert' });

    const eventPayload = JSON.parse(global.fetch.mock.calls[0][1].body);
    const description = eventPayload.description.replace(/ /g, ' ');
    expect(description).toContain('Valor: R$ 120,00');
    expect(description).toContain('Desconto: -R$ 12,00 (10%)');
    expect(description).toContain('Total: R$ 108,00');
    expect(description).toContain('Sinal: R$ 30,00');
    expect(description).toContain('Falta pagar: R$ 78,00');
  });

  it('avisa na descricao quando o atendimento e a domicilio', async () => {
    const connection = assignableModel({
      userId: 1,
      provider: 'google',
      enabled: true,
      calendarId: 'primary',
      accessTokenEncrypted: encryptToken('access-token'),
      refreshTokenEncrypted: encryptToken('refresh-token'),
      accessTokenExpiresAt: new Date(Date.now() + 3600 * 1000),
    });
    const appointment = buildAppointment({ isHomeService: true });

    CalendarConnection.findOne.mockResolvedValue(connection);
    global.fetch.mockResolvedValueOnce({
      ok: true,
      text: async () => JSON.stringify({ id: 'google-event-3' }),
    });

    await syncAppointmentToGoogle({ appointment, userId: 1, action: 'upsert' });

    const eventPayload = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(eventPayload.description).toContain('Servicos: Maquiagem\nLocal: a domicilio\nValor:');
  });

  it('agrupa o servico repetido no titulo do evento', async () => {
    const connection = assignableModel({
      userId: 1,
      provider: 'google',
      enabled: true,
      calendarId: 'primary',
      accessTokenEncrypted: encryptToken('access-token'),
      refreshTokenEncrypted: encryptToken('refresh-token'),
      accessTokenExpiresAt: new Date(Date.now() + 3600 * 1000),
    });
    const repeatedRow = {
      serviceId: 2,
      serviceName: 'Maquiagem',
      price: 200,
      estimatedTime: 60,
    };
    const appointment = buildAppointment({
      price: 400,
      services: [{ ...repeatedRow, sortOrder: 0 }, { ...repeatedRow, sortOrder: 1 }],
    });

    CalendarConnection.findOne.mockResolvedValue(connection);
    global.fetch.mockResolvedValueOnce({
      ok: true,
      text: async () => JSON.stringify({ id: 'google-event-4' }),
    });

    await syncAppointmentToGoogle({ appointment, userId: 1, action: 'upsert' });

    const eventPayload = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(eventPayload.summary).toBe('Ana - 2x Maquiagem');
    expect(eventPayload.description).toContain('Servicos: 2x Maquiagem');
    // Atendimento so da dona: sem linha de auxiliar.
    expect(eventPayload.description).not.toContain('Auxiliar:');
  });

  it('diz na descricao quem faz o procedimento de auxiliar, sem o repasse', async () => {
    const connection = assignableModel({
      userId: 1,
      provider: 'google',
      enabled: true,
      calendarId: 'primary',
      accessTokenEncrypted: encryptToken('access-token'),
      refreshTokenEncrypted: encryptToken('refresh-token'),
      accessTokenExpiresAt: new Date(Date.now() + 3600 * 1000),
    });
    const appointment = buildAppointment({
      price: 350,
      services: [
        { serviceId: 2, serviceName: 'Maquiagem', price: 200, estimatedTime: 60, sortOrder: 0 },
        {
          serviceId: 3,
          serviceName: 'Penteado',
          price: 150,
          estimatedTime: 60,
          sortOrder: 1,
          professionalId: 5,
          payoutAmount: '100.00',
          professional: { id: 5, name: 'Bia' },
        },
      ],
    });

    CalendarConnection.findOne.mockResolvedValue(connection);
    global.fetch.mockResolvedValueOnce({
      ok: true,
      text: async () => JSON.stringify({ id: 'google-event-5' }),
    });

    await syncAppointmentToGoogle({ appointment, userId: 1, action: 'upsert' });

    const eventPayload = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(eventPayload.description).toContain('Servicos: Maquiagem + Penteado\nAuxiliar: Penteado com Bia\n');
    expect(eventPayload.description).not.toContain('100,00');
  });

  it('marca disabled quando nao ha conexao ativa', async () => {
    const appointment = buildAppointment();
    CalendarConnection.findOne.mockResolvedValue(null);

    await syncAppointmentToGoogle({ appointment, userId: 1, action: 'upsert' });

    expect(appointment.update).toHaveBeenCalledWith(expect.objectContaining({
      googleSyncStatus: 'disabled',
      syncError: null,
    }));
    expect(Appointment.update).not.toHaveBeenCalled();
  });
});
