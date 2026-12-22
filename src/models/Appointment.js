import { DataTypes } from 'sequelize';
import sequelize from '../config/db.js';

const Appointment = sequelize.define('Appointment', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true,
  },
  userId: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  clientId: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  serviceId: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  startAt: {
    type: DataTypes.DATE,
    allowNull: false,
  },
  endAt: {
    type: DataTypes.DATE,
    allowNull: false,
  },
  price: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: false,
  },
  depositAmount: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: true,
    defaultValue: 0,
  },
  // Duracao ajustada so neste atendimento; null usa a soma dos servicos.
  durationMinutes: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
  // Desconto do atendimento: 'amount' (R$) ou 'percent'. null = sem desconto.
  // O `price` continua sendo a soma dos servicos; ver utils/appointmentDiscount.js.
  discountType: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  discountValue: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: true,
  },
  status: {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: 'scheduled',
  },
  // Atendimento na casa da cliente (api#77). So aparece no app quando a dona
  // liga o recurso `homeServiceEnabled`, mas o dado vale sempre.
  isHomeService: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  },
  archivedAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  // Confirmacao pelo WhatsApp (api#85): quando a dona mandou a mensagem e
  // quando marcou que a cliente confirmou. Mudar horario ou cliente zera as duas.
  confirmationSentAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  confirmedAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  notes: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  source: {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: 'app',
  },
  googleEventId: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  googleCalendarId: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  googleSyncStatus: {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: 'pending',
  },
  lastSyncedAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  syncError: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  // Quem fez login ao criar/alterar; pode ser a dona ou uma funcionaria.
  createdByUserId: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
  updatedByUserId: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
}, {
  tableName: 'appointments',
  timestamps: true,
});

export default Appointment;

