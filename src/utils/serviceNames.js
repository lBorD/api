// Nome do agendamento a partir dos servicos, na ordem em que aparecem. Servico
// repetido (api#81, mae e filha na mesma maquiagem) sai agrupado na primeira
// vez em que aparece: "2x Maquiagem + Penteado", e nao
// "Maquiagem + Penteado + Maquiagem".
export const formatServiceNames = (names = []) => {
  const counts = new Map();

  names.filter(Boolean).forEach((name) => {
    counts.set(name, (counts.get(name) || 0) + 1);
  });

  return [...counts.entries()]
    .map(([name, count]) => (count > 1 ? `${count}x ${name}` : name))
    .join(' + ');
};
