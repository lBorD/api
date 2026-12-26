import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import sequelize from './src/config/db.js';
import { jsonErrorHandler } from './src/middlewares/errorHandler.js';
import { getTrustProxyHops } from './src/config/proxy.js';
import {
  authRoutes,
  clientRoutes,
  serviceRoutes,
  appointmentRoutes,
  googleCalendarIntegrationRoutes,
  userRoutes,
  healthRoutes,
  statusRoutes,
  teamRoutes,
  accountRoutes,
  financeRoutes,
  professionalRoutes,
} from './src/routes/index.js';

const app = express();
// O Render fica na frente da API e acrescenta o IP de quem chamou no fim do
// X-Forwarded-For. Confiar no numero certo de saltos (3 no Render) faz `req.ip`
// ser esse IP, e nao o de um proxy, para o limite contar por pessoa (api#63). O
// `/status` mostra o `clientIp` para conferir; ver src/config/proxy.js.
app.set('trust proxy', getTrustProxyHops());
app.use(helmet());
app.use(express.json());
app.use(cors());

// Middleware para log de requisições
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
  next();
});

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

app.use('/auth', authRoutes);
app.use('/clients', clientRoutes);
app.use('/services', serviceRoutes);
app.use('/appointments', appointmentRoutes);
app.use('/integrations/google-calendar', googleCalendarIntegrationRoutes);
app.use('/users', userRoutes);
app.use('/health', healthRoutes);
app.use('/status', statusRoutes);
app.use('/team', teamRoutes);
app.use('/account', accountRoutes);
app.use('/finance', financeRoutes);
app.use('/professionals', professionalRoutes);

// Por ultimo: todo erro que escapar das rotas responde em JSON, sem pilha.
app.use(jsonErrorHandler);

const port = process.env.PORT || 3000;

app.listen(port, () => {
  console.log(`Server is running on http://localhost:${port}`);
});
