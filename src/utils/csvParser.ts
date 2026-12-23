import { DEFAULT_LEED_DATA } from '../data/leedData';
import type { CountryLeedRecord } from '../types/leed';

export interface CsvParseResult {
  records: CountryLeedRecord[];
  matchedCount: number;
  addedCount: number;
  skippedRows: number;
  message: string;
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function normalizeKey(str: string): string {
  return str.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function parseNumber(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const cleaned = raw.replace(/[,$\s%]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

export function buildSampleCsv(): string {
  const headers = [
    'country',
    'iso_code',
    'gsm_million',
    'projects',
    'platinum_gsm_m',
    'gold_gsm_m',
    'silver_gsm_m',
    'certified_gsm_m',
    'lat',
    'lon',
  ];
  const rows = DEFAULT_LEED_DATA.map((r) => [
    `"${r.name}"`,
    r.isoCode,
    r.totalGsmM.toFixed(2),
    r.totalProjects,
    r.gsmByTier.platinum.toFixed(2),
    r.gsmByTier.gold.toFixed(2),
    r.gsmByTier.silver.toFixed(2),
    r.gsmByTier.certified.toFixed(2),
    r.lat.toFixed(2),
    r.lon.toFixed(2),
  ].join(','));
  return [headers.join(','), ...rows].join('\n');
}

export function parseLeedCsv(text: string): CsvParseResult {
  const lines = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    throw new Error('CSV must include a header row and at least one country row.');
  }

  const headers = splitCsvLine(lines[0]).map(normalizeKey);
  const findCol = (...candidates: string[]): number => {
    for (const c of candidates) {
      const idx = headers.findIndex((h) => h === c || h.includes(c));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const countryCol = findCol('country', 'market', 'region', 'name');
  const isoCol = findCol('isocode', 'iso', 'code');
  const gsmCol = findCol('gsmmillion', 'mgsm', 'gsm', 'area', 'grosssquaremeters', 'sqm');
  const projCol = findCol('projects', 'projectcount', 'count', 'certifiedprojects');
  const platGsmCol = findCol('platinumgsm', 'platinum');
  const goldGsmCol = findCol('goldgsm', 'gold');
  const silvGsmCol = findCol('silvergsm', 'silver');
  const certGsmCol = findCol('certifiedgsm', 'certified');
  const latCol = findCol('lat', 'latitude');
  const lonCol = findCol('lon', 'lng', 'longitude');

  if (countryCol === -1 && isoCol === -1) {
    throw new Error('CSV needs a "country" (or "iso_code") column.');
  }
  if (gsmCol === -1 && projCol === -1) {
    throw new Error('CSV needs at least a "gsm_million" (or "gsm") or "projects" column.');
  }

  const byIso = new Map(DEFAULT_LEED_DATA.map((d) => [d.isoCode.toLowerCase(), d]));
  const byName = new Map(DEFAULT_LEED_DATA.map((d) => [normalizeKey(d.name), d]));
  const byShort = new Map(DEFAULT_LEED_DATA.map((d) => [normalizeKey(d.shortName), d]));

  const records: CountryLeedRecord[] = [];
  let matchedCount = 0;
  let addedCount = 0;
  let skippedRows = 0;

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const rawName = countryCol >= 0 ? cols[countryCol] : '';
    const rawIso = isoCol >= 0 ? cols[isoCol] : '';
    const nameKey = normalizeKey(rawName);
    const isoKey = rawIso.trim().toLowerCase();

    const base =
      (isoKey ? byIso.get(isoKey) : undefined) ??
      (nameKey ? byName.get(nameKey) ?? byShort.get(nameKey) : undefined);

    const lat = latCol >= 0 ? Number(cols[latCol]) : base?.lat;
    const lon = lonCol >= 0 ? Number(cols[lonCol]) : base?.lon;

    if ((!rawName && !rawIso) || lat === undefined || lon === undefined || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      skippedRows++;
      continue;
    }

    let totalGsmM = gsmCol >= 0 ? parseNumber(cols[gsmCol], base?.totalGsmM ?? 0) : (base?.totalGsmM ?? 0);
    // Auto-detect raw square meters (> 50,000) and convert to M GSM
    if (totalGsmM > 10000) {
      totalGsmM = Number((totalGsmM / 1_000_000).toFixed(2));
    }

    const totalProjects = Math.max(
      1,
      Math.round(projCol >= 0 ? parseNumber(cols[projCol], base?.totalProjects ?? Math.max(10, totalGsmM * 45)) : (base?.totalProjects ?? Math.max(10, totalGsmM * 45)))
    );

    const rawPlat = platGsmCol >= 0 ? parseNumber(cols[platGsmCol], -1) : -1;
    const rawGold = goldGsmCol >= 0 ? parseNumber(cols[goldGsmCol], -1) : -1;
    const rawSilv = silvGsmCol >= 0 ? parseNumber(cols[silvGsmCol], -1) : -1;
    const rawCert = certGsmCol >= 0 ? parseNumber(cols[certGsmCol], -1) : -1;

    let shares: [number, number, number, number] = [0.25, 0.45, 0.21, 0.09];
    if (base) {
      const bSum = Math.max(0.001, base.totalGsmM);
      shares = [
        base.gsmByTier.platinum / bSum,
        base.gsmByTier.gold / bSum,
        base.gsmByTier.silver / bSum,
        base.gsmByTier.certified / bSum,
      ];
    }

    const hasExplicitTiers = rawPlat >= 0 && rawGold >= 0 && rawSilv >= 0 && rawCert >= 0 && (rawPlat + rawGold + rawSilv + rawCert) > 0;
    if (hasExplicitTiers) {
      const norm = rawPlat + rawGold + rawSilv + rawCert;
      shares = [rawPlat / norm, rawGold / norm, rawSilv / norm, rawCert / norm];
      if (totalGsmM <= 0) {
        totalGsmM = norm > 10000 ? Number((norm / 1_000_000).toFixed(2)) : Number(norm.toFixed(2));
      }
    }

    const sSum = shares[0] + shares[1] + shares[2] + shares[3];
    const n = shares.map((s) => s / sSum);
    const platGsm = Number((totalGsmM * n[0]).toFixed(2));
    const goldGsm = Number((totalGsmM * n[1]).toFixed(2));
    const silvGsm = Number((totalGsmM * n[2]).toFixed(2));
    const certGsm = Number(Math.max(0, totalGsmM - platGsm - goldGsm - silvGsm).toFixed(2));

    const platProj = Math.round(totalProjects * n[0]);
    const goldProj = Math.round(totalProjects * n[1]);
    const silvProj = Math.round(totalProjects * n[2]);
    const certProj = Math.max(0, totalProjects - platProj - goldProj - silvProj);

    if (base) {
      matchedCount++;
      records.push({
        ...base,
        name: rawName || base.name,
        lat,
        lon,
        totalGsmM: Number(totalGsmM.toFixed(2)),
        totalProjects,
        gsmByTier: { platinum: platGsm, gold: goldGsm, silver: silvGsm, certified: certGsm },
        projectsByTier: { platinum: platProj, gold: goldProj, silver: silvProj, certified: certProj },
      });
    } else {
      addedCount++;
      const cleanIso = (rawIso || rawName.slice(0, 2)).toUpperCase().slice(0, 2);
      records.push({
        id: `csv_${i}_${cleanIso.toLowerCase()}`,
        isoCode: cleanIso,
        worldAtlasId: '',
        name: rawName || cleanIso,
        shortName: rawName || cleanIso,
        region: 'Custom CSV',
        lat,
        lon,
        footprintScale: 0.8,
        totalGsmM: Number(totalGsmM.toFixed(2)),
        totalProjects,
        gsmByTier: { platinum: platGsm, gold: goldGsm, silver: silvGsm, certified: certGsm },
        projectsByTier: { platinum: platProj, gold: goldProj, silver: silvProj, certified: certProj },
      });
    }
  }

  if (records.length === 0) {
    throw new Error('No valid country rows could be matched. Check column headers or include lat/lon.');
  }

  return {
    records,
    matchedCount,
    addedCount,
    skippedRows,
    message: `Loaded ${records.length} markets (${matchedCount} matched${addedCount ? `, ${addedCount} added` : ''}${skippedRows ? `, ${skippedRows} skipped` : ''}).`,
  };
}
