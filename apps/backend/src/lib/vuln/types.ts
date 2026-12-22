/**
 * Contrato comum das fontes que cruzam o inventário de um servidor com
 * uma base de vulnerabilidades.
 *
 * Uma fonte recebe SÓ o inventário (sistema + pacotes) e devolve os
 * achados. Ela não conhece o servidor: nenhum hostname, IP ou id entra
 * aqui, então não tem como vazar pra API externa. Quem grava os achados
 * no banco é `findingStore.applyHits`, que junta as fontes.
 *
 * Um matcher de Windows entra implementando esta mesma interface: basta
 * um `ServerInventory` com `manager: 'windows'` e uma `VulnSource` cujo
 * `supports()` aceite esse inventário.
 */

export interface InstalledPackage {
  /** Nome do pacote binário (o que o gerenciador instala/atualiza). */
  name: string;
  version: string;
  arch?: string | null;
  /** Pacote-fonte, quando difere do binário (dpkg/rpm/apk). */
  source?: string | null;
  /** Versão do pacote-fonte, quando difere da do binário. */
  sourceVersion?: string | null;
}

export interface OsInfo {
  /** `ID` do /etc/os-release (debian, ubuntu, almalinux, …). */
  id?: string | null;
  /** `VERSION_ID` do /etc/os-release. */
  versionId?: string | null;
  /** `PRETTY_NAME` — usado como plano B quando os outros faltam. */
  prettyName?: string | null;
}

export interface ServerInventory {
  /** "dpkg" | "rpm" | "apk" (e no futuro "windows"). */
  manager: string;
  os: OsInfo;
  packages: InstalledPackage[];
}

/** Um pacote instalado afetado por um CVE, segundo uma fonte. */
export interface VulnHit {
  cveId: string;
  /** Pacote binário instalado. */
  packageName: string;
  installedVersion: string;
  /** Versão que corrige. null = a fonte ainda não conhece correção. */
  fixedVersion: string | null;
  /** Severidade da fonte (critical/high/medium/low). O catálogo de CVE tem prioridade. */
  severity: string | null;
  cvss3Score: number | null;
  /** Rótulo do emissor do advisory (ubuntu, debian, rhel, osv). */
  advisorySource: string | null;
  advisoryId: string | null;
}

export interface VulnMatchResult {
  /** Motivo de não ter rodado (distro sem cobertura, por exemplo). */
  skipped?: string;
  hits: VulnHit[];
  stats: Record<string, number>;
}

export interface VulnSource {
  /** Chave gravada em `SecurityFinding.sources`. */
  readonly key: string;
  /** A fonte cobre esse sistema/gerenciador? */
  supports(inventory: ServerInventory): boolean;
  match(inventory: ServerInventory): Promise<VulnMatchResult>;
}
