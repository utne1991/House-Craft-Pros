// Pure SQL fragments for the Verify data layer (Sprint 03 QA fixes).
// No DB, no Next.js imports — kept separate from lib/lookup.ts so unit
// tests can assert the exact SQL shape without a database (F-M2/F-M4/F-M6).

export const MATCH_COLUMNS = `
  l.license_number, l.license_type, l.license_subtype,
  l.expiration_date::text AS expiration_date,
  l.issue_date::text AS issue_date,
  l.license_status, l.verification_level, l.license_status_source,
  l.status_as_of::text AS status_as_of,
  l.disappeared_from_source,
  l.endorsements,
  ds.code AS source_code,
  b.name AS business_name,
  CASE WHEN b.phone_withheld_for_legal_review THEN NULL ELSE b.phone END
    AS business_phone,
  b.id AS business_id,
  b.address_line1, b.address_line2, b.city, b.county, b.zip,
  h.full_name AS holder_name
`;

export const FROM_JOIN = `
  FROM licenses l
  JOIN data_sources ds ON ds.id = l.source_id
  JOIN businesses b ON b.id = l.business_id
  LEFT JOIN license_holders h ON h.id = l.holder_id
`;

/**
 * Publication gate (spec v2 §4, QA F-M6): ON by default — fail closed.
 * Only an explicit local opt-out (HCP_DISABLE_PUBLICATION_GATE=1 or
 * =true) turns it off, e.g. for local smoke tests while no record is
 * data-published yet. Any other value, or the variable being unset,
 * keeps the gate enforced. Static fragment chosen by a boolean env
 * flag — never user input.
 */
export function publicationGateEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const disabled = env.HCP_DISABLE_PUBLICATION_GATE;
  return disabled !== "1" && disabled !== "true";
}

export function publicationGateClause(
  env: Record<string, string | undefined> = process.env,
): string {
  return publicationGateEnabled(env)
    ? " AND l.data_published_at IS NOT NULL AND b.data_published_at IS NOT NULL"
    : "";
}
