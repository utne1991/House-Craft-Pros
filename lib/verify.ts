// Pure Verify logic (Sprint 03) — ported from etl/src/lookup.ts (Sprint 02)
// and docs/specs/sprint-02/verify-contract.md. No DB, no Next.js imports:
// erasable-syntax TypeScript only, so `node --test` runs it directly.
//
// Hard rules (spec v2 §5, AGENTS.md rule 3):
// - license_status and verification_level are NEVER collapsed.
// - Nothing is labelled "Verified" — not even authority-confirmed rows use
//   that word on the page; the standard line is display_note, which names
//   our copy of the agency file and the date it was loaded (status_as_of
//   is the load date when file_date is unknown — never claim the file
//   itself is dated that day; QA F-M1) + .gov re-check link.
// - Expired is a result, never "not found".
// - Ambiguous names return ALL matches (capped at 20, true total reported);
//   ambiguity is judged on business id, never on name.

export const TRADES = ["electrical", "hvac", "plumbing"] as const;
export type Trade = (typeof TRADES)[number];

export const TRADE_LABELS: Record<Trade, string> = {
  electrical: "Electrical",
  hvac: "HVAC",
  plumbing: "Plumbing",
};

// Trade -> data_sources.code (etl/config/sources.json).
export const TRADE_SOURCE: Record<Trade, string> = {
  electrical: "tdlr-electrical",
  hvac: "tdlr-hvac",
  plumbing: "tsbpe-rmp",
};

export const SOURCE_TRADE: Record<string, Trade> = {
  "tdlr-electrical": "electrical",
  "tdlr-hvac": "hvac",
  "tsbpe-rmp": "plumbing",
};

// .gov pages where a homeowner can re-check the same license.
export const GOV_URLS: Record<Trade, string> = {
  electrical: "https://www.tdlr.texas.gov/licenseSearch/licfile.asp",
  hvac: "https://www.tdlr.texas.gov/licenseSearch/licfile.asp",
  plumbing: "https://tsbpe.texas.gov/free-licensee-list/",
};

export const GOV_AGENCY: Record<Trade, string> = {
  electrical: "TDLR",
  hvac: "TDLR",
  plumbing: "TSBPE",
};

export interface LookupBusiness {
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  county: string | null;
  /** Business id — the identity ambiguity is judged on, never the name. */
  id: string;
  name: string;
  phone: string | null;
  zip: string | null;
}

export interface LookupMatch {
  business: LookupBusiness;
  /** True when the license was in an earlier state file but is absent
   *  from the latest one loaded (migration 0003; QA F-M4). */
  disappeared_from_source: boolean;
  display_note: string;
  endorsements: string[];
  expiration_date: string | null;
  gov_url: string;
  holder: string | null;
  issue_date: string | null;
  license_number: string;
  license_status: string;
  license_status_source: string;
  license_subtype: string | null;
  license_type: string;
  status_as_of: string;
  trade: Trade;
  verification_level: string;
}

export interface LookupResult {
  ambiguous: boolean;
  found: boolean;
  guidance: string | null;
  matches: LookupMatch[];
  /** Total matches before the per-query cap (== matches.length when uncapped). */
  total_matches: number;
}

/** Raw row shape returned by the SQL in lib/lookup.ts. */
export interface MatchRow {
  address_line1: string | null;
  address_line2: string | null;
  business_id: string;
  business_name: string;
  business_phone: string | null;
  city: string | null;
  county: string | null;
  disappeared_from_source: boolean;
  endorsements: string[] | null;
  expiration_date: string | null;
  holder_name: string | null;
  issue_date: string | null;
  license_number: string;
  license_status: string;
  license_status_source: string;
  license_subtype: string | null;
  license_type: string;
  source_code: string;
  status_as_of: string;
  verification_level: string;
  zip: string | null;
}

export function isTrade(value: string | null | undefined): value is Trade {
  return value === "electrical" || value === "hvac" || value === "plumbing";
}

/** Same normalization as the ETL dedupe key (etl/src/normalize.ts). */
export function normalizeName(value: string | null): string | null {
  if (value === null) return null;
  const out = value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return out === "" ? null : out;
}

