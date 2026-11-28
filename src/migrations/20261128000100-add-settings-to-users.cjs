'use strict';

// Preferencias da conta, como os recursos opcionais que a dona liga ou desliga
// em Configuracoes. Chave ausente = recurso desligado, entao uma preferencia
// nova nao precisa de migration.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('users', 'settings', {
      type: Sequelize.JSONB,
      allowNull: false,
      defaultValue: Sequelize.literal("'{}'::jsonb"),
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('users', 'settings');
  },
};
