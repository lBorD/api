'use strict';

// Auxiliares da dona (api#51): quem faz parte de um atendimento e recebe um
// repasse. Sem login (quem tem login e a funcionaria, api#53). A dona nao e
// uma linha aqui: no agendamento, `professionalId = null` e ela.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('professionals', {
      id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        autoIncrement: true,
        primaryKey: true,
      },
      userId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: {
          model: 'users',
          key: 'id',
        },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      name: {
        type: Sequelize.STRING(80),
        allowNull: false,
      },
      // Exclusao logica, como servicos: atendimento antigo continua com o nome.
      active: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      createdAt: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updatedAt: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addIndex('professionals', ['userId'], {
      name: 'professionals_user_id_idx',
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('professionals');
  },
};
