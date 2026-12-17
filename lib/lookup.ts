// Verify data layer for the Next.js app (Sprint 03) — port of
// etl/src/lookup.ts (Sprint 02) from local-psql string SQL to the `pg`
// driver with parameterized queries. The ETL stays separate: nothing here
// imports from etl/, and etl/ imports nothing from here.
//
// Differences from the Sprint 02 original (deliberate, see
// docs/specs/sprint-03/verify-route.md):
// - Parameterized queries ($1, $2, ...) instead of sqlQuote() interpolation.
// - Name search runs ONE query across trades (join data_sources) plus one
//   aggregate query for the true total / distinct-business count, instead
//   of fetching every match and capping in memory.
// - Ambiguous/capped guidance is written for the homeowner reading the
//   page, not for an agent caller.
// - Publication gate (spec v2 §4, QA F-M6) is ON by default (fail
//   closed); only an explicit HCP_DISABLE_PUBLICATION_GATE=1 turns it
//   off for local smoke tests while no record is data-published yet.
// - Phone is withheld when businesses.phone_withheld_for_legal_review is
//   set (QA F-M2, matching db/migrations/0005_rls_views.sql), and
//   disappeared_from_source is selected so the page can mark it (F-M4).
//   SQL fragments live in lib/lookup-sql.ts for unit-testability.
import { getPool } from "./db";
import { FROM_JOIN, MATCH_COLUMNS, publicationGateClause } from "./lookup-sql";
import {
  buildResult,
  escapeLike,
  nameSearchGuidance,
  normalizeName,
  toMatch,
  TRADE_SOURCE,
  TRADES,
  type LookupResult,
  type MatchRow,
  type Trade,
} from "./verify";

interface TotalsRow {
  total_matches: string;
  distinct_businesses: string;
}

async function queryMatches(
  where: string,
  params: unknown[],
  limit: number | null,
): Promise<{ rows: MatchRow[]; totals: TotalsRow }> {
  const pool = getPool();
  const gate = publicationGateClause();
  const totalsResult = await pool.query<TotalsRow>(
    `SELECT count(*)::text AS total_matches,
            count(DISTINCT b.id)::text AS distinct_businesses
     ${FROM_JOIN}
     WHERE ${where}${gate}`,
    params,
  );
  const totals = totalsResult.rows[0];
  if (Number(totals.total_matches) === 0) {
    return { rows: [], totals };
  }
  const limitClause = limit === null ? "" : ` LIMIT $${params.length + 1}`;
  const rowsResult = await pool.query<MatchRow>(
    `SELECT ${MATCH_COLUMNS}
     ${FROM_JOIN}
     WHERE ${where}${gate}
     ORDER BY CASE ds.code
                WHEN 'tdlr-electrical' THEN 0
                WHEN 'tdlr-hvac' THEN 1
                ELSE 2
              END,
              l.license_number, b.name${limitClause}`,
    limit === null ? params : [...params, limit],
  );
  return { rows: rowsResult.rows, totals };
}

/** Look up one license by number within one trade. Exact match (trimmed). */
export async function lookupByLicense(
  trade: Trade,
  licenseNumber: string,
): Promise<LookupResult> {
  const num = licenseNumber.trim();
  if (num === "") {
    return {
      ambiguous: false,
      found: false,
      guidance: "A license number is required.",
      matches: [],
      total_matches: 0,
    };
  }
  const { rows, totals } = await queryMatches(
    "ds.code = $1 AND l.license_number = $2",
    [TRADE_SOURCE[trade], num],
    null,
  );
  return buildResult({
    matches: rows.map(toMatch),
    totalMatches: Number(totals.total_matches),
    distinctBusinesses: Number(totals.distinct_businesses),
    limit: rows.length,
    query: num,
    trade,
    kind: "license",
  });
}

/**
 * Look up by business name, optionally within one trade. Matches on the
 * normalized name (same normalization as the ETL dedupe key). Returns at
 * most `limit` matches with the true total; ambiguous:true when more than
 * one distinct business matches (judged on business id, never name).
 */
export async function lookupByName(
  query: string,
  trade: Trade | null = null,
  limit = 20,
): Promise<LookupResult> {
  const guidance = nameSearchGuidance(query);
  if (guidance !== null) {
    return {
      ambiguous: false,
      found: false,
      guidance,
      matches: [],
      total_matches: 0,
    };
  }
  const norm = normalizeName(query) as string;
  const like = `%${escapeLike(norm)}%`;
  const codes =
    trade === null ? TRADES.map((t) => TRADE_SOURCE[t]) : [TRADE_SOURCE[trade]];
  const { rows, totals } = await queryMatches(
    "b.normalized_name LIKE $1 ESCAPE '\\' AND ds.code = ANY($2)",
    [like, codes],
    limit,
  );
  return buildResult({
    matches: rows.map(toMatch),
    totalMatches: Number(totals.total_matches),
    distinctBusinesses: Number(totals.distinct_businesses),
    limit,
    query,
    trade,
    kind: "name",
  });
}
