import { DataTypes } from 'sequelize';
import sequelize from '../config/db.js';
import bcrypt from 'bcrypt';

const User = sequelize.define('User', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  username: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
  },
  email: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
    validate: {
      isEmail: true,
    },
  },
  password: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  active: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
  },
  name: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  // owner = dona da conta; staff = funcionaria que opera a conta da dona.
  role: {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: 'owner',
  },
  accountOwnerId: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
  // Preferencias da conta (recursos opcionais). Ver utils/accountSettings.js.
  settings: {
    type: DataTypes.JSONB,
    allowNull: false,
    defaultValue: {},
  },
}, {
  timestamps: true,
  tableName: 'users',
  hooks: {
    beforeCreate: async (user) => {
      if (user.password) {
        const rounds = parseInt(process.env.SALT_ROUNDS, 10);
        const hash = await bcrypt.hash(user.password, rounds);
        user.password = hash;
      }
    },
    beforeUpdate: async (user) => {
      if (user.password && user.changed('password')) {
        const rounds = parseInt(process.env.SALT_ROUNDS, 10);
        const hash = await bcrypt.hash(user.password, rounds);
        user.password = hash;
      }
    }
  }
});
export default User;