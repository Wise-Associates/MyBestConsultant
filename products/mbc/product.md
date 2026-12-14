# Product sheet: MyBestConsultant (MBC)

## The product

MyBestConsultant (https://www.mybestconsultant.fr) is a platform for recruiting IT consultants and answering calls
for tenders, published by Wise Associates (Paris).

**For candidates** (IT freelancers, consultants, permanent-contract profiles):
- mission and job offers;
- application with a CV;
- AI interview with "Alex";
- recommendations.

**For recruiters** (IT services firms (ESN), consultancies, HR and purchasing departments):
- job posting;
- AI matching of CVs;
- screening;
- AI interviews;
- MBC Search (profile search);
- "CV format cabinet" (firm-format CV);
- automatic reading of calls for tenders received by e-mail.

**MBC Agency**: recruitment consultancy that supports companies.

**Plans**:
- Free trial;
- Essentiel, €99 incl. VAT per month;
- Pro, €199 incl. VAT per month;
- custom offer on quotation.

Details: https://www.mybestconsultant.fr/abonnement. Never quote any other price or promotion.

## Features (for the competitive analysis)

What MBC does, feature by feature: the filter the `competitive-analysis` agent uses to find competitors that do the
same business. Read on 2026-12-09 on the public site (home page and `/abonnement`) and in the MBC repository's
decision records (`docs/adr/`). **Source "site"**: may be quoted publicly. **Source "app"**: for the analysis only;
not quoted publicly until it appears on the site.

| # | Feature | What it does | For whom | Plan | Source |
|---|---|---|---|---|---|
| 1 | Job-ad import | Reads a need in PDF, Word, Excel, PowerPoint, CSV or text; AI extracts and structures the ad | Recruiter | All | site |
| 2 | AI job-ad writing | Writes a complete ad in one click | Recruiter | All | site |
| 3 | AI matching and scoring | Matches offers with the CVs of the MBC base and of the recruiter's own talent pool; criteria and weights per offer; one final score | Recruiter | Essentiel, Pro | site; app ADR 0036, 0049, 0061, 0065 |
| 4 | CV screening and scorecard | Scores each CV received on an ad, with a summary and a recommendation | Recruiter | Essentiel, Pro | site |
| 5 | AI virtual interview ("Alex") | Voice interview led by AI; questions entered, imported or adjusted by AI; invitations sent to candidates | Recruiter, candidate | Pro | site; app ADR 0035, 0053 to 0055 |
| 6 | Automatic selection of the best profiles | End-to-end AI recruitment: screening, then interview, then shortlist | Recruiter | Pro | site (`/abonnement`) |
| 7 | CV database (CVthèque) | Advanced filters, saved searches, skill equivalences, ideal-profile alerts, AI matches for new candidates | Recruiter | All | site; app ADR 0045 to 0047, 0057 |
| 8 | MBC Search | AI profile search in conversation: several queries, profile evaluation, tracking and comparison | Recruiter | to confirm | app ADR 0018, 0032, 0037 to 0042 |
| 9 | CV format cabinet | Exports a candidate's CV in the firm's own template | ESN, consultancy | to confirm | app ADR 0009, 0010, 0016, 0024 |
| 10 | Calls for tenders | Reads the calls for tenders received by e-mail, scores them on their original text, publishes them anonymised | ESN, consultancy | to confirm | app ADR 0003 to 0006, 0013, 0059, 0060 |
| 11 | Recruitment pipeline and dashboard | Customisable, auditable funnel; tracking dashboard | Recruiter | All | site |
| 12 | Multi-network posting | Posts the offers on social networks with the recruiter's avatar and universe | Recruiter | to confirm | site; app ADR 0015, 0064 |
| 13 | Employer-brand page | A page in the recruiter's brand | Recruiter | to confirm | site |
| 14 | Direct WhatsApp contact | Writes to a candidate in one click | Recruiter | to confirm | site |
| 15 | Help desk | Support tickets inside the platform | All | All | site |
| 16 | Candidate side | Missions and jobs, application with a CV, AI interview, recommendations | Consultant, candidate | Free | product sheet |
| 17 | MBC Agency | Recruitment consultancy that supports companies (a service, not software) | Company | Quotation | site |

**Core business** (what a direct competitor must also do): features 3, 4, 5 and 8, for IT services firms (ESN),
consultancies and IT recruiters, in France and internationally (market confirmed by the operator on 2026-12-09).

**Not our business**: field or retail hiring, general HR software without AI matching, payroll and administration
of independents, calls for tenders outside IT.

**Figures and testimonials of the home page** (« 48h », « 92% », « -70% », « 3x » and the three quotes): their
source is not known. **Never reuse them** until the operator confirms where they come from.

## Niche (for the researcher agent)

Recruiting IT consultants and freelancers in France; missions and daily rates (TJM); IT services firms (ESN) and
consultancies; public and private calls for tenders; AI in recruitment.

## Audiences

| Audience | What interests them | Networks |
|---|---|---|
| Consultants and candidates | Missions, daily rates, application tips, AI interview | Instagram, TikTok, Facebook, YouTube |
| Recruiters, ESN, consultancies | Saving time, sourcing, calls for tenders, market figures | LinkedIn (David's profile), YouTube |

## Authorised accounts

Only these accounts may be used with this product sheet. Each line gets its name and `accountId` once the account is
connected to the Wise MCP server (shown by `get_product_context`); until then the network is not used. The same list
is set in the server's product settings, which the server enforces: both must match.

| Network | Account | Through | Note |
|---|---|---|---|
| LinkedIn | not connected yet (David's profile) | Wise MCP server | Publishing only: comments are readable only on organisation pages, and LinkedIn messages not at all |
| Facebook | Page Facebook My Best Consultant (`6b191b7e2459bed25801f472`) | Wise MCP server | Job offers are already published there automatically by MBC (Zernio): do not republish them |
| Instagram | not connected yet: professional account to obtain | Wise MCP server | |
| TikTok | not connected yet: account to create | Wise MCP server | No TikTok messages for accounts registered in Europe |
| YouTube | not connected yet: channel to create | Wise MCP server | Shorts; no messages |

**The MBC LinkedIn page and the X account** are not authorised for these agents. Job offers go out there
automatically from MBC. Do not publish there with these agents.

## Who says « oui »

Two steps, both required (decided by David on 2026-12-11; replaces the decision of 2026-12-08):

1. **In the conversation**: the operator running the agent (Nambi, or David when he tests the agents) gives an
   explicit « oui » on the final version.
2. **On the server**: the Wise MCP server sends the validation link to the mailbox **contact@wise-associates.fr**
   (approver « Wise Associates (contact) » in the server's product settings). The person who opens that mailbox
   validates on the link.

Nothing is published, sent or answered before both.

## Brand guidelines

**Tone:**
- in French, with « vous »;
- precise and sober, without empty jargon.
- No promise of a job or of a result (« trouvez une mission en 48 h » is forbidden).

**Colours and font:**
- anthracite `#2C2C2E` and orange `#F97316`, on a white background;
- no other dominant colour (« pas trop de couleurs, épuré »);
- no gradient and no glass effect.

**Logo**: `products/mbc/logo.png` (copy of `MyBestConsultant/public/logo.png`), bottom right of the videos, discreet.

**Subtitles**: white on an anthracite band, important word in orange.

**Emojis**: 2 at most per caption, never in the first line.

**Words to avoid**:
- « révolutionnaire »;
- « magique »;
- « 100 % garanti »;
- any comparison naming a competitor.

## Video formats

Every video is made by the agents, **without filming anyone**: David does not record videos (decision of 2026-12-07).

1. **Figure or tip** (20 to 45 s): a market figure with its source, or a tip, on animated brand screens, with the
   voice-over (no face, no avatar).
2. **Demonstration** (30 to 60 s): an MBC screen **with fictitious data** (AI interview, matching, MBC Search,
   CV format cabinet), voice-over.
3. **Job of the week** (15 to 30 s): an offer published on https://www.mybestconsultant.fr/jobs, without the client's
   name.

## Market figures

Two sources, always cited with their period ("over the last 30 days"):
- **MBC's statistics pages**, copied by the person who launches the agent. Aggregated figures only.
  - CV Thèque → Statistiques: occupations, skills, trends.
  - Calls-for-tenders statistics: offers received, daily rates, technologies.
- **Public studies** that the agent finds itself: barometers of freelancing, IT employment and public procurement
  (digital-industry trade bodies, platforms, public bodies).
  - Each figure is recorded with the study, its publisher, its date and its link.
  - A study older than 18 months is flagged as old.

No figure without its source.

## Competitors

### Closely followed (video analysis every week)

Approved on 2026-12-07 by the operator, after the first monthly review (`log/mbc/competitors/2026-12-monthly-review.md`).
The operator copies their captions and views by hand.

| # | Account | Where to copy | Why |
|---|---|---|---|
| 1 | Turnover-IT | LinkedIn page, YouTube | The closest competitor, same buyers (ESN recruiters); one short video per AI feature, MBC's "demonstration" format |
| 2 | Free-Work | TikTok or Instagram, YouTube | Same group, consultant side, in French; question hooks; MBC's consultant audience |
| 3 | Malt | LinkedIn page | Freelance market leader in France; demo of its AI agent search, MBC Search's territory |

**Replacement**: if Malt does not post every week on LinkedIn (checked on the first copy), LeHibou replaces it.
**Format inspiration only** (not analysed weekly): freelancermap International's YouTube Shorts, one tip per video,
in English, a model for the "figure or tip" format (one idea per video).

### Watch (news every week, full review every month)

**List checked on the web on 2026-12-07 and approved by the operator the same day (first monthly review).** The
agent repeats the check at each monthly review. It flags those that disappear, are bought or change business, and
proposes new entrants.

**Direct competitors**: same audience or same function as MBC, present in France.

| Competitor | Country | Overlap with MBC | Site |
|---|---|---|---|
| Free-Work and Turnover-IT | France | The closest: IT missions and jobs for candidates; for ESN and consultancies, CV database, AI scoring, natural-language search, skills files, AI agent « Téo » (2026-12-04) | free-work.com, turnover-it.com |
| Collective.work | France | "Sherlock", AI sourcing agent (like MBC Search), for ESN and consultancies; €95 per seat per month billed yearly | collective.work |
| Boond (BoondManager) | France | Management software for ESN and consultancies; AI matching and skills files (like the CV format cabinet) | boondmanager.com |
| Neylia | France | AI suite for ESN: skills files from a CV, CV analysis against a need, profile matching (like the CV format cabinet and the matching) | neylia.com |
| Maki People | France | AI voice and video interviews (like the AI interview) | makipeople.com |
| Malt | France, Europe | Freelance market leader, generalist; AI agent search | malt.fr |
| Crème de la Crème, LeHibou, Comet | France | IT freelancers for large accounts, sold as a service, without subscription (Comet: low priority, little visible activity) | cremedelacreme.io, lehibou.com, comet.co |
| TestGorilla | Europe | AI interviews, self-serve, French site | testgorilla.com |
| Juicebox | US (London office) | AI profile sourcing, price close to MBC Search | juicebox.ai |

**Indirect competitors**: to follow, but without strong overlap or without presence in France.

| Competitor | Country | Why indirect | Site |
|---|---|---|---|
| Freelance.com | France | Consultants sold as a service to large accounts, growing into finance; no software for ESN | freelance.com |
| Hitechpros | France | Platform where ESN and freelancers find IT missions of large accounts, by subscription: same buyers, no AI recruitment | hitechpros.com |
| Taleez, Beetween | France | General recruitment software (AI scoring, video interviews), not specific to ESN | taleez.com, beetween.com |
| Doubletrade, Tengo | France | Monitoring of and answers to public calls for tenders (Tengo with AI), without recruitment | doubletrade.com, tengo.cc |
| HireVue, Braintrust (AIR) | International | AI interviews for large companies; no French offer or customer found | hirevue.com, usebraintrust.com |
| hireEZ, SeekOut | International | AI profile sourcing for large companies; no French offer or customer found | hireez.com, seekout.com |
| Bullhorn | International (French site) | Software for staffing and recruitment agencies, with AI sourcing and pre-screening | bullhorn.com/fr |
| Teamtailor | Sweden | Recruitment and employer-brand software; AI natural-language search since 2026-11-26 | teamtailor.com |
| Toptal, Upwork | International | Freelancers, on commission or as a service, without an offer specific to France | toptal.com, upwork.com |
| freelancermap | Germany | IT missions by subscription (Business €59 per month), model close to MBC, without AI or presence in France | freelancermap.com |

**To check at the next monthly review**: Noota Talent (France, AI sourcing and voice pre-screening; last dated
launch 2026-03-24, older than 6 months).

**Removed from the list:**
- **Flatchr** (2026-12-07): field hiring (retail, automotive, hospitality), not IT.
- **Andela**: mostly sells AI training to large accounts since 2026.
- **Marchés Online**: mostly construction and public procurement in general.
- **Hiway**: mostly administrative management for independents.

**Sources allowed for the watch:**
- competitors' sites, blogs, pricing pages, "what's new" pages and press releases;
- press and specialised sites (fundraising, acquisitions, closures);
- public ad libraries: Meta Ad Library, LinkedIn Ad Library, Google Ads Transparency Center;
- public YouTube channels.

Competitors' posts and follower counts on LinkedIn, Instagram and TikTok are **copied by hand** by the operator, about
15 minutes per week.

**Forbidden**: automated reading of these networks, a fake account, trying a competitor's product under a false
identity, and any data about its employees. Only what the company publishes is recorded.

## Links

Each published link carries its source:

`https://www.mybestconsultant.fr/<page>?utm_source=<network>&utm_medium=<medium>&utm_campaign=<short-topic>`

- `<network>` is `linkedin`, `facebook`, `instagram`, `tiktok`, `youtube`, `email`;
- `<medium>` is `social` for a network, `email` for an e-mail;
- `<short-topic>` is lowercase, with hyphens.

Useful pages:
- `/register` (sign-up);
- `/jobs` (offers);
- `/abonnement` (plans);
- `/mbc-agency`;
- `/contact`.

## Main indicator

**New MBC sign-ups per week**, candidates and recruiters separately, and how many come from each network.

Source, until the page planned in the admin exists:
- the operator gives the number of sign-ups of the week, read in MBC (Admin → Utilisateurs, creation date);
- visits per network come from Google Analytics (Admin → Analytics, traffic sources).

**Never estimate these numbers.** If they are missing, the report says "not provided".

## Community agent

- **Disclosure on autonomous replies**: « Réponse de l'assistant IA de MBC ».
- **Mode**: `drafts`. Switch to `autonomous-faq` only when fewer than 5% of drafts were corrected over two weeks.
  This is a decision of the approver, recorded here with its date.
- **Crisis threshold**: 5 or more negative comments within 24 h on the same account.
- **Contacts to give**:
  - support: https://www.mybestconsultant.fr/contact or contact@mybestconsultant.fr;
  - personal data: page https://www.mybestconsultant.fr/legal.

## Voices and faces

- **Authorised cloned voices**: none for now. A cloned voice requires the written consent of the person, recorded
  here with its date.
- **ElevenLabs synthetic voice** (catalogue voice, not a clone): authorised, with the « contenu généré par IA »
  (AI-generated content) disclosure.
- **Chosen voice**: Victor (« Victor - Punchy French Ad & Social », ElevenLabs voice library), ID
  `qbcUCuBjo1M1zPB7flaB`, model `eleven_multilingual_v2`. Chosen by the operator on 2026-12-07 among the French
  library voices. A library voice works through the API only on a paid ElevenLabs plan (Starter or above), which also
  gives the commercial licence: on the free plan, the voice-over is refused.
- **Video logo**: `products/mbc/logo.png`.
- **Avatars imitating a real person**: forbidden.

## E-mails

- **Sending tool**: Brevo, sent by a human.
- **Sender**: MyBestConsultant <contact@mybestconsultant.fr>.
- **Candidate newsletter**: only to people who opted in.
- **Recruiter newsletter**: clients and registered users, with an unsubscribe link.
- **Outreach**: drafts only.
- **Booking link** (demo appointments, e.g. Calendly): to complete (David).
