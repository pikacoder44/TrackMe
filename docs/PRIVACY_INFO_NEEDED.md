# What the privacy policy still needs from you

Seven values at the top of [src/app/privacy/page.tsx](../src/app/privacy/page.tsx). Nothing in the repository says what
they are, so none was filled in. Replace the whole bracketed text, brackets included.

| # | Constant | What to give | Where to find it | Note |
|---|---|---|---|---|
| 1 | `OPERATOR` | The legal name of the person or company that runs TrackMe and is responsible for the data | Company registration | If you are not a company, your own legal name. It becomes public |
| 2 | `ADDRESS` | A postal address for privacy requests | Registration or office | Becomes public. The store may also show it for a trader account |
| 3 | `CONTACT` | An email address that someone reads | Your mail provider | Use a role address such as a privacy inbox, and test it receives mail |
| 4 | `REGION` | The country or region where data is stored | Supabase > Project settings > General (region). Vercel > Project > Settings > Functions (region) | Name both if they differ. Backups may be elsewhere: check Supabase's terms |
| 5 | `RESPONSE_TIME` | How fast you answer copy, correction and deletion requests, for example "30 days" | Your decision; legal advice | A promise you must keep. Some laws set a maximum |
| 6 | `BACKUPS` | How long database backups are kept | Supabase > Database > Backups (depends on the plan) | Include your own dumps if you keep them |
| 7 | `EFFECTIVE` | The date the policy starts to apply | The day you deploy it | |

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
