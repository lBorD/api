'use strict';

// Quem faz cada procedimento do atendimento e quanto ela recebe (api#51).
// `professionalId = null` e a dona, entao as linhas que ja existem continuam
// certas sem backfill. `payoutAmount` fica congelado na linha, como `price`:
// mudar o repasse depois nao reescreve atendimento antigo.
module.exports = {
  async up(queryInterface, Sequelize) {
    const transaction = await queryInterface.sequelize.transaction();

    try {
      await queryInterface.addColumn('appointment_services', 'professionalId', {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: {
          model: 'professionals',
          key: 'id',
        },
        onUpdate: 'CASCADE',
        // A auxiliar so sai por exclusao logica; apagar de verdade com
        // atendimento dela no historico seria perder quem fez.
        onDelete: 'RESTRICT',
      }, { transaction });

      await queryInterface.addColumn('appointment_services', 'payoutAmount', {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
      }, { transaction });

      await queryInterface.addIndex('appointment_services', ['professionalId'], {
        name: 'appointment_services_professional_id_idx',
        transaction,
      });

      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  },

  async down(queryInterface) {
    const transaction = await queryInterface.sequelize.transaction();

    try {
      await queryInterface.removeIndex('appointment_services', 'appointment_services_professional_id_idx', { transaction });
      await queryInterface.removeColumn('appointment_services', 'payoutAmount', { transaction });
      await queryInterface.removeColumn('appointment_services', 'professionalId', { transaction });
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  },
};
