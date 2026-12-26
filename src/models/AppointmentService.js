import { DataTypes } from 'sequelize';
import sequelize from '../config/db.js';

const AppointmentService = sequelize.define('AppointmentService', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true,
  },
  appointmentId: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  serviceId: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  serviceName: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  price: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: false,
  },
  estimatedTime: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  sortOrder: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
  },
  // Auxiliar que faz este procedimento (api#51); `null` e a dona.
  professionalId: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
  // Repasse da auxiliar, congelado na linha como o `price`.
  payoutAmount: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: true,
  },
}, {
  tableName: 'appointment_services',
  timestamps: true,
});

export default AppointmentService;
