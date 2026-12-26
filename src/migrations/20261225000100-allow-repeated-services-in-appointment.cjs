'use strict';

// Mesmo servico mais de uma vez no agendamento (api#81): mae e filha fazendo a
// mesma maquiagem. Cada repeticao e uma linha propria, com o seu snapshot de
// preco e duracao, entao a trava unica (appointmentId, serviceId) sai. Os
// indices por appointmentId e por serviceId continuam.
//
// Reverter so o codigo nao exige desfazer esta migration: a versao anterior da
// API funciona sem a trava (ela mesma descarta id repetido).
const TABLE = 'appointment_services';
const CONSTRAINT = 'appointment_services_appointment_service_unique';

module.exports = {
  async up(queryInterface) {
    await queryInterface.removeConstraint(TABLE, CONSTRAINT);
  },

  // Recolocar a trava com repeticao gravada falharia, ou exigiria apagar linhas
  // de atendimentos reais. O rollback recusa e diz quantos agendamentos ajustar.
  async down(queryInterface) {
    const [rows] = await queryInterface.sequelize.query(`
      SELECT COUNT(DISTINCT "appointmentId")::int AS total
      FROM (
        SELECT "appointmentId"
        FROM ${TABLE}
        GROUP BY "appointmentId", "serviceId"
        HAVING COUNT(*) > 1
      ) repeated
    `);
    const total = Number(rows[0]?.total || 0);

    if (total > 0) {
      throw new Error(
        `Rollback recusado: ${total} agendamento(s) com servico repetido. `
        + 'Tire a repeticao desses agendamentos antes de recolocar a trava.',
      );
    }

    await queryInterface.addConstraint(TABLE, {
      fields: ['appointmentId', 'serviceId'],
      type: 'unique',
      name: CONSTRAINT,
    });
  },
};
