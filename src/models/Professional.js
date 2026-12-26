import { DataTypes } from 'sequelize';
import sequelize from '../config/db.js';

// Auxiliar da dona (api#51). A dona nao tem linha aqui: no agendamento,
// `professionalId = null` e ela.
const Professional = sequelize.define('Professional', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true,
  },
  userId: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  name: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  active: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
  },
}, {
  tableName: 'professionals',
  timestamps: true,
});

export default Professional;
