# Obedien consent management

MatrixIQ records, checks and withdraws consent through NANTA's Obedien account. Every part is off until its variables are set. Other organizations on the platform are not affected.

| Where in MatrixIQ | What happens | Obedien feature |
|---|---|---|
| `/request-demo` | The Obedien consent form is shown inside our form. Our server vouches for the visitor as `UNVERIFIED`, because the email is only typed. If Obedien can't be reached, our own checkbox appears and that consent is recorded through the API instead. | Web collector, server-confirmed |
| Careers application form | The ticked consent box is recorded with the exact text shown. Applications sent by a company website are not recorded: that site shows its own wording. | Connected app: record a consent |
| Festival greetings, approved pitch emails | Each client is checked just before sending. Only a clear yes is mailed. If Obedien can't be reached, a festival send pauses and continues at the next sweep that day; a pitch is not sent. Employees are not checked. | Connected app: decisions |
| Unsubscribe link in emails | Our opt-out list stops the mail at once, and the withdrawal is reported to Obedien. | Connected app: withdrawals |
| `/api/integrations/obedien/webhook` | Marketing withdrawn or expired: added to the opt-out list. Contact: Sales managers and the lead's owner are told to stop. Recruitment: HR managers are told. | Processor |

Not built: **automatic data deletion** (`erasure.execute`). Deleting a person across leads, projects, quotations and invoices needs a decision on what must be kept by law. Handle deletion tasks in Obedien by hand, and don't give the API key that permission.

## Set up

1. **Database.** Run migration `20270111100000-consent-records.js` (`npm run db:migrate`) before setting any key.
2. **Publish in Obedien** the privacy notice, the purposes (contact, marketing, recruitment) and a consent flow for the website with contact and marketing. Mark contact as **required for the service**: without it a visitor could send the form having agreed only to marketing.
3. **Web collector → Issue publishable key.** Pick that flow and add the origin `https://matrix-iq.nantatech.com` (and `http://localhost:3000` for a test key). Leave **Use the email the visitor types in the form** off; the key then shows "Unactive", which is expected. Check that the script address and `integrity` in the embed code match `OBEDIEN_COLLECTOR_SRC` and `OBEDIEN_COLLECTOR_INTEGRITY`.
4. **Connected apps → Connect app**, named so people recognise it (they see the name). Tick only: Record consents, Record withdrawals, Check if data may be used, Confirm website visitors.
5. **Processors → Register processor** with the URL `https://matrix-iq.nantatech.com/api/integrations/obedien/webhook`. Select withdrawn, expired and renewed; "granted" is optional.
6. **Set the variables** (`.env.example` explains each), rebuild and restart. The Content-Security-Policy is fixed at build time and must allow the consent form.
7. In Obedien, use **Send test** on the processor. It should answer 200.

**Before setting `OBEDIEN_MARKETING_PURPOSE`:** from then on, a client with no marketing consent in Obedien gets no festival greeting. Import existing consents into Obedien first, or expect the next greeting to reach very few clients.

When a purpose gets a new version in Obedien, update the number in its variable, and the text if it changed (`CONTACT_CONSENT_TEXT` in `lib/landingContent.ts`, `APPLICATION_CONSENT_TEXT` in `lib/hiring/publicFormat.ts`). Obedien refuses the old version.

## Running it

- **Refused or waiting reports** show in Platform → System health. Reports are retried for about a week. The retry timer is off with `APP_ENV=development`.
- **Failed webhook deliveries and open obligations** are watched in Obedien. MatrixIQ confirms marketing withdrawals itself only when `OBEDIEN_PROCESSOR_ID` is set, and Obedien must have enabled acknowledgements first. The contact and recruitment ones are always confirmed by a person.
- **Rotating keys.** Signing secret: set `OBEDIEN_WEBHOOK_SECRET=new,old`, then remove the old one. API key: replace it in Obedien with an overlap, change the variable, restart. Publishable key: the old one works for 24 hours; change the variable and restart.

Code: `lib/obedien/`, `components/landing/ConsentCollector.tsx`. Tests: `tests/unit/obedien.test.ts`, `tests/unit/festivalConsent.test.ts`.
