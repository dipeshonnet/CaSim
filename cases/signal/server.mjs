import { serveCase } from '../../case-runtime/server.mjs';
import { signal } from './scenario.mjs';

serveCase(signal, 4102);