/** Escape a value for use inside a LIKE pattern (with ESCAPE '\'). */
export function escapeLike(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

export function displayNote(
  trade: Trade,
  verificationLevel: string,
  statusAsOf: string,
): string {
  const agency = GOV_AGENCY[trade];
  if (verificationLevel === "authority-confirmed") {
    return `License status as reported by ${agency} in the source status field in our copy of the ${agency} license file (loaded ${statusAsOf}; status as of that date). Re-check on the .gov lookup page before hiring.`;
  }
  if (verificationLevel === "inferred") {
    return `License status as reported in our copy of the ${agency} license file (loaded ${statusAsOf}; status inferred as of that date) — inferred from the expiration date, not yet confirmed against a live .gov lookup. A license that has not expired can still be suspended or revoked. Re-check on the .gov lookup page before hiring.`;
  }
  return `License status could not be determined from our copy of the ${agency} license file (loaded ${statusAsOf}; status as of that date). Re-check on the .gov lookup page before hiring.`;
}

/**
 * Three-state verdict label shown on the page, driven by verification_level.
 * The word "Verified" is never used — inferred/unverified must not carry it,
 * and authority-confirmed rows state the evidence instead of a badge.
 */
export function verdictLabel(verificationLevel: string): string {
  if (verificationLevel === "authority-confirmed") {
    return "Authority-confirmed status";
  }
  if (verificationLevel === "inferred") {
    return "Status inferred from expiration date";
  }
  return "Status not confirmed";
}

export function statusLabel(licenseStatus: string): string {
  const labels: Record<string, string> = {
    active: "Active",
    expired: "Expired",
    suspended: "Suspended",
    revoked: "Revoked",
    unknown: "Unknown",
  };
  return labels[licenseStatus] ?? licenseStatus;
}

/** Warning shown on the card when a license disappeared from the source
 *  file (QA F-M4); null when the license is in the latest file loaded. */
export function disappearedWarning(match: {
  disappeared_from_source: boolean;
}): string | null {
  if (!match.disappeared_from_source) return null;
  return "No longer listed in the latest state file we loaded. This record comes from an earlier state file, so re-check it on the .gov lookup page before hiring.";
}

/** Minimum normalized length for a business-name search (QA F-m2): a
 *  1–2 character substring matches tens of thousands of licenses. */
export const MIN_NAME_SEARCH_LENGTH = 3;

/**
 * Guidance when a name search must not run (empty or too short after
 * normalization), or null when it may query the DB. Spaces do not count
 * toward the minimum.
 */
export function nameSearchGuidance(query: string): string | null {
  const norm = normalizeName(query);
  if (norm === null) return "A business name is required.";
  if (norm.replace(/ /g, "").length < MIN_NAME_SEARCH_LENGTH) {
    return `Enter at least ${MIN_NAME_SEARCH_LENGTH} characters of the business name, or look up the exact license number with its trade selected. Very short name searches match too many licenses to be useful.`;
  }
  return null;
}

export function toMatch(row: MatchRow): LookupMatch {
  const trade = SOURCE_TRADE[row.source_code];
  if (!trade) {
    throw new Error(`Unknown data source code: ${row.source_code}`);
  }
  return {
    business: {
      address_line1: row.address_line1,
      address_line2: row.address_line2,
      city: row.city,
      county: row.county,
      id: row.business_id,
      name: row.business_name,
      phone: row.business_phone,
      zip: row.zip,
    },
    disappeared_from_source: row.disappeared_from_source === true,
    display_note: displayNote(trade, row.verification_level, row.status_as_of),
    endorsements: Array.isArray(row.endorsements) ? row.endorsements : [],
    expiration_date: row.expiration_date,
    gov_url: GOV_URLS[trade],
    holder: row.holder_name,
    issue_date: row.issue_date,
    license_number: row.license_number,
    license_status: row.license_status,
    license_status_source: row.license_status_source,
    license_subtype: row.license_subtype,
    license_type: row.license_type,
    status_as_of: row.status_as_of,
    trade,
    verification_level: row.verification_level,
  };
}

export function notFoundGuidance(trade: Trade | null, what: string): string {
  const where =
    trade === null
      ? "the TDLR (electrical / HVAC) or TSBPE (plumbing) lookup pages"
      : `the ${GOV_AGENCY[trade]} lookup page (${GOV_URLS[trade]})`;
  return `No license matching ${what} was found in the House Craft Pros database (Texas TDLR + TSBPE files as of the last load). That does not prove the contractor is unlicensed — check ${where} directly, and try the exact license number or the exact business name as printed on the license.`;
}

/**
 * Assemble a LookupResult from one page of matches plus the true totals
 * (computed over the FULL match set, before the cap — a capped list must
 * not under-report ambiguity or the total).
 */
export function buildResult(input: {
  matches: LookupMatch[];
  totalMatches: number;
  distinctBusinesses: number;
  limit: number;
  query: string;
  trade: Trade | null;
  kind: "license" | "name";
}): LookupResult {
  const { matches, totalMatches, distinctBusinesses, limit, query, trade, kind } =
    input;
  if (totalMatches === 0) {
    const what =
      kind === "license"
        ? `license number ${query}${trade ? ` (${trade})` : ""}`
        : `business name "${query}"`;
    return {
      ambiguous: false,
      found: false,
      guidance: notFoundGuidance(trade, what),
      matches: [],
      total_matches: 0,
    };
  }
  const ambiguous = distinctBusinesses > 1;
  const capped = totalMatches > matches.length;
  let guidance: string | null = null;
  if (ambiguous) {
    const what =
      kind === "license"
        ? `license number ${query}${trade ? ` (${trade})` : ""}`
        : `"${query}"`;
    guidance =
      `${distinctBusinesses} businesses match ${what}` +
      (capped ? ` (showing the first ${limit} of ${totalMatches} licenses)` : "") +
      `. Check the license number, city, or phone to tell them apart — ` +
      `every match is listed below with its own license status.`;
  } else if (capped) {
    guidance = `Showing the first ${limit} of ${totalMatches} matching licenses. Narrow the search with the exact business name or the license number.`;
  }
  return {
    ambiguous,
    found: true,
    guidance,
    matches,
    total_matches: totalMatches,
  };
}

export type VerifyQuery =
  | { kind: "empty" }
  | { kind: "license"; number: string; trade: Trade }
  | { kind: "license-needs-trade"; number: string }
  | { kind: "name"; query: string; trade: Trade | null };

/**
 * Contract §2: a pure number is a license number (trade required);
 * anything else is a business-name search (trade optional).
 */
export function parseVerifyQuery(
  q: string | null | undefined,
  tradeParam: string | null | undefined,
): VerifyQuery {
  const query = (q ?? "").trim();
  if (query === "") return { kind: "empty" };
  const trade = isTrade(tradeParam) ? tradeParam : null;
  if (/^\d+$/.test(query)) {
    if (trade === null) return { kind: "license-needs-trade", number: query };
    return { kind: "license", number: query, trade };
  }
  return { kind: "name", query, trade };
}
