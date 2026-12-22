'use strict';

// Confirmacao do atendimento pelo WhatsApp (api#85). Duas datas nulas: quando
// a dona mandou a mensagem e quando marcou que a cliente confirmou. Todo
// agendamento existente fica como "nao enviada", sem backfill.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('appointments', 'confirmationSentAt', {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await queryInterface.addColumn('appointments', 'confirmedAt', {
      type: Sequelize.DATE,
      allowNull: true,
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('appointments', 'confirmedAt');
    await queryInterface.removeColumn('appointments', 'confirmationSentAt');
  },
};
