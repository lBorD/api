'use strict';

// Desconto do atendimento. `null` nos dois = sem desconto, que e o valor de
// todos os agendamentos existentes. O tipo fica em texto validado pela API, como
// o `status`, em vez de ENUM do Postgres.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('appointments', 'discountType', {
      type: Sequelize.STRING(10),
      allowNull: true,
    });

    await queryInterface.addColumn('appointments', 'discountValue', {
      type: Sequelize.DECIMAL(10, 2),
      allowNull: true,
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('appointments', 'discountValue');
    await queryInterface.removeColumn('appointments', 'discountType');
  },
};
