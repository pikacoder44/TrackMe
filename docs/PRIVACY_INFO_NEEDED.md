# What the privacy policy still needs

## Pending value

One value at the top of [src/app/privacy/page.tsx](../src/app/privacy/page.tsx): `EFFECTIVE`, the date the new policy
first goes live. Replace the whole bracketed text on the day you deploy. Do not change it on later redeploys unless the
policy changes.

## Server location (in the policy)

The policy says the database is in Singapore (`ap-southeast-1`) and that Vercel application processing may occur in the
United States (Washington, D.C.). The owner confirmed both regions. On 2026-12-24 the live site's `x-vercel-id` response header showed server functions in region `iad1`
(Washington, D.C.). Update the policy if either region changes.

## Confirmed by the owner on 2026-12-24

The owner approved publishing the name and this partial contact location. Nothing more is to be added to it.

- Operator: Syed Muhammad Hashir Ali, an individual based in Pakistan.
- Public contact address: Ward #13, Muzaffargarh, Pakistan.
- Privacy contact: pikaop125@gmail.com. Check that it receives mail.
- Requests answered within 30 days.
- Supabase Free plan: no scheduled backups. No retention period is promised.
- Database region: Singapore (`ap-southeast-1`).

## Check before publishing (legal, not settled here)

- [ ] **Address.** It is a partial location, with no house or street number and no postal code. Some laws or the store may
      ask for a full postal address. See [CHROME_WEB_STORE.md](CHROME_WEB_STORE.md#trader-declaration).

Also confirm with whoever checks the text (these are not placeholders):

- [ ] Supabase and Vercel are the only companies that process the data. Add an email provider if you send mail through
      one of your own.
- [ ] You have agreed their data processing terms.
- [ ] The statements "we do not sell personal data, use it for advertising, or use it to decide creditworthiness" are true
      for your business.
- [ ] The policy has no statement about legal basis, transfers between countries, the right to complain to an authority,
      or children. Whether these are required depends on where you and your users are.
- [ ] Employers are responsible for telling staff they are monitored. Decide whether you need terms that say so.

After editing: `npm test -- privacy` and look at `/privacy` once. To check nothing is left:
`grep -n '"\[' src/app/privacy/page.tsx` prints nothing.
