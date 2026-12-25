import { express } from './micro-express.js';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { getEnv, isProduction, trustedOrigins } from './env.js';
import { requestId } from './middleware/requestId.js';
import { attachRequestIdLocals, generalLimiter } from './middleware/rateLimits.js';
import { requireCsrf } from './middleware/csrf.js';
import { attachSession } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createBodyParser } from './middleware/bodyParser.js';
import { healthRouter } from './routes/health.js';
import { authRouter } from './routes/auth.js';
import { contentRouter } from './routes/content.js';
import { progressRouter } from './routes/progress.js';
import { dashboardRouter } from './routes/dashboard.js';
import { practiceRouter } from './routes/practice.js';
import { mockRouter } from './routes/mock.js';
import { studyRouter } from './routes/study.js';
import { companiesRouter } from './routes/companies.js';
import { readinessRouter } from './routes/readiness.js';
import { adminRouter } from './routes/admin.js';
import { learningRouter } from './routes/learning.js';
import { searchRouter } from './routes/search.js';
import { publicRouter } from './routes/public.js';

export const app = express();

app.disable('x-powered-by');

// P10: Client IP comes from CF-Connecting-IP header (Workers) instead of TRUST_PROXY/req.ip
app.set('trust proxy', true);

const parsedEnv = getEnv();

app.use(requestId);
app.use(attachRequestIdLocals);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'", ...trustedOrigins(parsedEnv)],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }),
);
app.use(
  cors({
    origin: trustedOrigins(parsedEnv),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Avatar-Type'],
  }),
);
// P1 replacement: custom body parser (express.json() depends on body-parser ->
// raw-body -> iconv-lite, which is not Workers-compatible).
app.use(createBodyParser({ jsonLimit: 64 * 1024, rawLimit: 4 * 1024 * 1024 }));
app.use(cookieParser());
app.use(attachSession);

app.use('/health', healthRouter);
app.use('/api', generalLimiter.middleware(), requireCsrf);
// Specific path routers first (so they match before the /api catch-alls).
app.use('/api/auth', authRouter);
app.use('/api/public', publicRouter);
app.use('/api/learning', learningRouter);
app.use('/api/practice', practiceRouter);
app.use('/api/mocks', mockRouter);
app.use('/api/study', studyRouter);
app.use('/api/companies', companiesRouter);
app.use('/api/readiness', readinessRouter);
app.use('/api/admin', adminRouter);
// /api catch-all routers (content, progress, dashboard, search) last before 404.
app.use('/api', contentRouter);
app.use('/api', progressRouter);
app.use('/api', dashboardRouter);
app.use('/api', searchRouter);
app.use('/api', notFoundHandler);

app.use(errorHandler);
