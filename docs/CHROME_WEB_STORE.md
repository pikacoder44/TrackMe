# Chrome Web Store listing

Text for the store dashboard, checked against the code of extension 1.2.0. Do not say it records less than this.

## Listing

**Name:** TrackMe Extension (from `manifest.json`, 17 of 75 characters)

**Category:** Productivity > Workflow & Planning (confirm). **Language:** English.

**Summary** (from `manifest.json`, 115 of 132 characters): Records website names, page titles and active or idle status during a TrackMe work
shift, for team managers to see.

**Description:**

> TrackMe records work activity in Google Chrome for teams that use TrackMe. You need a TrackMe account on a team.
>
> While you are clocked in and not on a break, the extension records:
> - the app or website name and host name of your current tab
> - the title of the page or window you have open
> - whether you are active or idle, and the time
>
> This covers every site you open in the browser during a shift, including personal ones. Managers of your team can see
> this activity in TrackMe, and a productivity percentage worked out from it.
>
> It does not record what you type, screenshots, page contents or full page addresses. It records nothing before you
> agree and connect. It checks your shift about every 30 seconds, so recording can continue briefly after a break starts
> or you clock out, and for longer while the browser is offline. TrackMe discards those entries when they arrive.
>
> You clock in and out on the TrackMe website. The extension follows that shift, keeps activity while you are offline and
> sends it later, and tells you when a scheduled shift is about to end or has ended.

**Single purpose:** Record the browser activity of a team member during their TrackMe work shift and send it to their
team's TrackMe workspace.

**Privacy policy:** `https://track-me-wine.vercel.app/privacy`

## Permission reasons

| Permission | Reason |
|---|---|
| `tabs` | Reads the title and address of the current tab, and notices tab switches, to record activity during a work shift. Only the title, the host name and an app name made from the host name are sent. |
| Host access `<all_urls>` | Activity is recorded on any site used during a shift, so access is not limited to a list of sites. It also lets the extension reach a TrackMe server at another address set in its settings. One script is added, to TrackMe's own pages only (see `scripting`). No page content is read. |
| `storage` | Keeps the sign-in, account and shift status, the last activity, and entries waiting to be sent. |
| `idle` | Tells active from idle (5 minutes without input, or a locked screen). |
| `alarms` | Wakes the extension every 30 seconds to check the shift, record activity and send waiting entries. |
| `identity` | Opens the TrackMe sign-in window ("Connect to TrackMe"). It does not use the person's Google account. |
| `scripting` | Adds the connection script to TrackMe tabs that were already open at install or update. That script, also declared for the TrackMe site in the manifest, only passes messages between the TrackMe page and the extension. |
| `notifications` | Two messages only: the shift ends in 5 minutes, and the shift has ended. |

Remote code: **No**. All scripts are in the package.

## Permissions

`activeTab` was removed on 2026-12-23: no code used it, and `tabs` with host access already covers what it grants.

`<all_urls>` is **kept**. Evidence so far:

- A scratch copy without any host permission passed all 10 real Chromium extension tests against a **local** server.
- The hosted server answered CORS preflights from a `chrome-extension://` origin with that origin, on the health, status,
  sync, current-shift, refresh and both connect routes. Preflights only: no account was used and nothing was written.
- Not proven: sign-in, tracking and upload on the hosted server without the permission. That writes real data and needs
  the new app deployed. Until someone does it with a test account, keep the permission.

`tabs` alone already makes Chrome warn "Read your browsing history", which is what TrackMe does.

## Test instructions for the reviewer

Fill in and paste into the dashboard's test instructions. Use a test team, never real staff.

> 1. Open https://track-me-wine.vercel.app and sign in as: [TEST MEMBER USERNAME] / [PASSWORD]
> 2. Press Clock In.
> 3. Reload the TrackMe page, read the notice and press Agree and turn on tracking. The extension connects by itself.
> 4. Visit any website. After about 30 seconds the popup shows it under Current activity.
> 5. Press Clock Out on the website. Recording stops within about 30 seconds.

## Images

In `release/store-assets/` (not committed). The workspace and people in them are invented sample data entered into a
local copy of TrackMe; the screens are the real application and extension. The two promo tiles are brand artwork made
from the extension icon, not screen captures. Do not present the sample figures (hours, productivity) as real results.

