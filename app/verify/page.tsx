import type { Metadata } from "next";
import { headers } from "next/headers";
import { lookupByLicense, lookupByName } from "../../lib/lookup";
import {
  checkRateLimit,
  rateLimitKey,
  recordLookup,
} from "../../lib/rate-limit";
import {
  disappearedWarning,
  GOV_AGENCY,
  nameSearchGuidance,
  GOV_URLS,
  parseVerifyQuery,
  statusLabel,
  TRADE_LABELS,
  TRADES,
  verdictLabel,
  type LookupMatch,
  type LookupResult,
  type Trade,
} from "../../lib/verify";

// Results depend on the query string and live DB state — always SSR.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Verify a Texas contractor license — House Craft Pros",
  description:
    "Enter a business name or license number to see the license status from the TDLR or TSBPE state file, then re-check it on the .gov lookup page.",
};

function SearchForm({ q, trade }: { q: string; trade: string }) {
  return (
    <form className="verify-form" method="get" action="/verify/">
      <label>
        Business name or license number
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="e.g. Smith Plumbing LLC or 17000"
          required
        />
      </label>
      <label>
        Trade
        <select name="trade" defaultValue={trade}>
          <option value="">All trades (name search)</option>
          {TRADES.map((t) => (
            <option key={t} value={t}>
              {TRADE_LABELS[t]}
            </option>
          ))}
        </select>
      </label>
      <button type="submit">Look up license</button>
    </form>
  );
}

function addressLine(match: LookupMatch): string {
  const b = match.business;
  const parts = [
    b.address_line1,
    b.address_line2,
    b.city,
    b.zip,
    b.county ? `${b.county} County` : null,
  ].filter((p): p is string => Boolean(p));
  return parts.length > 0
    ? parts.join(", ")
    : "DATA REQUIRED (not listed in the state file)";
}

function MatchCard({ match }: { match: LookupMatch }) {
  const b = match.business;
  const danger =
    match.license_status === "expired" ||
    match.license_status === "suspended" ||
    match.license_status === "revoked";
  return (
    <article className="match">
      <h3>{b.name}</h3>
      <p>
        <span
          className={`verdict verdict-${match.verification_level === "authority-confirmed" ? "authority" : match.verification_level}`}
        >
          {verdictLabel(match.verification_level)}
        </span>
      </p>
      {danger ? (
        <p className={`status-${match.license_status}`}>
          {statusLabel(match.license_status)}
          {match.license_status === "expired" && match.expiration_date
            ? ` — expired on ${match.expiration_date}`
            : ""}
        </p>
      ) : null}
      {disappearedWarning(match) ? (
        <p className="disappeared-warning">{disappearedWarning(match)}</p>
      ) : null}
      <dl>
        <dt>License number</dt>
        <dd>{match.license_number}</dd>
        <dt>License type</dt>
        <dd>
          {match.license_type}
          {match.license_subtype ? ` (${match.license_subtype})` : ""}
        </dd>
        <dt>Trade</dt>
        <dd>{TRADE_LABELS[match.trade]}</dd>
        <dt>License status</dt>
        <dd>
          {statusLabel(match.license_status)} ({match.license_status}) —
          verification level: {match.verification_level}, status as of{" "}
          {match.status_as_of}
        </dd>
        <dt>Expiration date</dt>
        <dd>{match.expiration_date ?? "DATA REQUIRED"}</dd>
        <dt>Issue date</dt>
        <dd>{match.issue_date ?? "DATA REQUIRED"}</dd>
        <dt>License holder</dt>
        <dd>{match.holder ?? "DATA REQUIRED"}</dd>
        {match.endorsements.length > 0 ? (
          <>
            <dt>Endorsements</dt>
            <dd>{match.endorsements.join(", ")}</dd>
          </>
        ) : null}
        <dt>Phone</dt>
        <dd>{b.phone ?? "DATA REQUIRED (not listed in the state file)"}</dd>
        <dt>Address / county</dt>
        <dd>{addressLine(match)}</dd>
      </dl>
      <p className="display-note">{match.display_note}</p>
      <p>
        <a href={match.gov_url} rel="noopener noreferrer">
          Re-check this license on the {GOV_AGENCY[match.trade]} .gov lookup
          page
        </a>
      </p>
    </article>
  );
}

