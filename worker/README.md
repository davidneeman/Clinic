# The website on Cloudflare

The site runs on Cloudflare's free plan:

| What | Where | Free plan |
|---|---|---|
| Pages, photos, the video | Cloudflare's static files: `dist/`, built from `public/` by `scripts/build-cloudflare.mjs` | Unlimited, and they don't count toward the Worker's daily limit |
| `/api/*`: free times, bookings, messages, the admin panel | The Worker: `worker/index.js` | 100,000 requests a day |
| The home and booking pages, with David's texts, photos and notices in them; the photos he uploads (`/media/*`) | The Worker (`worker/content.js`) | Counted in the 100,000 a day: a visit is a few requests |
| The photos David uploads in the admin panel | Workers KV, a store named `clinic-media` (the `MEDIA` binding) | 1 GB; 100,000 reads and 1,000 writes a day |
| The data: bookings, closed days, opening hours, messages, David's clients | Cloudflare D1, a database named `clinic` (tables in `migrations/`) | 5 GB; 5 million rows read and 100,000 written a day |
| Signing in to the admin panel | Face ID, Touch ID or a fingerprint (passkeys, `worker/passkeys.js`), no password. A person is added with a one-time link | Free |
| Payment at booking | Grow's own secure page (`worker/grow.js`): card details never reach the site | Grow's fees only |
| The iPhone calendar | iCloud, over CalDAV (`worker/calendar.js`) | Free |
| David's appointment message to clients, on WhatsApp | Meta's WhatsApp Cloud API (`worker/whatsapp.js`), from a business number | Meta's price per message (about 2 agorot in Israel), no monthly fee |

`BOOKING_MODE` in `wrangler.jsonc` decides how bookings work:

