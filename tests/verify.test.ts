// Unit tests for the pure Verify logic (no DB needed).
// Run: npm test  (node --test tests/, Node 24 type stripping)
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildResult,
  disappearedWarning,
  displayNote,
  escapeLike,
  nameSearchGuidance,
  normalizeName,
  parseVerifyQuery,
  statusLabel,
  toMatch,
  verdictLabel,
  type LookupMatch,
  type MatchRow,
} from "../lib/verify.ts";
import {
  MATCH_COLUMNS,
  publicationGateClause,
  publicationGateEnabled,
} from "../lib/lookup-sql.ts";
import {
  checkRateLimit,
  lookupCount,
  rateLimitKey,
  recordLookup,
  resetRateLimitState,
} from "../lib/rate-limit.ts";

function row(overrides: Partial<MatchRow> = {}): MatchRow {
  return {
    address_line1: null,
    address_line2: null,
    business_id: "biz-1",
    business_name: "EXAMPLE ELECTRIC LLC",
    business_phone: null,
    city: null,
    county: "TRAVIS",
    disappeared_from_source: false,
    endorsements: [],
    expiration_date: "2027-01-31",
    holder_name: null,
    issue_date: "2020-01-15",
    license_number: "17000",
    license_status: "active",
    license_status_source: "expiration_date",
    license_subtype: null,
    license_type: "Electrical Contractor",
    source_code: "tdlr-electrical",
    status_as_of: "2026-11-24",
    verification_level: "inferred",
    zip: null,
    ...overrides,
  };
}

function match(overrides: Partial<MatchRow> = {}): LookupMatch {
  return toMatch(row(overrides));
}

test("verdict labels: three states, never the word Verified", () => {
  assert.equal(verdictLabel("authority-confirmed"), "Authority-confirmed status");
  assert.equal(
    verdictLabel("inferred"),
    "Status inferred from expiration date",
  );
  assert.equal(verdictLabel("unverified"), "Status not confirmed");
  for (const level of ["authority-confirmed", "inferred", "unverified", "bogus"]) {
    assert.ok(!verdictLabel(level).toLowerCase().includes("verified"), level);
  }
});

test("display_note: authority-confirmed cites agency + load date, never file date (F-M1)", () => {
  const note = displayNote("plumbing", "authority-confirmed", "2026-12-14");
  assert.equal(
    note,
    "License status as reported by TSBPE in the source status field in our copy of the TSBPE license file (loaded 2026-12-14; status as of that date). Re-check on the .gov lookup page before hiring.",
  );
  assert.ok(!note.toLowerCase().includes("verified"));
});

test("display_note: inferred says loaded date + inferred, unconfirmed, suspension caveat (F-M1)", () => {
  const note = displayNote("electrical", "inferred", "2026-12-14");
  assert.equal(
    note,
    "License status as reported in our copy of the TDLR license file (loaded 2026-12-14; status inferred as of that date) — inferred from the expiration date, not yet confirmed against a live .gov lookup. A license that has not expired can still be suspended or revoked. Re-check on the .gov lookup page before hiring.",
  );
  assert.doesNotMatch(note, /file dated/);
});