| File | Size | Use |
|---|---|---|
| `01-manager-overview.png` | 1280x800 | Screenshot 1 |
| `02-extension-popup.png` | 1280x800 | Screenshot 2. Two real popup captures side by side under a heading |
| `03-manager-app-usage.png` | 1280x800 | Screenshot 3 |
| `04-member-shift.png` | 1280x800 | Screenshot 4 |
| `05-connect-consent.png` | 1280x800 | Screenshot 5 |
| `promo-small-440x280.png` | 440x280 | Small promo tile |
| `promo-marquee-1400x560.png` | 1400x560 | Marquee tile (optional) |
| `extra-*.png`, `raw-popup-*.png` | various | Spares and originals |

The store icon is `icons/icon128.png` in the package. It fills the whole square; Chrome suggests 96x96 artwork with 16 px
clear space around it. The extension icon also differs from the website's icon. Neither blocks submission.

## Data use

| Category | Declare | Why |
|---|---|---|
| Personally identifiable information | Yes | Name, email, username |
| Authentication information | Yes | TrackMe sign-in tokens (never a password) |
| Web history | Yes | Host names, page titles and times during a shift |
| User activity | Yes | Active or idle status. No clicks, mouse positions or keystrokes |
| Location | **Owner to decide** (see below) | No position is requested. The server uses the network address |
| Website content | No | No page text, images or files are read. The title is declared under Web history, which the store defines to include page titles |
| Health, financial, personal communications | No | Not collected on purpose, but a page title can show such details |

## Location: evidence and decision

What the code does:

- The extension asks for no location and reads no address itself. It has no `geolocation` permission.
- The server reads the caller's network address when the extension connects (`extension/pair/exchange`,
  `extension/authorize/token`), and on the website at sign-in, registration and Team Code checks
  (`src/lib/rate-limit.ts`, `ipCheck`). Status checks, shift checks and activity upload are limited per account, not by
  address.
- Stored: `<scope>:ip:` plus the first 128 bits of SHA-256 of the address, with a counter, in `rate_limits`. Rows more
  than a day old are cleared during later attempts.
- **The hash is not anonymous.** It has no secret, and every IPv4 address can be tried, so the address can be recovered
  from it.
- The hosting providers may log addresses. The privacy policy says both things.
- No place, region or position is ever derived from an address, and no screen shows one.

What the store says: the Location box is labelled, as far as we know, "region, IP address, GPS coordinates, or information
about things near the user's device". We could not fetch an official definition on 2026-12-23: the dashboard help page
and the User Data FAQ do not define it. Read the label in the dashboard before deciding.

| Choice | For | Against |
|---|---|---|
| **Tick Location** (recommended) | The label names IP address; the server does process and briefly store it in a recoverable form | The listing shows "Location", which may suggest GPS tracking to staff |
| Leave unticked | Used only to stop repeated attempts, never to locate anyone | A reviewer can see it as under-declaring, and the store treats that as a policy violation |

If ticked, say in the description or privacy policy that the address is only used to limit repeated attempts (the policy
already does).

## Trader declaration

Checked on 2026-12-24 against Google's
[trader FAQ](https://developer.chrome.com/docs/webstore/program-policies/trader-verification-faq) and
[trader disclosure](https://developer.chrome.com/docs/webstore/program-policies/trader-disclosure).

- Trader means acting for your trade, business, craft or profession. An individual can be one. Google calls this a legal
  question for the publisher.
- A trader gives a legal name, address and phone number, and they are shown publicly on the listing. The phone number
  must receive SMS. Google may ask for identification documents.
- Google publishes no address format. So whether `Ward #13, Muzaffargarh, Pakistan` (no house or street number, no
  postal code) passes is **not known** until it is submitted. Use exactly what your identity or payments documents show,
  and do not add details that are not on them.

## Needs your confirmation

- [ ] **Location:** tick it or not (see above).
- [ ] **Personal communications, health, financial:** left unticked because nothing of these is collected on purpose. A page
      title can still contain them. Confirm you accept that reading.
- [ ] Certification: data is not sold or transferred to third parties outside the approved uses.
- [ ] Certification: data is not used or transferred for purposes unrelated to the single purpose.
- [ ] Certification: data is not used or transferred to determine creditworthiness or for lending.
- [ ] Trader or non-trader declaration for the developer account (see [Trader declaration](#trader-declaration)).
- [ ] Visibility (public, unlisted or private) and countries.

The three certifications match the code; only you can make them for the business. The privacy policy link gives 404 until
the new app is deployed.