- `"transfer"` (now): bookings are made on the site, and the client pays by Bit or PayBox to David's phone (058-434-4047): one session (350 ₪), the 4-session card (1,200 ₪, this session included), a first treatment with a deposit (100 ₪ now, the rest at the session), or a session from a card they already have (nothing to pay). While there's a deposit, the booking page checks the number as it's typed (and the server again on saving): a number not in **לקוחות** can only book a first treatment, and a number in it can book any way but that. So the page does tell whoever types a number whether it's in his client list; the check is limited like the forms (5 a minute per visitor). The same check says whether the number has sessions left on a card (yes or no, never how many): only then is **יש לי כרטיסייה** offered, and chosen for them; the server refuses a session from a card without one. Bookings still waiting count: each from the card takes a session, each new card waiting adds its other 3. No emails go out yet, so the confirmation has **שמירת פרטי התור**: the booking's details to the client's own WhatsApp, notes or a message to themselves (or copied). The confirmation shows the number, the amount and the booking number to write in the transfer's note, and, once David sets his own Bit and PayBox links in the admin panel (below), buttons that open the app straight to him: the client types in the amount and pastes the booking number, which the button copies. (Neither app lets a link to a private account fill in the amount; a payment page with the amount set and no approval by hand is what Grow's "pay" mode below does.) The time is held until David approves it under **פגישות** (or the appointment time passes); approving adds the client to **לקוחות**, adds the card's other 3 sessions or takes one, and puts the booking in his calendar. The site can't see Bit or PayBox payments itself, so approving is by hand. Cancelling a confirmed session that came off a card (or a new card's first one) puts it back on the card. The messages to clients wait, written and ready, at the top of **פגישות** under **הודעות לשליחה** when they're due: David's own appointment message once he approves a booking, a reminder the day before (unless his message only went then), and a message once he cancels (with the session back on the card, if it went back, and a link to book again). One tap opens WhatsApp to the client with the message written, and he presses send; or he copies it. Either marks it sent, so it isn't asked again (`worker/outbox.js`; kept in the `settings` table, so the database needed no change). They're in the language the client booked in. Nothing is sent by itself unless WhatsApp is connected (below): David chose to send them himself. Messages still go to WhatsApp.
- `"whatsapp"`: like the first version of the site. A booking request or a message opens WhatsApp, and nothing is stored. The free times come from the opening hours, minus the days closed in the admin panel (and, once connected, minus his calendar).
- `"pay"`: what David chose. The client books and pays in full on the site, and messages still go to WhatsApp. See "Payment at booking" below.
- `"online"`: bookings and messages are taken and stored on the site without payment.

## What's ready, and what's still missing

Ready now:
- Everything the site does today, on Cloudflare.
- The admin panel, with Face ID sign-in and David's client list (below).
- Security headers on every page and file, and limits per visitor.
- Encrypted only: a page asked for over plain `http://` moves to `https://`, and the API refuses plain http (allowed on `localhost`, for development).
- The database.
- Payment at booking through Grow, tested against a stand-in for Grow's API.
- The iCloud calendar, tested against a real CalDAV server (Radicale).
- David's appointment message on WhatsApp, sent by itself when a booking is confirmed, tested against a stand-in for Meta's API.

Still missing:
- **David goes through the setup guide** (**מדריך הגדרה**, at the top of the admin panel; it offers itself the first time): the days and hours he works, how long before a session it can still be booked (0 until he answers), days off coming up, and his clients from before the site. While there's a deposit, anyone not in the client list books a "first treatment" (the deposit now, the rest at the session) and anyone in it books any other way, so his clients from before the site belong in it.
- **An app-specific password** for his iCloud calendar (below). Until it's set, the booking page doesn't see his other appointments: only the opening hours and the days he closes in the panel.
- **A privacy notice** on the site (how clients' details are used): the drafts need David's OK.

When he wants them (the site works without):
- **The domain** (the one his father has).
- **His PayBox link**, for a PayBox button (the panel's **האתר** tab).
- **Grow**, for paying the exact amount online, approved by itself (below). Grow requires the terms and privacy policy first.
- **WhatsApp sent by itself** (below). For now David sends the messages himself, from **הודעות לשליחה**.
- **Emails** to him and to clients: they need the domain.

## Setting it up

You'll need David's Cloudflare account. Cloudflare's dashboard is renamed now and then, so a menu may have a slightly different name.

1. **The account.** Open a Cloudflare account, with an email that can stay with the clinic, and turn on two-step login. Later you can invite David under **Manage account → Members**.
2. **On your computer**, in this folder:
   ```sh
   npm install
   npx wrangler login        # sign in as yourself, then choose David's account
   ```
3. **The database.** Done: `clinic`, made with `npx wrangler d1 create clinic --jurisdiction eu`, so the data stays inside the EU (Israel's rules on sending personal data abroad allow EU countries). Its `database_id` is in `wrangler.jsonc`, and its tables were made with `npx wrangler d1 migrations apply clinic --remote`. Run that again whenever a new file appears in `migrations/`.
4. **The photo store.** Done: `clinic-media`, made with `npx wrangler kv namespace create clinic-media`. Its id is in `wrangler.jsonc` (`MEDIA`). It holds only the photos David uploads for the site (no personal data).
5. **Deploys: Cloudflare builds the site from GitHub** (Workers Builds), so every push to the branch goes live by itself, with no token needed anywhere else:
   - Go to **Workers & Pages → Create → Import a repository** and connect GitHub.
   - Pick this repository, name the Worker `clinic` (it must match `name` in `wrangler.jsonc`), and keep the deploy command `npx wrangler deploy`.
   - Set the production branch to the branch the site is on.

   The site is then at `https://clinic.davidneeman.workers.dev`. Deploying from a computer with `npm run cf:deploy` works too. It doesn't work from a cloud session whose network proxy adds the Cloudflare token to every request: uploading the site's files needs a short-lived upload pass instead, which the proxy replaces.
6. **The admin panel's sign-in: Face ID.** Nothing to set up. Each person signs in with a passkey: Face ID or Touch ID on an iPhone, iPad or Mac, a fingerprint on Android. The passkey stays on the phone (on Apple devices it also syncs through iCloud Keychain); the site keeps only its public half, so there's no password to steal or forget.
   - **The first person** gets a one-time link from the database:
     ```sh
     npm run admin:invite -- https://clinic.davidneeman.workers.dev "דוד" 24
     ```
     It prints the link. Open it on the phone, write a name, confirm with Face ID, and the panel opens.
   - **Everyone after that:** in the panel, **מנהלים → יצירת קישור**, then send the link (WhatsApp or copy). Each link works once, within 48 hours. The same tab shows who can sign in, and removing someone stops their sign-in at once.
   - **On a computer:** click the sign-in button, choose the phone, and scan the code with it (Bluetooth on in both). Right after, the panel offers to save the sign-in on that computer (Windows Hello or Touch ID). It's added to the same person, as a second device; **מנהלים** shows how many devices each person has. Saving is allowed only in the 15 minutes after signing in, so a session alone can't add a device later.
   - A signed-in session lasts 12 hours, in a cookie scripts can't read. Signing in is limited to a few tries a minute per visitor.
   - A passkey works only on the address it was made on. After the site moves to its domain (step 6), make a new first link for the new address with the command above.

   **The client list** (**לקוחות**) fills itself: each confirmed booking adds its client, found by phone number, or joins an existing one. David can add clients by hand, or many at once (**הוספת כמה לקוחות יחד**: a pasted list, a contacts file from his phone (.vcf) or a table (.csv); numbers already in the list are left as they are), keep private notes, count the sessions left on a 4-session card, and see each client's bookings. **מחיקת הלקוח** removes a client and erases their name and details from past bookings too.

   **Optional: Cloudflare Access** as a second way in, with a one-time code sent by email. In **Zero Trust**, add the One-time PIN login method and a self-hosted application for the paths `admin` and `api/admin`, allowing David's email. Then set `ACCESS_TEAM_DOMAIN` (`https://<team name>.cloudflareaccess.com`), `ACCESS_AUD` (the application's AUD tag) and `ADMIN_EMAILS` with `npx wrangler secret put`. The Worker checks Access's token on every admin request: its signature, that it's for this application, that it hasn't expired, and that the email is in `ADMIN_EMAILS`.
7. **The domain** (question 18).
   1. Cloudflare doesn't sell `.co.il` addresses: buy it from an Israeli registrar, in David's name. A `.com` can be bought on Cloudflare itself.
   2. In Cloudflare, add the domain to David's account (**Add a site**, Free plan). At the registrar, switch its nameservers to the two that Cloudflare shows.
   3. Under **Workers & Pages → clinic → Settings → Domains & Routes → Add → Custom domain**, add the address, and `www.` too.
   4. Set `siteUrl` in `config/site.json` to `https://<domain>/` (today it's `https://clinic.davidneeman.workers.dev/`, the main site). Link previews, the canonical address, search results and the old GitHub Pages address (below) all use it.
   5. Make a new first sign-in link for the new address (step 5). If Cloudflare Access is used, move its application there too.
   6. Run `npm run build:pages` and push: the old GitHub Pages address then sends visitors to the new one.
8. **Extra protection, also free:**
   - Under **Security → WAF → Rate limiting rules**, add one rule: when the URI path starts with `/api/`, at most 60 requests in 10 seconds per IP, otherwise block. Floods are stopped before they reach the Worker or its daily limit.
   - **Backups:** D1 keeps a restorable history of the database (Time Travel), with nothing to set up. `npx wrangler d1 export clinic --remote --output <file>` writes a full copy, which contains clients' personal details. Keep such a copy encrypted, and never in this repository.

## Payment at booking (Grow)

How it works:
1. The client chooses a time and fills in their details (Grow asks for a full name and an Israeli mobile number).
2. The time is held for 20 minutes, and the client goes to Grow's secure page to pay. Card details never reach this site.
3. Grow's server tells the Worker (`/api/payments/grow/notify`). That notice isn't signed, so the Worker asks Grow itself (`getPaymentProcessInfo`, with its own identifiers) whether this payment is paid, and for the full price. Only then is the booking confirmed. The Worker then tells Grow the notice arrived (`approveTransaction`).
4. Back on the site, the client sees "confirming your payment", then the booking.

If the client cancels on Grow's page, the time is freed at once. Every 10 minutes (`triggers` in `wrangler.jsonc`), the Worker also:
- asks Grow about payments it didn't report;
- releases holds that ran out;
- retries bookings that didn't reach the calendar.

A payment that arrives after its hold ran out still counts if the time is free. If someone else took the time meanwhile, the log says to refund it in Grow.

To turn it on:
1. David opens a Grow account in his name (grow.business): ID, bank account confirmation and business certificate go only to Grow. Grow gives identifiers for its test environment.
2. ```sh
   npx wrangler secret put GROW_USER_ID
   npx wrangler secret put GROW_PAGE_CODE
   npx wrangler secret put GROW_API_KEY   # only if Grow gives one
   ```
   Then set `BOOKING_MODE` to `"pay"` in `wrangler.jsonc` and deploy. `GROW_ENV` stays `"sandbox"`.
3. Test with Grow's test card `4580458045804580`. Bit, Apple Pay and Google Pay have no test environment: with them, test payments are real.
4. Ask Grow (support@grow.business) for the production review. Grow checks the site has:
   - a real domain;
   - a details page before payment (it does);
   - the phone and address (they're there);
   - a checkbox agreeing to the terms with a link to them (it shows in pay mode);
   - the terms linked from the home page. They must cover how the service is given, liability, age 18 or over, cancellation and privacy.

   The terms page is the part still to add, after David approves the draft.
5. With the production identifiers: update the two secrets, and set `GROW_ENV` to `"production"`.

Before real payments go live, add Cloudflare Turnstile (a free check that a person, not a bot, is booking) to the booking form. It needs keys from the Cloudflare account. Without it, someone could start many bookings without paying, to hold times. Each hold already ends after 20 minutes, and each visitor can send only 5 bookings a minute.

Refunds are done in Grow's dashboard (cancelling up to 24 hours before is free). Cancelling in the admin panel frees the time but doesn't refund.

## The site editor (the admin panel's "האתר" tab)

David changes the site himself, from his phone:
- **Notices** at the top of every page: an update, something new, or something important (for example "the clinic is closed until …"). Each shows from a time until a time (or until he turns it off), and can also close the booking calendar on chosen days: those days show in **זמינות** as closed by the notice, and open again when the notice is paused or deleted. Visitors can close an update or a piece of news; an important notice stays. At most three show at once, the important ones first.
- **The texts**: the headline, each section's title (also its name in the menu), the paragraphs, the quote, the notes before a session. A paragraph he empties disappears from the site.
- **The treatments**: each one's name, description and photo, and **the prices** (a session, the card and how many sessions it has, and the deposit for a first treatment: 0 takes that choice off the booking page; no more than a session). The prices are the ones the booking page shows and asks to transfer by Bit or PayBox.
- **His Bit and PayBox links** (under the prices): with a link here, the booking confirmation has a button that opens that app straight to him. In Bit, it's the link of his personal code for receiving money; in PayBox, the link to his payment page in PayBox for business. Only a full `https://` link is kept, and **בדיקת הקישור** opens it, to check it opens the app. The site comes with his Bit link (`config/site.json` → `payLinks`, from his Bit QR code): what he saves here replaces it (taking it off too), and **חזרה למקור** brings it back.
- **The photos**: the one in the arch (the site's own, or his), the "about" photo and its description, and the gallery – its order, descriptions, and photos to replace, remove or add (up to 24).

A photo he picks is framed on the phone in the shape it has on the site (the arch shows its window lines), then uploaded in the three sizes the site uses, as a new JPEG: the location and camera details in the phone's file don't go with it, and the server strips any that would. Uploads nothing uses are deleted after two weeks (time enough to save a draft that has one).

His changes are kept in D1 (`settings` → `content`, and the `notices` table) and are on the site at once: the Worker puts them into the home and booking pages as they're served (with the same security headers), and `/api/config` gives the booking page his names and prices. The old GitHub Pages address (`docs/`, from `npm run build:pages`) no longer has a copy of the site: it sends visitors to the same place on the main site (an old link to the booking page opens the booking page).

## The iPhone calendar (iCloud)

- Anything in his calendars blocks that time on the booking page, with the usual break around it. An all-day event shown as busy (a vacation) closes the day; events shown as free, or cancelled, block nothing. Only the times are used; titles and details are never kept.
- Each confirmed booking is added to a calendar named "קליניקה" (`CALENDAR_NAME`), made the first time. If his account won't make it, create it once on the iPhone (Calendar → Calendars → Add Calendar).
- If iCloud doesn't answer, the booking page shows the times from the opening hours, as before.

To connect it, David makes an app-specific password: account.apple.com → Sign-In and Security → App-Specific Passwords → "+" → name it "Website". It opens the calendar only, and he can revoke it at any time. Enter it together with him, never over WhatsApp:
```sh
npx wrangler secret put ICLOUD_USER           # his Apple ID email
npx wrangler secret put ICLOUD_APP_PASSWORD   # the password Apple shows, once
```

## The appointment message on WhatsApp

When a booking is confirmed (David approves the payment under **פגישות**, or Grow confirms it), the client gets David's appointment message on WhatsApp by itself, in the language they booked in. The admin panel says it went out. If it couldn't go (the message isn't approved by Meta yet, or Meta didn't answer), the panel offers the same message to send by hand, as before. It goes once per booking, and nothing else is sent by itself: the cancel message and the reminders stay one tap away in the panel.

It goes through Meta's WhatsApp Cloud API (`worker/whatsapp.js`): Meta charges per message (a "utility" message, about 2 agorot in Israel), with no monthly fee. The words are kept at Meta, as a message template; the site sends only the first name, the day, the date and the time.

**The number.** A number connected to the API can't be on the WhatsApp app at the same time. So either:
- **A second number** just for these messages (a SIM or eSIM that can get one SMS or call, and isn't on WhatsApp). His 058-434-4047 stays as it is. Replies to the second number don't reach his phone, so the message gets a button that opens a chat with his own number (step 4).
- **His own number**, after deleting its WhatsApp account: he then can't use the WhatsApp app on it.

Steps, with David, on a computer:
1. developers.facebook.com → **My Apps → Create app** → use case **Connect with customers through WhatsApp** → his business portfolio (or a new one, in his name).
2. **WhatsApp → API Setup → Add phone number**: the name clients see (Meta reviews it), the category, then the code by SMS or call.
3. **WhatsApp Manager → Payment settings**: a card, for the messages.
4. **WhatsApp Manager → Message templates → Create template**: category **Utility**, name `appointment_confirmed`, language **Hebrew**, and this text exactly:
   ```
   היי {{1}},
   בעזרת השם ניפגש ביום {{2}} ה-{{3}} בשעה {{4}}
   בקליניקה ברחוב דרויאנוב 5 תל אביב (בית כלל) קומה 7.
   יש להגיע אל הטיפול בבגדים נוחים ומאווררים ועל בטן ריקה כשעה לפני הטיפול.
   ניפגש✨✨✨
   ```
   Samples: נועה, רביעי, 25.11, 09:00. With a second number, add a **Visit website** button: "הודעה לדוד", `https://wa.me/972584344047`. Then **Add language → English**, with the same name:
   ```
   Hi {{1}},
   God willing, see you on {{2}} {{3}} at {{4}}
   at the clinic, 5 Druyanov St., Tel Aviv (Beit Klal), 7th floor.
   Please come to the treatment in comfortable, airy clothes and on an empty stomach for about an hour before the treatment.
   See you✨✨✨
   ```
   Samples: Dana, Wednesday, 25 November, 09:00 (and the button: "Message David"). Meta reviews each language, usually within minutes to hours.
5. **Business settings → Users → System users → Add** (an admin) → **Assign assets**: the app, and the WhatsApp account with full control → **Generate token**: the app, never expires, with `whatsapp_business_messaging` and `whatsapp_business_management`. Meta shows it once.
6. The two secrets, entered together with him (never over WhatsApp):
   ```sh
   npx wrangler secret put WHATSAPP_TOKEN      # the token from step 5
   npx wrangler secret put WHATSAPP_PHONE_ID   # API Setup → "Phone number ID" (digits)
   ```
7. Try it: book a session with your own number, and approve it in the panel.

Until Meta verifies his business, the number can message up to 250 people a day. (For tests on this machine, `WHATSAPP_API_BASE` points the Worker at a stand-in for Meta's API.)

## Settings

| Name | Kind | What |
|---|---|---|
| `BOOKING_MODE` | `vars` in `wrangler.jsonc` | `transfer`, `whatsapp`, `pay` or `online` (see above) |
| `GROW_ENV` | `vars` | `sandbox` (Grow's test environment) or `production` |
| `CALENDAR_NAME` | `vars` | The calendar bookings go into (default "קליניקה") |
| `ACCESS_TEAM_DOMAIN` | secret, optional | `https://<team name>.cloudflareaccess.com` (only with Cloudflare Access) |
| `ACCESS_AUD` | secret, optional | The Access application's AUD tag |
| `ADMIN_EMAILS` | secret, optional | Who may sign in through Access, with a comma between addresses |
| `GROW_USER_ID`, `GROW_PAGE_CODE` | secrets | Grow's identifiers for the account (and `GROW_API_KEY` if Grow gives one) |
| `ICLOUD_USER`, `ICLOUD_APP_PASSWORD` | secrets | His Apple ID email and the app-specific password |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` | secrets | The WhatsApp system user's token and the sending number's ID |

Secrets are set only with `npx wrangler secret put` (or in the dashboard). Never put them in this repository, in WhatsApp or in an email. Deploys never change them.

## Working on it locally

```sh
cp .dev.vars.example .dev.vars   # local settings; git ignores .dev.vars
npm run cf:dev                   # http://localhost:8787, with a local database
npm test                         # includes test/worker.test.js
```

The local database lives in `.wrangler/`, which git ignores. To sign in to the local admin panel, run `npm run admin:invite -- http://localhost:8787` and open the link (use `localhost`, not `127.0.0.1`: passkeys need a name). `test/admin.test.js` shows how passkeys are checked.