test("display_note: unverified does not claim a status or a file date (F-M1)", () => {
  const note = displayNote("hvac", "unverified", "2026-12-14");
  assert.match(note, /could not be determined/);
  assert.match(note, /our copy of the TDLR license file \(loaded 2026-12-14/);
  assert.doesNotMatch(note, /file dated/);
});

test("toMatch keeps status and verification level separate, maps trade/gov_url", () => {
  const m = match();
  assert.equal(m.license_status, "active");
  assert.equal(m.verification_level, "inferred");
  assert.equal(m.trade, "electrical");
  assert.match(m.gov_url, /tdlr\.texas\.gov/);
  assert.equal(m.business.id, "biz-1");
  const rmp = match({
    source_code: "tsbpe-rmp",
    license_status_source: "source_field",
    verification_level: "authority-confirmed",
  });
  assert.equal(rmp.trade, "plumbing");
  assert.match(rmp.gov_url, /tsbpe\.texas\.gov/);
});

test("expired is a found result with Expired label, never not-found", () => {
  const expired = match({
    license_status: "expired",
    expiration_date: "2020-05-01",
  });
  const result = buildResult({
    matches: [expired],
    totalMatches: 1,
    distinctBusinesses: 1,
    limit: 20,
    query: "17019",
    trade: "electrical",
    kind: "license",
  });
  assert.equal(result.found, true);
  assert.equal(result.matches[0].license_status, "expired");
  assert.equal(statusLabel("expired"), "Expired");
});

test("not found: honest guidance, does not prove unlicensed, links .gov", () => {
  const result = buildResult({
    matches: [],
    totalMatches: 0,
    distinctBusinesses: 0,
    limit: 20,
    query: "99999",
    trade: "electrical",
    kind: "license",
  });
  assert.equal(result.found, false);
  assert.equal(result.total_matches, 0);
  assert.match(result.guidance ?? "", /does not prove the contractor is unlicensed/);
  assert.match(result.guidance ?? "", /tdlr\.texas\.gov/);
});

test("ambiguous: judged on business id, all matches + disambiguation guidance", () => {
  const a = match({ business_id: "biz-1", license_number: "1" });
  const b = match({ business_id: "biz-2", license_number: "2" });
  const result = buildResult({
    matches: [a, b],
    totalMatches: 2,
    distinctBusinesses: 2,
    limit: 20,
    query: "TDINDUSTRIES INC",
    trade: null,
    kind: "name",
  });
  assert.equal(result.ambiguous, true);
  assert.equal(result.matches.length, 2);
  assert.match(result.guidance ?? "", /2 businesses match/);
  assert.match(result.guidance ?? "", /license number, city, or phone/);
});

test("same business, many licenses: not ambiguous", () => {
  const result = buildResult({
    matches: [match({ license_number: "1" }), match({ license_number: "2" })],
    totalMatches: 2,
    distinctBusinesses: 1,
    limit: 20,
    query: "EXAMPLE",
    trade: null,
    kind: "name",
  });
  assert.equal(result.ambiguous, false);
  assert.equal(result.guidance, null);
});

test("cap: total_matches is the true total and guidance notes the cap", () => {
  const page = Array.from({ length: 20 }, (_, i) =>
    match({ business_id: `biz-${i}`, license_number: String(i) }),
  );
  const result = buildResult({
    matches: page,
    totalMatches: 137,
    distinctBusinesses: 90,
    limit: 20,
    query: "ELECTRIC",
    trade: null,
    kind: "name",
  });
  assert.equal(result.matches.length, 20);
  assert.equal(result.total_matches, 137);
  assert.equal(result.ambiguous, true);
  assert.match(result.guidance ?? "", /first 20 of 137/);
});

test("cap without ambiguity still gets guidance", () => {
  const page = Array.from({ length: 20 }, (_, i) =>
    match({ license_number: String(i) }),
  );
  const result = buildResult({
    matches: page,
    totalMatches: 25,
    distinctBusinesses: 1,
    limit: 20,
    query: "EXAMPLE",
    trade: "electrical",
    kind: "name",
  });
  assert.equal(result.ambiguous, false);
  assert.match(result.guidance ?? "", /first 20 of 25/);
});

test("parseVerifyQuery: number needs trade, name trade optional", () => {
  assert.deepEqual(parseVerifyQuery("", null), { kind: "empty" });
  assert.deepEqual(parseVerifyQuery(" 17000 ", "electrical"), {
    kind: "license",
    number: "17000",
    trade: "electrical",
  });
  assert.deepEqual(parseVerifyQuery("17000", null), {
    kind: "license-needs-trade",
    number: "17000",
  });
  assert.deepEqual(parseVerifyQuery("17000", "bogus"), {
    kind: "license-needs-trade",
    number: "17000",
  });
  assert.deepEqual(parseVerifyQuery("Smith Plumbing", null), {
    kind: "name",
    query: "Smith Plumbing",
    trade: null,
  });
  assert.deepEqual(parseVerifyQuery("Smith 123 LLC", "plumbing"), {
    kind: "name",
    query: "Smith 123 LLC",
    trade: "plumbing",
  });
});

test("normalizeName matches ETL normalization; escapeLike escapes wildcards", () => {
  assert.equal(normalizeName("TDIndustries, Inc."), "tdindustries inc");
  assert.equal(normalizeName("  A--B  "), "a b");
  assert.equal(normalizeName("!!!"), null);
  assert.equal(escapeLike("100%_x\\y"), "100\\%\\_x\\\\y");
});

test("rate limit: allows up to limit, then blocks, window resets", () => {
  resetRateLimitState();
  const t0 = 1_000_000;
  assert.equal(checkRateLimit("k", t0, 3, 60_000).allowed, true);
  assert.equal(checkRateLimit("k", t0 + 1, 3, 60_000).allowed, true);
  assert.equal(checkRateLimit("k", t0 + 2, 3, 60_000).allowed, true);
  assert.equal(checkRateLimit("k", t0 + 3, 3, 60_000).allowed, false);
  assert.equal(checkRateLimit("other", t0 + 3, 3, 60_000).allowed, true);
  assert.equal(checkRateLimit("k", t0 + 60_001, 3, 60_000).allowed, true);
});

test("lookup counter counts only", () => {
  resetRateLimitState();
  assert.equal(lookupCount(), 0);
  recordLookup();
  recordLookup();
  assert.equal(lookupCount(), 2);
});

test("disappeared: warning only when flag is set (F-M4)", () => {
  const gone = match({ disappeared_from_source: true });
  assert.equal(gone.disappeared_from_source, true);
  assert.match(
    disappearedWarning(gone) ?? "",
    /No longer listed in the latest state file we loaded/,
  );
  const present = match({ disappeared_from_source: false });
  assert.equal(present.disappeared_from_source, false);
  assert.equal(disappearedWarning(present), null);
});

test("SQL shape: phone withheld by legal-review flag, disappeared selected (F-M2/F-M4)", () => {
  assert.match(
    MATCH_COLUMNS,
    /CASE WHEN b\.phone_withheld_for_legal_review THEN NULL ELSE b\.phone END\s+AS business_phone/,
  );
  assert.doesNotMatch(MATCH_COLUMNS, /b\.phone AS business_phone/);
  assert.match(MATCH_COLUMNS, /l\.disappeared_from_source/);
});

test("publication gate: on by default, explicit local opt-out only (F-M6)", () => {
  assert.equal(publicationGateEnabled({}), true);
  assert.equal(
    publicationGateEnabled({ HCP_DISABLE_PUBLICATION_GATE: "0" }),
    true,
  );
  assert.equal(
    publicationGateEnabled({ HCP_DISABLE_PUBLICATION_GATE: "yes" }),
    true,
  );
  assert.equal(
    publicationGateEnabled({ HCP_DISABLE_PUBLICATION_GATE: "1" }),
    false,
  );
  assert.equal(
    publicationGateEnabled({ HCP_DISABLE_PUBLICATION_GATE: "true" }),
    false,
  );
  assert.match(publicationGateClause({}), /l\.data_published_at IS NOT NULL/);
  assert.match(publicationGateClause({}), /b\.data_published_at IS NOT NULL/);
  assert.equal(
    publicationGateClause({ HCP_DISABLE_PUBLICATION_GATE: "1" }),
    "",
  );
});

test("rate-limit key: X-Forwarded-For ignored without trusted proxy (F-M5)", () => {
  assert.equal(rateLimitKey("203.0.113.9", {}), "local");
  assert.equal(rateLimitKey("203.0.113.9", { HCP_TRUST_PROXY: "0" }), "local");
  assert.equal(rateLimitKey(null, {}), "local");
  assert.equal(
    rateLimitKey("203.0.113.9, 198.51.100.2", { HCP_TRUST_PROXY: "1" }),
    "203.0.113.9",
  );
  assert.equal(rateLimitKey(null, { HCP_TRUST_PROXY: "1" }), "local");
  assert.equal(rateLimitKey("  ", { HCP_TRUST_PROXY: "1" }), "local");
});

test("name search: minimum 3 normalized characters (F-m2)", () => {
  assert.match(nameSearchGuidance("") ?? "", /business name is required/);
  assert.match(nameSearchGuidance("a") ?? "", /at least 3 characters/);
  assert.match(nameSearchGuidance("ab") ?? "", /at least 3 characters/);
  assert.match(nameSearchGuidance("a b") ?? "", /at least 3 characters/);
  assert.match(nameSearchGuidance("A--B") ?? "", /at least 3 characters/);
  assert.equal(nameSearchGuidance("abc"), null);
  assert.equal(nameSearchGuidance("TDINDUSTRIES INC"), null);
});

test("license-number lookup across businesses is ambiguous too (F-m3)", () => {
  const a = match({ business_id: "biz-1", license_number: "17000" });
  const b = match({ business_id: "biz-2", license_number: "17000" });
  const result = buildResult({
    matches: [a, b],
    totalMatches: 2,
    distinctBusinesses: 2,
    limit: 2,
    query: "17000",
    trade: "electrical",
    kind: "license",
  });
  assert.equal(result.ambiguous, true);
  assert.match(
    result.guidance ?? "",
    /2 businesses match license number 17000 \(electrical\)/,
  );
  assert.match(result.guidance ?? "", /license number, city, or phone/);
});
