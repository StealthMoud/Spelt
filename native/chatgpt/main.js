import { runHost } from './host.js';

process.umask(0o077);
runHost(process.argv[2], process.argv[3]).catch(() => { process.exitCode = 1; });
