export default function HomePage() {
  return (
    <section>
      <h1>Check a Texas contractor&rsquo;s license against state records</h1>
      <p>
        Enter a business name or a license number. You get the license
        number, its status and expiration date from the TDLR or TSBPE state
        file, and a link to re-check the same license on the .gov lookup
        page — before you hire, not after.
      </p>
      <p>
        <a className="cta" href="/verify/">
          Verify a license
        </a>
      </p>
      <h2>What the result tells you</h2>
      <ul>
        <li>
          The exact license number, type, and trade (electrical, HVAC, or
          plumbing) as listed in the state file.
        </li>
        <li>
          The license status — active, expired, suspended, or revoked — and
          how that status was determined: reported by the state agency, or
          inferred from the expiration date.
        </li>
        <li>
          The date the state file was dated, so you can see how current the
          record is.
        </li>
      </ul>
      <p>
        A license that has not expired can still be suspended or revoked.
        That is why every result links to the official .gov lookup page for
        a final check.
      </p>
    </section>
  );
}
