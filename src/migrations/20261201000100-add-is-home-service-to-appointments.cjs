'use strict';

// Atendimento a domicilio (api#77). Booleano nao nulo com padrao `false`: todos
// os agendamentos existentes ficam como atendimento no espaco, sem backfill.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('appointments', 'isHomeService', {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('appointments', 'isHomeService');
  },
};
