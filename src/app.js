import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { jsonErrorHandler } from './middlewares/errorHandler.js';
import { getTrustProxyHops } from './config/proxy.js';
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
} from './routes/index.js';

// A tabela de rotas e um dado, e nao uma sequencia de `app.use`, para o teste
// de isolamento entre contas (api#65) percorrer todas as rotas que existem. Rota
// nova entra aqui e la, senao a suite falha.
export const ROUTE_MOUNTS = [
  { path: '/auth', router: authRoutes },
  { path: '/clients', router: clientRoutes },
  { path: '/services', router: serviceRoutes },
  { path: '/appointments', router: appointmentRoutes },
  { path: '/integrations/google-calendar', router: googleCalendarIntegrationRoutes },
  { path: '/users', router: userRoutes },
  { path: '/health', router: healthRoutes },
  { path: '/status', router: statusRoutes },
  { path: '/team', router: teamRoutes },
  { path: '/account', router: accountRoutes },
  { path: '/finance', router: financeRoutes },
  { path: '/professionals', router: professionalRoutes },
];

export const createApp = () => {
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

  ROUTE_MOUNTS.forEach(({ path, router }) => app.use(path, router));

  // Por ultimo: todo erro que escapar das rotas responde em JSON, sem pilha.
  app.use(jsonErrorHandler);

  return app;
};

export default createApp;