function GovLinks({ trade }: { trade: Trade | null }) {
  if (trade !== null) {
    return (
      <p>
        <a href={GOV_URLS[trade]} rel="noopener noreferrer">
          Check the {GOV_AGENCY[trade]} .gov lookup page directly
        </a>
      </p>
    );
  }
  return (
    <p>
      <a href={GOV_URLS.electrical} rel="noopener noreferrer">
        TDLR .gov lookup (electrical / HVAC)
      </a>{" "}
      ·{" "}
      <a href={GOV_URLS.plumbing} rel="noopener noreferrer">
        TSBPE .gov lookup (plumbing)
      </a>
    </p>
  );
}

export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; trade?: string }>;
}) {
  const params = await searchParams;
  const q = params.q ?? "";
  const tradeParam = params.trade ?? "";
  const parsed = parseVerifyQuery(q, tradeParam);

  let result: LookupResult | null = null;
  let notice: string | null = null;

  if (parsed.kind === "license-needs-trade") {
    notice =
      "A license number lookup needs a trade: pick Electrical, HVAC, or Plumbing, because the same number can exist in more than one trade.";
  } else if (
    parsed.kind === "name" &&
    nameSearchGuidance(parsed.query) !== null
  ) {
    // Too-short name search: guidance only, no DB query (QA F-m2).
    notice = nameSearchGuidance(parsed.query);
  } else if (parsed.kind !== "empty") {
    // Local stand-in rate limit (in-memory; see lib/rate-limit.ts).
    // X-Forwarded-For is honored only behind an explicitly configured
    // trusted proxy (HCP_TRUST_PROXY=1) — QA F-M5.
    const headerList = await headers();
    const key = rateLimitKey(headerList.get("x-forwarded-for"));
    const decision = checkRateLimit(key);
    if (!decision.allowed) {
      notice =
        "Too many lookups in a short time. Wait a few minutes and try again, or check the license on the .gov lookup page linked below.";
    } else {
      try {
        result =
          parsed.kind === "license"
            ? await lookupByLicense(parsed.trade, parsed.number)
            : await lookupByName(parsed.query, parsed.trade, 20);
        recordLookup();
      } catch (error) {
        console.error(
          "verify lookup failed:",
          error instanceof Error ? error.message : "unknown error",
        );
        notice =
          "The license lookup is temporarily unavailable (DATA REQUIRED — the state-record database did not answer). Check the license on the .gov lookup page linked below.";
      }
    }
  }

  const resultTrade: Trade | null =
    parsed.kind === "license" || parsed.kind === "name" ? parsed.trade : null;

  return (
    <section>
      <h1>Verify a Texas contractor license</h1>
      <p>
        Search the TDLR (electrical / HVAC) and TSBPE (plumbing) state
        records by business name or license number. Every result shows the
        license status, the date our copy of the state file was loaded,
        and a link to re-check the same license on the .gov lookup page.
      </p>
      <SearchForm q={q} trade={tradeParam} />

      {parsed.kind === "empty" ? (
        <p>
          A license number search needs the trade selected. A business name
          search can cover all three trades. Expired licenses are shown as
          expired — never hidden as &ldquo;not found&rdquo;.
        </p>
      ) : null}

      {notice ? (
        <>
          <p className="guidance">{notice}</p>
          <GovLinks trade={resultTrade} />
        </>
      ) : null}

      {result ? (
        <>
          <h2>
            {result.found
              ? `${result.total_matches} matching license${result.total_matches === 1 ? "" : "s"}`
              : "No matching license found"}
          </h2>
          {result.guidance ? <p className="guidance">{result.guidance}</p> : null}
          {!result.found ? <GovLinks trade={resultTrade} /> : null}
          {result.matches.map((match) => (
            <MatchCard
              key={`${match.trade}-${match.license_number}-${match.business.id}`}
              match={match}
            />
          ))}
        </>
      ) : null}
    </section>
  );
}
