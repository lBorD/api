import 'dotenv/config';
import sequelize from './src/config/db.js';
import { createApp } from './src/app.js';

// As rotas e os middlewares ficam em src/app.js, que os testes tambem montam.
const app = createApp();

sequelize.authenticate()
  .then(() => {
    console.log('==== Conectado com o banco de dados!  ==== ');
  })
  .catch((err) => {
    console.error('==== Não foi possível conectar com o banco de dados!  ==== ', err);
  });

// Sem `sequelize.sync()` (api#27): o banco e criado e alterado so pelas
// migrations, que o Render roda no Build Command (`npm run db:migrate`) e o
// ambiente local roda com `npm run db:setup`. O `sync` criava tabela a partir
// do model quando faltava migration, escondendo o erro ate o proximo banco novo.

const port = process.env.PORT || 3000;

app.listen(port, () => {
  console.log(`Server is running on http://localhost:${port}`);
});
