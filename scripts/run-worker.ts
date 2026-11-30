import { postgres } from '../server/database';
import { workLoop } from './worker';
const stop = new AbortController();
process.once('SIGINT', () => stop.abort());
process.once('SIGTERM', () => stop.abort());
const db = postgres();
workLoop(db, stop.signal).finally(() => db.end());
