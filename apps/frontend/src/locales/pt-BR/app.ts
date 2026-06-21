// Bundle lazy dos namespaces do APP (carregado junto com o chunk do Dashboard).
// Mantido fora do bundle inicial da landing — ela só precisa de common/auth/landing.
import settings from './settings.json';
import dashboard from './dashboard.json';
import server from './server.json';
import vulnerabilities from './vulnerabilities.json';
import backups from './backups.json';
import hubs from './hubs.json';
import help from './help.json';
import admin from './admin.json';
import roadmap from './roadmap.json';

export default { settings, dashboard, server, vulnerabilities, backups, hubs, help, admin, roadmap } as Record<
  string,
  Record<string, unknown>
>;
