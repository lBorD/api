'use strict';

// Desconto do atendimento. `null` nos dois = sem desconto, que e o valor de
// todos os agendamentos existentes. O tipo fica em texto validado pela API, como
// o `status`, em vez de ENUM do Postgres. As duas colunas entram na mesma
// transacao: se a segunda falhar, o proximo deploy nao trava em "already exists".
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.addColumn('appointments', 'discountType', {
        type: Sequelize.STRING(10),
        allowNull: true,
      }, { transaction });

      await queryInterface.addColumn('appointments', 'discountValue', {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
      }, { transaction });
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.removeColumn('appointments', 'discountValue', { transaction });
      await queryInterface.removeColumn('appointments', 'discountType', { transaction });
    });
  },
};
