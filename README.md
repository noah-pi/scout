# Scout

A personal Chrome extension that stays quiet until something is worth your attention: trackers, scams, bots, AI imagery, fine print. Most of what it does is local and free. It reaches for an AI model only when the stakes are high and the local signals disagree.

Built for one user, loaded unpacked, never published to the Chrome Web Store.

## Install

1. `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → pick this folder.
2. Pin Scout. Clicking it opens the side panel.

The manifest carries a fixed `key`, so the extension ID (and the memory stored under it) survives moving the folder. Export memory from the panel before uninstalling; removing the extension erases it.

## What works now (v0.20)

| Piece | What it does |
|---|---|
| **Shield** | Blocks trackers with EasyPrivacy: about 8,200 block rules covering roughly 47,000 domains, plus about 830 allow rules that keep sites from breaking. The rules come from uBlock Origin Lite's conversion to Chrome's rule format. A per-page ledger names the owner of each blocked tracker from DuckDuckGo's Tracker Radar (19,000 companies). It relies on `onRuleMatchedDebug`, which only fires for unpacked extensions. Chrome now and then blocks a request without sending that event, so a second witness listens to `webRequest` for requests that fail as `ERR_BLOCKED_BY_CLIENT`: if no rule-match event follows within a second, Scout asks Chrome which of its rules matched (`testMatchOutcome`) and records that. Blocks by other extensions match none of Scout's rules and aren't counted. When the panel opens, Chrome's own count of blocks on the tab backfills anything still missed. |
| **Stand-ins** | Some pages wait on the tracker they load (`ga()`, `googletag`, `apstag`) and break when it's blocked. For Google Analytics (analytics.js, ga.js), Google Tag Manager and gtag, Scorecard Research, Chartbeat, Google's ad tag and Amazon's ad tag, Scout serves a do-nothing copy from the extension instead, from uBlock Origin's resources. uBO Lite's own 20 redirect rules for EasyPrivacy and EasyList are kept too. The tracker never loads, and it's counted as blocked. Served with `use_dynamic_url`, so pages can't probe for them by a fixed address. |
| **Ads** | EasyList, from uBO Lite's DNR build: about 3,200 block rules and 500 allow rules. Counted in the panel next to trackers. |
| **Clean links** | Takes tracking off every address you open, click, type, paste or copy: ClearURLs' rules for about 200 sites plus Scout's own for share buttons, AMP copies sent to the real page, and gift-article tokens always kept. See [Clean links](#clean-links-replaces-clearurls-and-neat-url) below. |
| **Calm layer** | Switches in Settings → Calm: hide YouTube Shorts, paid listings, results and posts (see [Sponsored listings](#sponsored-listings)), Google's AI Overviews (matched by their heading in ten languages), chat bubbles, newsletter and notification pop-ups, and stop videos that play by themselves (not on video sites; only your own click or key press starts one). The panel counts what each rule hid on the page, so a rule that has stopped matching a site's markup shows up as missing. Google's AI Overview is found by its heading, then folded up to the first real result, so it survives Google renaming its classes. It folds only while a result is on screen outside the block; on a layout Scout can't read, the Overview stays and nothing is hidden. |
| **AI-labeled posts** | Folds posts that the platform itself labels as AI-made ("AI info", "Made with AI", "Altered or synthetic content", "AI modified", "Creator labeled as AI-generated"...) on YouTube, Instagram, Facebook, Threads, TikTok and Pinterest, with a click to show. Posts on X and LinkedIn aren't folded. |
| **Slop filter** | On Google, Bing, DuckDuckGo, Brave Search and Startpage, results from about 1,100 AI-heavy sites (laylavish's CC0 HUGE AI Blocklist) fold to one quiet line; click to show. |
| **Doorman** | Rejects cookie banners with DuckDuckGo's autoconsent: it clicks "reject all" using about 1,000 site and consent-platform rules, or hides the banner when rejecting isn't possible. A banner no rule knows gets autoconsent's general rule: if it has a "reject all" button (in 18 languages), Scout clicks it. Only autoconsent's own named snippets run in the page, never arbitrary code. |
| **Global Privacy Control** | Sends `Sec-GPC: 1` on every request and sets `navigator.globalPrivacyControl`. Under CCPA and several other state laws, sites must honor it as an opt-out of sale and sharing. |
| **Fingerprint watch** | Notes when a page reads canvas, WebGL GPU strings, audio or font probes. It reports and never blocks. Login pages do this routinely for fraud checks, so it never moves the badge. |
| **Tripwire** | Local lookalike detection (confusable characters, one-letter typos, a brand in a subdomain or a hyphenated name, punycode) against your banks, stores and trusted sites, using the full Public Suffix List. Domain age comes from RDAP, and only once a page shows a password or payment field. |
| **Fake-shop check** | On pages that look like a shop (multilingual "add to cart", product markup): no contact details or legal notice, trust seals that don't link to their issuer, only hard-to-reverse payment (bank transfer, crypto, gift cards), discounts of 70% or more across the page. Domain age is looked up only once a sign appears. Two or more signs (with a young domain or risky payment), or any three, make a hard flag: a note while browsing, a stop at checkout. Modeled on Germany's Fakeshop-Finder and Austria's Watchlist Internet. |
| **Sibling shops** | Fake-shop networks are found by what their sites share. Scout keeps a local index of what each shop you visit carries: Google Analytics, Tag Manager and Ads IDs, Meta and TikTok pixels, the Shopify store behind it, Search Console and Meta verification tokens (from the page, and from DNS once a shop already shows a warning sign), and image servers that aren't a public CDN. Two or more renamed shops sharing one is a soft sign; sharing one with a shop Scout already caught is a hard flag. Product photos hotlinked from another retailer's servers, and markers of documented fake-shop kits (`data/shop-kits.json`), count as signs too. An ID on more than 25 sites is treated as a platform's and ignored. |
| **Checkout integrity** | Hijacked real shops, which trust doesn't cover: these flags pierce it. A payment provider's card frame (Stripe, Adyen, Braintree, PayPal card fields, Square, Checkout.com, Shopify, Mollie) hidden while the page shows its own card-number field is the skimmer swap Guardio's CartJacked scan documented, and stops the page. A card number you typed, sent to a host that isn't the site or a known processor (by WebSocket, WebRTC, fetch, XHR, beacon or image ping, raw, URL-encoded or base64), or saved to cookies or local storage, also stops it. The number stays in the page script's memory for ten minutes only to recognize it; only the host is reported. Calls to test-network blockchain nodes, where "EtherHiding" loaders keep their code, are a soft flag, hard on a payment page. |
| **Who gets paid** | On a hosted checkout (Stripe, PayPal, Square, Shopify, Mollie, Paddle, Lemon Squeezy, Gumroad), reads the business name the page shows and compares it with the shop you came from in that tab (or the tab that opened it). A name that matches neither the shop's domain nor the brand it shows is a soft flag, hard if the shop already showed a warning sign: replica shops take payment through an unrelated "shield" business. A checkout that hops from the shop to an unrelated site that isn't a payment provider is flagged the same way, harder when that site is under six months old. |
| **Wallet requests** | Decodes what a site asks your browser wallet to sign before the wallet shows it: Permit and Permit2 signatures, unlimited approvals, approval for every item in a collection, Seaport listings that pay you nothing, raw `eth_sign`, EIP-7702 delegations, batched calls. On a site you haven't trusted, the risky ones wait behind a Scout card (**Cancel request** rejects it as if you'd said no in the wallet). Sites on MetaMask's eth-phishing-detect list (about 120,000 domains) or Phantom's blocklist are stopped on arrival and every wallet request on them is paused. Both lists refresh weekly from GitHub. Works with `window.ethereum` and EIP-6963 wallets; Solana requests aren't decoded. |
| **Chrome relay** | Shows whether Chrome's Safe Browsing is on. Extensions can't see whether it's Enhanced protection (the mode with on-device scam detection), so the panel links to the setting. |
| **Ladder** | Turns stakes and flags into a badge (quiet, `•` note, `!` stop). On a login or payment page whose local signals are mixed (soft flags, no hard one), it climbs: **Gemini Nano** on the device first (free; names the brand the page presents as), then a **quick Claude check** if cloud checks are on and today's cap allows. When cloud checks are off, Scout logs a dry-run receipt instead, so you can see how often one would have run. |
| **Page checks** | Free local checks once a page asks for a password, a card, a one-time code or a wallet recovery phrase (checked on load, as the page changes, and the moment you click into such a field): a protected brand named in the title or headings on a different domain, a sensitive form that posts to another site, hidden text addressed to AI assistants (prompt injection aimed at tools like Scout), and any request for a recovery phrase, which is a hard stop on its own. Hidden text never reaches a model. |
| **Ask Claude** | A button in the panel. Sends Claude the page's fields plus its visible text (redacted, capped at 6,000 characters) at high effort and shows a verdict, a short summary and reasons. |
| **Census (Reddit, X, YouTube)** | Reads the thread already on screen (new and old Reddit) and reports patterns across accounts: near-identical wording from different accounts (marked on the page as "similar wording"), Reddit's generated usernames, bursts of posting. On request it looks up public profiles through your own session (at most 40, slowly, cached for a week) for account age, same-week creation and karma. **Analyze pattern** sends the thread to Opus with usernames replaced by A1, A2…. Scout describes the thread; it never labels one person a bot. |
| **Provenance** | Right-click any image → **Check image with Scout**. Reads C2PA Content Credentials with Adobe's c2pa-web (in the offscreen document; the 9 MB WASM loads only on first use), plus unsigned labels: IPTC digital source type, Stable Diffusion and ComfyUI settings in PNGs, generator names, and what looks like China's AIGC label. Checks the signer against the official C2PA trust list (32 certificates: Google, Adobe, DigiCert, SSL.com, Huawei, vivo, Xiaomi and others; refreshed monthly), and keeps "unknown signer" separate from "altered". Tells apart an edited picture from an edited credential. For Google-hosted images it also checks the original-size file, since the displayed copy is stripped. "Nothing found" is said as exactly that. |
| **Where this came from** | New in v0.11: who says a post is AI or a camera shot (the platform, the creator or the file), every image and video on a page checked at once, stripped credentials looked up by watermark, and a label history for posts you save. See [Where this came from](#where-this-came-from) below. |
| **IP-logging links** | Links that exist to record who opens them (Grabify and its decoy domains, IPLogger and its short domains, Blasze, WhatsTheirIP, Canarytokens) never load unseen. Chrome sends the tab to a Scout stop page before any request leaves, wherever the link came from: a page, an email app, a paste. **Open it anyway** allows that site for the rest of the session. The list is partial; Grabify rotates through many innocent-looking domains. |
| **Ask Scout** | Right-click a link → **Check this link with Scout**: disguised destinations (`brand.com@elsewhere`), bare IPs, IP loggers, shorteners, lookalikes, punycode, domain age. Local, no model call. Select text → **Is this a scam? Ask Scout**: Haiku judges the message (redacted). |
| **Fine print** | **Read the fine print** finds the page's privacy policy and terms (in several languages), fetches them without cookies, and has Haiku pull out up to eight points: data selling, AI training, tracking, arbitration, auto-renewal, retention, deletion, opt-out. Every point carries a verbatim quote, and Scout checks each quote against the fetched text; one it can't find is marked so. |
| **Spoiler shield** | List shows and films with how far you've watched. Bare mentions (a tag, a nav link, a "Severance S2" chip) are left alone. Any real passage that mentions one (or an alias, such as a character's name) is dimmed while Haiku judges it against your progress. Clean passages come straight back. A spoiler veils the whole article, post or comment it sits in, behind one label: a pill on most boxes, a short one on narrow cards, a tooltip on inline text, and a label that follows you down long articles. Verdicts are cached for 30 days. With cloud checks off, or in "hide every mention" mode, every mention stays hidden. |
| **Clipboard guard** | Fake CAPTCHA pages ("press Win+R, then Ctrl+V") put a malware command on your clipboard. Scout watches every way a page can write the clipboard. On a page that talks like a CAPTCHA, the command never lands, and a warning appears on the page. Elsewhere (an install page's copy button) it goes through and Scout notes it. A blocked command stops the page regardless of stakes. |
| **Wallet address check** | Remembers the crypto address you copied (this browser session only) and warns beside the field if the one you paste differs, which is the clipboard-hijacker trick. |
| **Download check** | Pauses files whose names hide a program (`invoice.pdf.exe`, right-to-left tricks, padded names) and programs from pages Scout warned about, then asks through a notification: delete or keep. |
| **Session recorders** | Blocks Hotjar, FullStory, Microsoft Clarity, LogRocket and about 20 others that replay your clicks and typing. If you allow them, Scout flags them on login and payment pages. |
| **Unwrapped links** | Click-logging redirects (Google, Facebook, Instagram, YouTube, Bing, LinkedIn, Outlook SafeLinks and others) are rewritten to their destination at the moment you click; `ping` beacons are removed. |
| **Notification prompts** | A prompt that arrives before you've done anything on the page is held back. Settings links to Chrome's list of sites you've allowed. |
| **Affiliate links** | Links that pay the site (Amazon tags, Skimlinks, Impact, CJ, Rakuten, Awin and others) get a small `$` and a tooltip; the panel counts them by network. So do links the site itself marks `rel="sponsored"`. A “best of” page also gets one line under its headline: “31 of 34 links pay the publisher”. It counts each destination once, inside the story only, and needs at least three that pay. |
| **Story dates** | Articles more than a year old are dated in the panel; at two years the page gets a note above the headline ("From 2019 · Published Mar 12, 2019, 7 years ago; updated yesterday"). Read from the page's own metadata. |
| **Dark patterns** | On shop and sign-up pages: countdown timers, invented scarcity, pre-ticked add-ons and guilt-trip opt-outs are named in the panel and outlined on the page. |
| **Tracked email (Gmail)** | Names the tracker when an email carries an open pixel or tracked links (Mailchimp, HubSpot, Mailtrack, Superhuman and about 30 others), read through Gmail's image proxy. |
| **QR codes** | **Check image with Scout** also decodes QR codes and runs their links through the lookalike checks. |
| **Who runs this?** | Owner, parent company, country, founding year, kind and stated leaning from Wikidata, with a note when it is listed as state media. On request, or automatically on articles if you opt in. Sends the domain only. |
| **Cite + archive** | Asks the Internet Archive for a fresh copy and copies a citation with the archived link. |
| **Save evidence** | Saved to `Downloads/Scout evidence/`: the page's HTML as rendered, a screenshot, and the same two as `page.wacz`, a WACZ 1.1.1 web archive that ReplayWeb.page opens (checked with Webrecorder's own validator). `evidence.json` records every file's SHA-256 and is signed with an ECDSA key that never leaves this browser. `evidence.tsr` is an RFC 3161 timestamp over that record from DigiCert's public timestamp authority (FreeTSA if DigiCert doesn't answer), so anyone can check when it existed with `openssl ts -verify`, without trusting you or Scout. Only the record's hash goes to the authority. `HOW-TO-VERIFY.txt` gives the commands. |
| **Watched stories** | **Cite + archive** also watches the story, and **Watch for edits** (Keep) does it on its own. For 90 days Scout fetches each one once a day without cookies and compares the headline, summary, byline and body with the copy it kept. Edited and removed paragraphs and vanished quotes are named in Today, with a notification. An edit whose page kept its updated date is marked as one the page didn't admit. A paywall or a redesign reads as "couldn't compare", never as edits. |
| **Since first archived** | Understand → First archived copy: the Internet Archive's earliest copy of the page (the raw capture, not the archive's wrapper) against the page now, paragraph by paragraph. Sends the page's address to the archive. |
| **Research mode** | One switch in Settings, for reading up on people who may check who visits: fingerprint defense on every site, sites forgotten when you close them, no Referer on cross-site requests, no link prefetching or hyperlink-auditing pings, and WebRTC kept to proxied routes so it can't reveal your real IP behind a VPN. Turning it off hands each Chrome setting back. Sites still see your IP address; the panel says so, and says when another extension or a policy holds one of the settings. |
| **Fingerprint defense** | Per site, opt in: canvas and audio readings get a faint per-visit jitter and the GPU reads as generic, so a tracker's fingerprint changes between visits. Can break sites, which is why it's per site. |
| **Forget on close** | Opt in: a minute after a site's last tab closes, its cookies and storage are cleared. Trusted sites are kept. |
| **Honest titles (YouTube)** | Opt in: DeArrow's crowd-sourced titles replace clickbait; the original stays in the tooltip. Sends a four-character hash prefix per video, not the video ID. |
| **Feed limit** | Opt in: minutes a day per feed site (YouTube, X, Instagram, Facebook, TikTok, Reddit, Threads, LinkedIn, Bluesky). Past it, the page dims behind a note: five more minutes, or leave. |
| **Settings** | Pause ad, tracker and cookie-banner blocking on a site that breaks (scam checks keep running); spoiler watchlist; slop-filter switch; trusted sites with remove; an audit of your other extensions: which can read every site, whose cookies each can reach, which control the browser. The ones Chrome installs itself (Google Docs Offline) are left out. |
| **Receipts** | Every request that leaves the browser on Scout's behalf, listed in the panel with what was sent, why and what it cost. |
| **Everyday tools** | New in v0.7: the work of five single-purpose extensions, folded in. Recipes first on food blogs, Wikipedia first in search results, Rotten Tomatoes, Metacritic and IndieWire on every major streaming service, full-page PDF and image capture, and screenshots, annotation, tab and screen recording, and GIFs. See [Everyday tools](#everyday-tools) below. |
| **Research tools** | New in v0.8: five more. Citations in Chicago, APA, MLA, AP, BibTeX and RIS with the archived link attached; the Internet Archive's record of a page and copies of dead ones; transcripts of YouTube and other web video with timed quotes; a zapper that hides page clutter for good; and clean links. See [Research tools](#research-tools) below. |
| **Page tools** | New in v0.10: five more. Any table or list as a CSV with its source, what a site is built with, a color picker, a font finder, and bylines back on news front pages. See [Page tools](#page-tools) below. |
| **Daily Rothko** | New in v0.19: every new tab is a plaster-white page with one Mark Rothko painting in the middle, a different one each time. See [Daily Rothko](#daily-rothko) below. |
| **Memory** | Sites you trust and alerts you dismiss. Trust lapses if a domain's registration date changes (expired and re-bought) or after a year. Hard red flags can't be dismissed; only trusting the site clears them. |

## Everyday tools

Five extensions Scout replaces. For each: what the original does, according to its own listing and code; what Scout does the same; what Scout does better; and where it falls short. Everything here runs locally except the rating and Wikipedia lookups, which get receipts like every other request.

### Recipe filter (replaces [Recipe Filter](https://chromewebstore.google.com/detail/recipe-filter/ahlcdjbkdaegmljnnncfnhiioiadakae))

**The original** (v1.0, about 40,000 users; [source](https://github.com/sean-public/RecipeFilter)) checks a page for a dozen recipe-plugin class names (`.wprm-recipe-container`, `.tasty-recipes`, `.mv-recipe-card`, schema.org `itemtype`…), copies the first match to the top of the page with everything else dimmed, and scrolls to it. **close recipe**, a click outside, or Esc dismisses it; **disable on this site** remembers the site; an options page lists the disabled sites.

**Scout does the same**, with the same list plus Mediavine Create, Zip Recipes and Cooked. Close, click outside, Esc and **Turn off on this site** behave as before; the sites you turned off are listed in Settings → Everyday, each with **Turn back on**.

**Better:**
- Pages that only describe their recipe in schema.org data (most big publishers) get a clean card built from that data, which the original couldn't see.
- The clean card scales servings (fractions print as a cook would write them: 1¼ cups, not 1.25), ticks off ingredients, marks the step you're on, and shows prep, cook and total time.
- **Keep screen on** holds a wake lock while you cook. **Copy ingredients** gives you a shopping list. **Print** prints only the recipe.
- A roundup with several recipes is left alone; the original would pull out whichever came first.
- **Notes and tips** sit under the recipe: the post's own "Tips", "Notes", "Substitutions", "Storage", "Make ahead" and FAQ sections, which the original left behind in the article. In the clean view they come with the card's notes box and any schema.org tips. Taken as text and lists only, so ads and embeds stay behind; headers, footers, sidebars and comments are skipped.
- Closed it by mistake? **Show recipe** in the panel brings it back.
- Ads and video players inside a copied card are dropped.

**Limits:** a site using a recipe plugin Scout doesn't know, and no schema.org data, gets nothing, as with the original. Choose the site's card or Scout's clean card as the default in Settings.

### Wikipedia first (replaces [Make Wikipedia #1](https://chromewebstore.google.com/detail/make-wikipedia-1/bkhihbgghfihanjfbbbbggfckopmgaic))

**The original** (Stephen LaPorte's, from 2013, and a fixed copy republished in November 2025 after a Google change broke the older one; both Google only, in English) moves the Wikipedia result to the top of Google's results.

**Scout does the same** on Google, and on Bing, DuckDuckGo, Brave Search and Startpage. It moves the result's whole block, so sitelinks and snippets come with it, and leaves ads and the side panel alone.

**Better:**
- Any language's Wikipedia, or the one you set (`en`, `de`…) when several appear.
- **Then lift**: your own sites, in order, after Wikipedia (Britannica, a dictionary, MDN, the Stanford Encyclopedia of Philosophy).
- Opt in: when page one has no Wikipedia result at all, a Wikipedia card with the best-matching article's summary appears at the top. This sends your search to Wikipedia, with a receipt.
- Results that render late (DuckDuckGo, Brave) are caught as they arrive.

**Limits:** Google's markup changes. Scout finds results by their title links and the block around them rather than by Google's class names, which survives most redesigns, and the e2e test pins the shape it expects.

### Ratings (replaces [RateFlix](https://chromewebstore.google.com/detail/rateflix/dddmgiigenogheihnldadkdooelhepcg))

**The original** (v3.2, last updated October 2022; [source](https://github.com/tanner-rutgers/RateFlix)) adds IMDb, Rotten Tomatoes and Metacritic scores to Netflix's expanded title card, using OMDb. For shows it guesses the first season's year from Netflix's "N Seasons", and retries without a year when that fails.

**Scout does the same on Netflix**, with the same source and the same two tricks, and with critics only: **Rotten Tomatoes, Metacritic and IndieWire's letter grade**. IMDb is left out by choice.

**Better:**
- **Every major streaming service**: Netflix, Prime Video (primevideo.com and Amazon's /gp/video pages, never the store), Disney+, HBO Max, Hulu, Apple TV, Paramount+ and Peacock. On each title's page, for films and shows alike. Where the page has a heading for the title the strip sits under it; where the title is a logo image, as on most services, it floats in the corner with a × to dismiss it. These sites change pages without reloading, so the strip follows you from title to title and leaves on browse and home pages.
- **IndieWire's grade** (A to F), which no rating extension shows: Scout finds the review through IndieWire's own search and reads the grade the review closes with. The grade links to the review.
- Each score is tinted good, mixed or poor on that site's own scale, and each links out.
- On Netflix's player, when paused, the show's or film's scores.
- Opt in: the same strip on any page that describes one film or show in schema.org data (Letterboxd, JustWatch and others).
- Each title is looked up once a week at most.

**Setup:** for live Rotten Tomatoes and Metacritic scores, get a free key at [omdbapi.com](https://www.omdbapi.com/apikey.aspx) (1,000 lookups a day). Either paste it in Settings → Ratings, or keep it in a file:

```
cp local-config.example.json local-config.json   # in Scout's folder
# put your key in local-config.json, then reload Scout at chrome://extensions
```

`local-config.json` is gitignored, so it stays on your machine and survives `git pull`. A key typed into Settings wins over the file's; **Clear saved key** there goes back to the file. The file is read once each time Scout's worker starts. Without any key, Scout uses the scores recorded on Wikidata, with the year they were recorded; they lag the live sites. IndieWire needs no key.

**How a title is found:** from what the page says of itself (its schema.org data, then its Open Graph title, then the tab title, then its main heading), with each service's own words ("Watch…", "| Hulu", "Streaming Online") stripped off. It goes by address and wording, never by the services' class names, which change without notice.

**Limits:** none of the services' live pages could be loaded from the build sandbox, and their markup isn't public. Scout reads only the address and the page's own title, which is why it should survive redesigns, but the wording patterns are from the services' public pages as of late 2026 and the e2e test uses a Hulu-shaped fixture. Browse rows and hover cards are covered on Netflix only. IndieWire doesn't review everything, and a title whose review headline doesn't name it plainly is missed rather than guessed.

### Page capture (replaces [FireShot](https://chromewebstore.google.com/detail/mcbpblocgmgfnpjjppndjkmgjaogfceg))

**The original** (v2.1, about 4.9 stars from 53,000 ratings) captures the full page, the visible part or a selection, and saves PDF (with working links), PNG or JPEG. It captures all tabs, or a list of addresses, in one go, and can copy, print or attach the capture to Gmail. **FireShot Pro** adds searchable text in PDFs, one long page or split pages, all tabs in one PDF, element capture, an editor (crop, text, arrows, blur) and page info (address, title, time).

**Scout does all of the free version and most of Pro:**
- **Full page PDF** (Alt+Shift+S, or right-click → Capture with Scout): a real PDF from Chrome's own printer, so the text is searchable and selectable, links work, and it's tagged for screen readers. Saved straight to `Downloads/Scout captures/`.
- **One long page** by default, as long as Acrobat allows (200 inches), or **Letter** or **A4** pages scaled to keep the on-screen layout.
- Printing normally reflows a page. Scout pins anything sized to the window (a full-screen hero would otherwise fill a 200-inch page) and turns fixed headers into ones that appear once, then puts the page back exactly as it was.
- **Load the whole page first** scrolls through once so lazy images appear, then returns you to where you were.
- **Add page info**: title, date, address and page numbers in the margins.
- **Full page image**: PNG or JPEG in tiles a GPU can hold, stitched together; a page taller than a browser can make into one image (32,767 pixels) is saved in parts.
- **Area or element** (Alt+Shift+C, or the Area tile): drag a rectangle, or click an element to take all of it, even the parts below the window. The selection then stays on the page to adjust: pull an edge or corner, drag inside to move it, nudge with the arrow keys (Shift for 10 px, Alt to resize). Drag to the top or bottom of the window and the page scrolls under you, so an area can be taller than the screen. Then **Edit** (Enter or a double-click), **Copy** (Ctrl+C or ⌘C; on an http:// page, which has no clipboard, it opens in the editor and copies from there), **Save** (S) straight to Downloads, or Esc.
- **All tabs to PDF**, or **Links to PDF** for a pasted list of up to 50 addresses, joined into one PDF (each also available on its own).
- Images open in the editor (below) for cropping, annotation, redaction, copying, printing and saving as PNG, JPG or PDF.

**Not included:** uploads to ImageShack, Flickr or FTP, sending to OneNote, and the Gmail attachment. Save, then attach.

**Limits:** full-page captures go through Chrome's debugging protocol, so Chrome shows a "Scout started debugging this browser" bar while it works. Pages that scroll inside an inner box, not the window, capture only what's visible of that box. Chrome doesn't let extensions capture its own pages or the Web Store.

### Screenshots and recording (replaces [Chrome Capture](https://chromewebstore.google.com/detail/ggaabchcecdbomdcnbahdfddfikjmphe))

**The original** (v3.3.9, about 300,000 users) takes screenshots of an area, the visible part or the whole page; records the tab, a window or the desktop as GIF, WebM or MP4; edits with text, arrows, drawing, resizing and rotation; and shares by download, clipboard or Google Drive. **Premium** adds unlimited recording length, 24 fps GIFs, boomerang loops, playback speed and frame editing. It collects "user activity" by its own privacy disclosure.

**Scout does the same, with no limits and nothing collected:**
- **Visible part**, **Area or element** and **Full page image** open in the capture editor: arrow, box, highlight, pen and text in six colors and three weights; **Select** to move a mark or delete it (Delete); crop; undo and redo; **Copy**, **PNG**, **JPG**, **PDF**, **Print**. Keys: V, A, B, H, P, T, C; Ctrl+Z and Ctrl+Shift+Z; Ctrl+C copies the picture.
- **Crop** opens on the whole picture with handles, so the quickest crop is pulling an edge in; drag inside to move the frame, outside to draw a new one. A shape menu holds Free, Original, Square, 4:3, 3:2, 16:9 or 9:16, and the size shows as you go. Enter or a double-click applies; Undo brings the whole picture back.
- **Screen or window** (Capture → the list) takes a screenshot of another app or your whole screen through Chrome's share picker, with an optional 3, 5 or 10 second wait to open a menu first, and opens it with the crop frame up: the way to take part of the screen outside the browser.
- **Blur** pixelates in blocks too coarse to read text back; **Redact** is a solid black box that can't be undone in the saved file. Chrome Capture has neither.
- **Stamp address and time** adds the page's address and the capture time under the picture.
- **Record tab** (Alt+Shift+R, again to stop) records the tab with its sound, which keeps playing for you. **Record screen** records a screen, a window or a tab through Chrome's picker, with optional microphone narration mixed in. No time limit.
- Recordings open with **Save full video** (MP4 when Chrome can, otherwise WebM), **Save trimmed**, and **Make GIF**: 5 to 24 frames a second, 320 pixels to full width, half to double speed, and back-and-forth.

**Not included:** Google Drive upload and share links, drawing while recording, and frame-by-frame editing.

**Limits:** Chrome lets an extension record a tab only after you've invoked it on that tab: the keyboard shortcut and the right-click menu always work; if the panel's button is refused, Scout opens the screen recorder to pick the tab there. **Save trimmed** replays the stretch in real time to re-record it. Captures wait in the extension's own storage for a day, then are cleared.

### Shortcuts

| Keys | Does |
|---|---|
| Alt+Shift+S | Full page as PDF |
| Alt+Shift+C | Screenshot an area or an element |
| Alt+Shift+R | Start or stop recording the tab |
| (unset) | Screenshot the visible part |

Chrome allows four suggested shortcuts per extension and skips any already taken by another extension (say, Chrome Capture while it's still installed). Set or change them at `chrome://extensions/shortcuts`.

## Research tools

Five more extensions Scout replaces, in the same pattern: what the original does, what Scout does the same, what it does better, and where it falls short. Where something leaves the browser it gets a receipt, like every other request.

| Tool | Where | Shortcut | What leaves the browser |
|---|---|---|---|
| **Cite** | Keep → Cite; Keep → Archive and cite (one click: cite, archive, copy, watch) | (unset) | Nothing, unless the page has a DOI (the DOI to doi.org) or you archive (the page's address to the Internet Archive) |
| **Archive history** | Understand → All archived copies; right-click a link → Open archived copy of link | (unset) | The page's address to the Internet Archive |
| **Dead-page rescue** | Automatic, on a 404, 410, 451, 5xx or a site that doesn't answer | | That address to the Internet Archive, only when the load fails |
| **Transcript** | Understand → Transcript; right-click a video → Transcript of this video | (unset) | Nothing (it reads the page you're on). Key moments: nothing with Gemini Nano; the transcript's text to Claude otherwise, with your key |
| **Zap an element** | Fix → Zap an element; right-click → Zap this element | (unset) | Nothing |
| **Clean links** | Automatic; right-click a link → Copy clean link; Fix → Copy clean link | (unset) | Nothing |
| **Reject banners no rule knows** | Automatic (Settings → Guards) | | Nothing |

Chrome allows an extension four suggested shortcuts and Scout's capture tools use them, so the research tools' shortcuts start unset. Set them at `chrome://extensions/shortcuts`.

### Cite (replaces [MyBib](https://chromewebstore.google.com/detail/phidhnmbkbkbkbknhldmpmnacgicphkf) and ZoteroBib)

**The originals.** MyBib (v2.1.1, about a million users, updated October 2026) cites the current page in any of 10,000 CSL styles, lets you edit the details first, keeps a bibliography, and exports to Zotero, Mendeley and BibTeX. By its own listing it "may anonymously crowdsource citation data" from users while the browser is idle. [ZoteroBib](https://zbib.org) is the Zotero team's web page for the same job, with no extension: you paste an address, a DOI or an ISBN into their site.

**Scout does the same** for the styles a journalist uses: **Chicago** (notes and bibliography, 18th edition), **APA 7**, **MLA 9**, **BibTeX** (biblatex), **RIS** and a **Markdown** link. The card shows the citation at once; **Edit details** fixes the author, title, site, date or kind and the citation follows as you type. **Add to list** keeps it in Today's **Citations**, which copies the whole list as a bibliography (sorted the way the style sorts) or downloads it as BibTeX, RIS or CSL JSON for Zotero, Mendeley, EndNote or Pandoc.

**Better:**
- **The archived link goes in the citation.** **Archive and add link** asks the Internet Archive for a fresh copy and adds its address; the one-click **Cite + archive** does it, copies the result and starts watching the story for silent edits.
- **AP attribution**, which no citation tool offers because AP has no citation style: the clause you'd write in copy, with AP's month abbreviations ("according to a Sept. 3, 2025, New York Times story by Jane Doe headlined '…'").
- **Copies keep their italics.** A citation goes to the clipboard as rich text and plain text at once, so a document gets the italic title and a plain field gets no markup.
- **The publisher's record for papers.** A page with a DOI is looked up at doi.org, whose record (CSL JSON, from Crossref or DataCite) replaces what the page says.
- **Reads what the page says about itself, in order of trust:** Highwire Press tags (what Google Scholar reads), schema.org JSON-LD, Dublin Core, Open Graph, then the byline and `<time>` on the page. Bylines are split into people ("By Jane Doe and John Roe", "Doe, Jane", "Ludwig van Beethoven") and organizations ("The Associated Press"), and job titles ("Staff Writer") are dropped.
- **YouTube videos are cited as videos**: channel, title, length, upload date, and the moment you're at if you've started watching.
- The cited address has its tracking parameters taken off first.
- Nothing is collected.

**Limits:** eight styles, not 10,000. Titles keep the page's own capitalization; APA's sentence case and Chicago's headline case aren't applied, since doing it by rule gets proper nouns wrong. Books by ISBN aren't looked up.

### Archive history (replaces the [Wayback Machine](https://chromewebstore.google.com/detail/wayback-machine/fpnmgdkabkmnadcjpehmlllkndpkmiak) extension)

**The original** (v3.4.9, about 300,000 users, updated December 2026, from the Internet Archive) saves the page to the Wayback Machine, opens the oldest or newest copy or the calendar of copies, counts copies on its icon, offers an archived copy when a page returns an error, and adds fact-check notices, related books and papers, a site map, a word cloud, Hypothes.is annotations and Twitter search.

**Scout does the same** for the core of it: **Archive history** in Research gives the first archived date, how many different versions the archive holds, and the latest, with **Oldest**, **Newest**, **Every copy** and **Save a copy now**. Right-click a link → **Open archived copy of link** opens the archive's newest copy of a link that has died. A page that fails (404, 410, 451, 5xx, or a site that doesn't answer at all) is looked up, and if there's a copy Scout says so: a bar on the page for an HTTP error, a notification when Chrome shows its own error page, and a line in the panel.

**Better:**
- **Versions, not captures.** The count is of copies whose content differs (the archive's own content hash), which says how often the page changed. The original counts every capture, including a thousand identical ones.
- **What changed since the first copy** (Scout's earlier "Since first archived") compares the archive's earliest copy with the page now, paragraph by paragraph, from the same card.
- **archive.today** too: its list of copies, and its save form (which needs you to solve its CAPTCHA, so Scout opens it rather than posting for you).
- Lookups happen when you ask, or on every page only if you turn on **Archive history when the panel opens**. The original's icon count sends every address you visit unless you set its private mode.
- Dead-page rescue skips addresses that were never public: local names, private IPs, sign-in and OAuth pages.

**Not included:** fact-check notices, related books and papers, site maps, word clouds, annotations, Twitter search, and "My Web Archive" (which needs an archive.org account).

**Limits:** the count comes from the endpoint the Wayback Machine's own calendar uses, which isn't documented; if it stops answering, Scout falls back to the documented CDX API for the first and latest copies, without a count. Save Page Now is rate-limited and some sites refuse the archive's crawler; when a fresh copy fails, Scout links the newest existing one and says so.

### Transcript (replaces the YouTube transcript extensions: Glasp's YouTube Summary, YouTube Transcript and others)

**The originals** show a YouTube video's transcript beside it with timestamps, copy it, and send it to ChatGPT, Claude or their own servers for a summary. YouTube now signs its caption files with a token only its own player can make, and tools that fetch the files directly get blank transcripts back ([write-up](https://dev.to/jamhimself/why-your-youtube-transcript-scraper-started-returning-empty-strings-and-how-to-fix-it-in-2026-20ed)).

**Scout does the same**: **Transcript** opens the video's words in the side panel, beside the video. Click a time to play from there. **Follow the video** highlights the line being spoken and keeps it in view (unless you've scrolled away to read). **Copy text** copies it all; **Download** saves text, Markdown, SRT or WebVTT. Languages the video has are in the menu.

**Better:**
- **It works.** Scout asks YouTube the way its own "Show transcript" button does, from inside the page with your session; if that fails, it reuses the caption file the player itself fetched (turning captions on for a moment if they were off, then back); then the caption file without a token; then the transcript panel on the page.
- **Quotes for journalists.** Select words → **Copy quote** gives `"the words" (Channel, "Title", 2024-11-02, at 2:05) https://youtu.be/…?t=125`; **Link to this moment** gives just the link.
- **Auto-generated captions are flagged** (check the audio before quoting), and their rolling, repeated cues are merged so the text reads once.
- **Key moments are checked.** With Gemini Nano on the device, its summarizer gives the key points for free and nothing leaves the browser. Without it, Claude (your key, a receipt) returns moments with a time and a verbatim quote, and Scout checks each quote against the transcript: the time shown is where the words really are, and a quote that isn't in the transcript is marked so.
- **Not only YouTube**: any page whose `<video>` or `<audio>` carries captions (news sites' players, conference talks, C-SPAN-style archives) gets the same view.
- Paragraphs break at pauses, speaker changes (">>") and YouTube's chapters.

**Limits:** a player inside a frame from another site (an embedded Vimeo or YouTube on a news page) needs its own page: open the video there. A video with no captions has no transcript; Scout doesn't transcribe audio. YouTube's inner requests are undocumented and change; the e2e tests can't load youtube.com, so the YouTube path is checked against recorded response shapes, and the web-video path against a local page.

### Zap an element (replaces uBlock Origin's zapper and Zap Element)

**The originals.** uBlock Origin's [element zapper](https://github.com/uBlockOrigin/uBlock-issues/wiki/Element-zapper) removes what you click, for this visit only ("reloading the page brings them back"), and tries to undo scroll locks; its separate element picker makes a permanent filter. uBlock Origin itself no longer runs in Chrome; uBlock Origin Lite brought a zapper back in 2025.

**Scout does the same**: point, click, gone. Esc when done.

**Better:**
- **Permanent by default.** **Every visit** (on unless you untick it) saves the zap for the site, and Scout hides it from the first moment the page loads, before it can flash on screen. The zapper and the picker are one tool.
- **Bigger and Smaller** (↑ and ↓) pick the box around what you pointed at, or the piece inside it, so you hide the whole "Recommended for you" rail, not one headline.
- **Hide all like it** (A) hides every element of the same kind in the same part of the page: all the promo cards in a feed, all the sticky video players.
- **Scroll comes back.** Zapping a full-screen overlay (a paywall wall, a newsletter modal) also lifts the scroll lock it put on the page.
- **Selectors that survive.** Scout names what you zapped by its stable parts (ids, `data-testid`, ARIA labels, real class names) and skips generated class names (`css-1x2y3z`, `sc-aBcDe`) that change with every deploy.
- **Undo** (Z), during the session or later from Settings → Research, where each zap is listed by site, with how it was named. A zap that hasn't matched anything in a month is marked: the site probably redesigned.
- Right-click → **Zap this element** starts from what you right-clicked.
- X-ray shows zapped elements again while it's on.

**Limits:** zaps apply to the top page, so an element inside a frame from another site is zapped as the whole frame. A site that renames everything on each visit will outlive its zap; Settings says when that happens.

### Cookie banners (does what Consent-O-Matic does)

**The original**, [Consent-O-Matic](https://github.com/cavi-au/Consent-O-Matic) from Aarhus University, recognizes 200-plus consent platforms (OneTrust, Cookiebot, Usercentrics…) and answers each with the choices you set once: information storage, preferences, performance, content, ads, other.

**Scout already did this** as the Doorman, with DuckDuckGo's autoconsent: about 1,000 site and consent-platform rules that click "reject all", or open the settings and untick every purpose when there's no such button, which is what Consent-O-Matic does with everything off.

**Better, as of this version:** a banner no rule knows now gets autoconsent's general rule. If a box pinned to the page talks about cookies and has a "reject all" button in any of 18 languages, Scout clicks it. The panel says which happened ("Rejected · general rule" or the platform's name), and when a banner couldn't be rejected it points to the zapper. Turn the general rule off in Settings → Guards → **Reject banners no rule knows**.

**Limits:** Scout always rejects; it has no per-purpose choices, since tracking is blocked anyway. The general rule runs in the top page only (autoconsent's choice, for safety) and never clicks "accept".

### Clean links (replaces [ClearURLs](https://github.com/ClearURLs/Addon) and Neat URL)

**The original.** ClearURLs strips tracking parameters with a community list of rules for about 200 sites, unwraps redirect links, and blocks some tracking domains. Google pulled it from the Chrome Web Store in 2021, and its Manifest V2 build stopped running in Chrome with the rest in 2025 and 2026.

**Before this version** Scout stripped 33 common parameters (`utm_*`, `fbclid`, `gclid`…) from pages you opened and unwrapped a dozen redirect services at the moment you clicked.

**Now:**
- **ClearURLs' own rules** (`data/clearurls.json`, LGPL-3.0, refreshed with the other lists), in three places. Chrome's rules (`rules/clean-urls.json`, built by `scripts/clean-rules.mjs`) clean an address before the request leaves, whether you clicked, typed, pasted or opened it from another app. ClearURLs' pattern rules, which Chrome's rule format can't express (`pd_rd_*`, `utm_*` beyond the common five), run at click time: Scout cleans a link as your pointer goes down on it, so it's ready when the click lands. And **Copy clean link** (right-click a link, or Research) runs the whole list, unwraps redirects, and gives the shortest form: an Amazon product as `amazon.com/dp/ASIN`, a YouTube video as `youtu.be/ID?t=`.
- **Share buttons.** The links that YouTube, Spotify, Instagram, X, TikTok, LinkedIn, Reddit, Threads and the big newspapers' share buttons copy (`?si=`, `?igsh=`, `?s=20&t=`, `?smid=url-share`) are cleaned on their way to the clipboard. ClearURLs never saw those, because they never pass through a request.
- **Gift links survive.** The one parameter in a shared news link that matters is never stripped, whatever a rule says: the Times' `unlocked_article_code`, the Post's `pwapi_token`, the Journal's share token, FT and Bloomberg access tokens, The Atlantic's gift id, Medium's friend link.
- **AMP**: Google's and Bing's AMP caches go to the publisher's own page, and a publisher's own AMP page goes to the real one it names.
- **Affiliate and referral codes** (Amazon tags, Substack referrals) are kept by default, since they pay the site or the friend who sent the link rather than track you; **Strip affiliate and referral codes too** in Settings → Opt in removes them.
- Three of ClearURLs' rules are skipped as too broad (`[a-z]?mc`, `__s`, `spm`), and its rules apply to pages you open, not to every request a page makes, which is where ClearURLs broke sites.

**Limits:** ClearURLs' site rules come as regular expressions, and Chrome allows 1,000 of those per extension; Scout uses about 220, one per site plus their exceptions. A site whose pattern Chrome's regex engine can't run is left to the click-time and copy cleaners.

## Page tools

Seven more extensions, folded in. None needed a new required permission.

| Tool | Where | What leaves the browser |
|---|---|---|
| **Grab table** | Keep → Grab table; right-click → Grab this table or list | Nothing for the page you're on. **Get next pages** asks the same site for them, as you. The archived copy sends the page's address to the Internet Archive |
| **What it's built with** | Understand → What it's built with | Nothing |
| **Color picker** | Design → Pick a color | Nothing |
| **Font finder** | Design → Find a font | Nothing |
| **Front-page bylines** | Automatic on the Times and 17 other newsrooms' front pages (Settings → Reading) | Requests to the site you're on only, without cookies |
| **View image** | Automatic on Google Images (Settings → Reading) | Nothing |
| **Save image as PNG or JPG** | Right-click any image | A repeat request for the picture, to the site it came from |
| **Find free copy** | Understand → Find free copy; point at a paper's title for a second | The paper's DOI, to OpenAlex, when you ask. Every paper you open, if you turn that on |

### Save a video (replaces Video DownloadHelper and the YouTube downloaders)

**Point at a video for a second and press Save video**, or use **Save video** in Keep, which picks the one that's playing. On YouTube the button sits beside Transcript when you pause. You get one MP4 in `Downloads/Scout videos`, named with its title, site and date.

- **A plain file** is copied exactly as the site serves it, so Content Credentials inside it survive. Its source is in the name and Today.
- **A stream** (HLS or DASH, which most news sites and social apps use) is joined into one MP4 without re-encoding, with the page's address and the date written in the file. Scout keeps the largest version a Mac opens by itself: H.264 or HEVC with AAC.
- **In a feed**, Scout matches the stream to the video you pointed at by the ID they share or by running time. If neither fits it says so, because the wrong video is worse than none.
- **"Saved" is checked.** Scout opens the file and compares its length with the original's before it goes to Downloads.
- **Protected video (DRM) can't be saved**, and Scout says so. Live video has to finish first.

**YouTube goes through [yt-dlp](https://github.com/yt-dlp/yt-dlp)** on your Mac. The first time, Scout opens a page with two steps: paste one command in Terminal, then allow Scout to talk to the helper. Everything lives in `~/.scout`; `bash helper/install.sh --remove` takes it out. The helper runs only while a video is saving. When yt-dlp fails it updates itself to the latest build and tries once more. Scout also hands it any other site it can't read by itself. If YouTube asks for a sign-in, **Use my sign-in** lets yt-dlp read Chrome's cookies for that one try, and macOS asks you first. YouTube tops out at 1080p here, because its larger versions come only in formats QuickTime doesn't play.

`nativeMessaging` is an optional permission, asked for on that page only. Where a policy blocks it, the page gives you a Terminal command for the video instead. Until Chrome next restarts Scout's background worker after you press Allow (usually within a minute of quiet), YouTube saves run in a tab of their own.

### Grab table (replaces [Instant Data Scraper](https://chromewebstore.google.com/detail/ofaokhiedipichpaobibbnahnkdoiiah))

Point at a table or a repeating list and click, or press Enter for the one Scout outlined. ↑ and ↓ choose between nested lists; Esc quits. The rows come up in a sheet: rename or drop columns, then **Save CSV** (to `Downloads/Scout tables/`) or **Copy** into a spreadsheet.

- **Every row carries its source**: the page's address, the time it was read and, unless you untick it, an Internet Archive copy. Only the first page of a multi-page grab is archived, and only public addresses.
- **Get next pages** follows the site's own "next" link, 20 pages a press with a pause between. A list with no next link gets **Scroll for more**.
- Cells written to run as spreadsheet formulas (`=HYPERLINK(…)`) are saved as text.

**Limits:** 20,000 rows and 60 columns. Next pages that are built by scripts can't be read from here. Columns the page never named are called after its markup, so some need renaming. A page with no real table may offer a poor guess; point at a row instead.

### What it's built with (replaces [Wappalyzer](https://www.wappalyzer.com))

About 7,100 technologies, from [enthec/webappanalyzer](https://github.com/enthec/webappanalyzer), the open continuation of Wappalyzer's fingerprints. Matched on this machine against script addresses, JavaScript globals, meta tags, page elements, cookie names and response headers.

**It also feeds Sibling shops.** Scout remembers the build of each shop that carries IDs. A shop that shares both an ID and a build with one you saw under another name gets a soft flag, and only when the page already looks suspicious. The same build alone never flags: half the shops on the web run the same three things.

**Limits:** page source, stylesheets, DNS and certificates aren't read, so the open list's rules for those don't fire. Headers are known only for pages loaded after Scout started.

### Color picker (replaces [ColorZilla](https://www.colorzilla.com))

Chrome's own eyedropper, which samples anywhere on the screen. The hex is copied at once; RGB, HSL and OKLCH are a click away, with WCAG contrast against black and white and your last 12 colors.

### Font finder (replaces WhatFont)

Point at text for the font, size, weight, line height and color. CSS lists the fonts a page asks for; Scout measures the text to name the one that was drawn, and says where a web font came from. Click to pin the card and copy the CSS.

### Front-page bylines (replaces [New York Times Byline Restorer](https://chromewebstore.google.com/detail/new-york-times-byline-res/gfiejlblkeelpnbmknocgaedclbimdja))

Puts writers' names back under headlines on the homepage and section pages. Names come from the page's own data first, then the section's RSS feed, then the byline tag in each story. Found names are kept for a month, and Scout stops asking for half an hour if the Times refuses. **Hide "min read"** is a second switch, off by default. A story the Times or another extension already signs is left alone. Drawn as the original drew it: the names alone, in the Times' own gray serif. Written from scratch; no code from the original.

The same runs on AP, CNN, the BBC, the Guardian, NPR, USA Today, NBC News, CBS News, ABC News, Fox News, Al Jazeera, the Washington Post, the Los Angeles Times, Politico, Le Monde, El País and Der Spiegel (`src/shared/newsrooms.js`). There, stories are recognized by the shape of their address, and names come from each story's own page: its JSON-LD, then its author tags. Only people are named; a story credited to a desk, a wire or the outlet gets no line. Reuters, Bloomberg, the Wall Street Journal and the Financial Times are left out because their bot checks would likely turn the requests away.

### View image (replaces [View Image](https://chromewebstore.google.com/detail/view-image/jpcmhcelnjdmblfmjabdeclccemkghjk))

Puts the button Google removed in 2018 back on the opened picture, with the picture's size. It goes to the full file even while Google still shows its small copy, and sends no referrer, since many sites refuse a picture asked for from Google. When the original's address can't be worked out, no button appears.

**Limits:** ten Google domains, the same as Scout's other search tools. The picture is found by what it is (the biggest one linking out to its page) rather than by Google's class names, which change.

### Save image as PNG or JPG (replaces Save Image as Type)

Right-click a picture, choose **Save image as PNG** or **Save image as JPG**, and it lands in Downloads. WebP, AVIF, GIF and SVG are converted on your computer. A file that already is what you asked for is saved untouched, so its quality and Content Credentials survive. On Google Images, the opened picture saves from the original site and not from Google's small copy; if that site refuses, Scout saves the small copy and tells you.

Clear areas turn white in a JPG. Small SVGs are drawn at 1,024 pixels on the long side. The name comes from the picture's address, or from its description when the address is only a code.

**Limits:** 40 MB. Animations save their first frame. Converting drops camera data and Content Credentials, so check a picture before you convert it. HEIC can't be read. Some sites refuse a picture asked for outside their page. Pictures a page sets as a background, or covers with another layer, don't get Chrome's image menu; use **Capture an area**.

### Find free copy (replaces [Unpaywall](https://chromewebstore.google.com/detail/unpaywall/iplffkdpngmdjhlpjmppncnlhomiipha))

Reads the paper's DOI from the page and asks [OpenAlex](https://openalex.org), the index Unpaywall's own nonprofit runs. No key, no email address and no cookies go along; Unpaywall's own API asks for an email with each request. The answer names who hosts the copy, whether it's the published version, the accepted manuscript or a preprint, and its license, with other copies listed in the panel.

The original looks up every paper you open. Scout waits for a click; **Settings → Reading → Look for free copies as papers open** makes it automatic, and then a chip appears only when there is a free copy.

**Limits:** only pages that carry a DOI. Answers are kept three days. OpenAlex limits how much one connection can ask in a day.

## Sponsored listings

What [De-Sponsor](https://chromewebstore.google.com/detail/gdkfehnloabjkmccddnjckpnlhcdcalh) does, written fresh: paid listings, banners and all-paid carousels disappear from Amazon search, and the sponsored strips from product pages, on every Amazon country site. The selectors are data (`listings` in `data/page-rules.json`), so a redesign is fixed without a new version.

It fails open. Nothing is hidden unless results that aren't ads are on screen; if nearly everything looks like an ad, Scout assumes it is misreading the page and hides nothing; a carousel with even one unpaid pick stays; and anything hidden comes back if it turns out to be real. **Mark Scout's changes** shows what was taken away.

v0.14 runs the same machinery elsewhere, each with its own switch in Calm:

- **Google's sponsored results** fold behind one line, like the AI Overview; **Show** brings them back. Nothing folds until a real result is on screen.
- **Walmart, Target, eBay and Etsy** search results. eBay pads its label with hidden letters, so Scout reads what's visible.
- **Taboola, Outbrain and similar** blocks under articles, unless the block holds a story.
- **Sponsored posts** on Facebook, Instagram, LinkedIn, Reddit and X. These are best effort: the sites disguise the label and change it often.

The marks these sites leave on their ads were checked against AdGuard's published filter list (21 December 2026); the rules are Scout's own. Ordinary banner ads are left to an ad blocker.

### Sponsor reads on YouTube

Scout skips the sponsor segments volunteers have marked in [SponsorBlock](https://sponsor.ajay.app/), and says so in the player with an **Undo**. The request carries a four-character prefix of the video ID's hash, which dozens of videos in the database share, and Scout picks out yours locally. SponsorBlock sees your IP address and that prefix. Off switch: Settings → Streaming and recipes → YouTube. Segment data is SponsorBlock's, CC BY-NC-SA 4.0.

## Where this came from

Platforms read Content Credentials at upload, usually strip them, and put their own conclusion in the page's data. Scout reads both ends.

- **One line per post.** On YouTube, TikTok, Instagram, Threads and Facebook, a line under a labeled post says what is claimed and by whom: the creator, the platform, or the signer of the file. X, LinkedIn and Pinterest are read from the visible label only, so the line can't say who applied it. A post with no label gets no line, because a missing label proves nothing. The panel counts how many of the posts it read carry a label, so an ordinary feed shows "None of the last 30 posts". The switch is in Settings; the lines are off in Quiet mode.
- **Check every image** (Understand). Reads the credentials and AI metadata of the images and video files on the page, and marks only the ones that say something.
- **Look for a watermark.** After an image check, Scout can look for Adobe's TrustMark on this device. The first use downloads two models from Adobe (95 MB in all), checks each against a known SHA-256 and keeps them. With an Adobe API key in Settings, a found watermark is used to fetch the lost credentials, which sends that image to Adobe. Without a key, nothing is sent and Scout links to Adobe's own inspect page.
- **Contradictions.** A file signed as AI on a post with no AI label, or a file signed as a camera capture on a post labeled AI, is flagged in the panel.
- **Label history.** Posts you save with **Cite + archive**, **Watch for edits** or **Save evidence** are re-read once a day without cookies. Scout notes when a label appears, changes or goes away.

## Daily Rothko

A new tab is a plaster-white page (`#F2EEE6`) with one Rothko centered on it, and nothing else. It stays that color in dark mode. The painting looks hung: its edge is softened by about a pixel, and a faint warm shadow falls below it, following torn paper where there is any. Point at the painting for its title and date; click it for the National Gallery of Art's page about it.

- **381 works**: all 202 paintings in the Gallery's collection, the largest public holding of Rothko, and 179 works on paper made with paint, from the 1920s to 1970. Pen and pencil drawings and sketchbooks are left out. Settings → New tabs can keep to the 129 from 1947 on, when the figures were gone and the color had started to float.
- **No repeats.** The works are shuffled like a deck, and all of them are shown before any comes round again. Tabs opened together each get their own.
- **Where the pictures live.** Rothko's work is under copyright, so this repository holds only titles, dates and the Gallery's picture IDs (`data/rothko.json`, from its CC0 open data). Each picture is fetched from `api.nga.gov` the first time it's needed, without cookies or a referrer, and kept in the browser; two are fetched ahead so the next tab opens at once. The Gallery sees your IP address and which painting. After all of them have been shown, nothing more is fetched. One receipt a day counts them.
- **No pale rims.** About a third of the Gallery's photographs include a strip of the white sheet behind the work. Scout makes that strip clear, so the wall shows through, and leaves the work itself alone. A picture whose edge is mostly paint or cream paper isn't touched.
- **Offline**, a new tab shows a painting already kept.

**Limits:** the Gallery serves works in copyright at up to 900 pixels on the long side, so a very large window shows the painting smaller than it could be, and a sharp screen shows it slightly soft. Chrome allows one extension to replace the new tab page and fixes that in the manifest, so the switch in Settings can't remove it: off, Scout passes the tab to Chrome's own new tab page. In Brave, off gives a blank page, because Brave's own page may not be reachable that way. The first time, Chrome may ask whether to keep the change; changing it back there turns Scout off entirely. Incognito windows keep Chrome's own page.

To refresh the list: `node scripts/update-rothko.mjs`.

## Layout

```
manifest.json
rules/                  DNR rulesets: gpc, easyprivacy and easylist (block, allow and redirect; generated), surrogates (Scout's own stand-in redirects)
web_accessible_resources/  stand-in scripts from uBlock Origin (GPLv3)
data/entities.json      tracker domain → owning company (generated)
dist/                   bundled dependencies: autoconsent, tldts (generated, committed)
scripts/update-lists.mjs  refreshes rules/ and data/ from upstream (needs network)
local-config.json       your own keys (OMDb), gitignored; see local-config.example.json
scripts/build.mjs         rebuilds dist/ from node_modules (offline)
scripts/rule-canary.mjs   nightly check that page rules still match live sites
src/shared/             pure logic: ladder, tripwire, trust, tracker naming, checkout, payee, siblings, wallet (unit-tested)
src/background/         service worker, storage, memory, network lookups; guards.js (guard handlers, downloads, tools), activity.js (activity log, daily totals); money.js (checkout integrity, who gets paid, sibling shops, wallet requests and phishing lists)
src/content/            zap.js (the zapper, injected on demand); recipes.js, wiki.js, ratings.js, snip.js (the area picker, injected on demand); main-world.js (GPC, fingerprint hooks, clipboard and notification guards); page.js (stakes, page fields, shop facts); guard.js (links, affiliates, dates, dark patterns, wallet, Gmail, x-ray, notes); calm.js, consent.js, spoilers.js, threads.js, slop.js, feeds.js, farble.js (all bundled to dist/)
src/background/research.js  research tools: citations and DOI lookups, archive history and dead-page rescue, transcripts, zaps, clean links
src/background/origin.js    where this came from: the page check, watermark recovery, contradictions, label history
src/content/origin-main.js, origin.js, pagecheck.js  platform labels from page data, the line under a post, marks on images
src/background/video.js, src/offscreen/video-entry.js, src/shared/video.js  saving videos: finding the stream, joining it, naming it
src/video/              the one-time setup page for YouTube
helper/                 the Mac helper that runs yt-dlp, and its installer
src/transcript/         the transcript view (side panel or tab)
src/sidepanel/research-tools.js  the panel's research tools
src/shared/grab.js, techstack.js, color.js, fonts.js, bylines.js, newsrooms.js  the page tools' logic; src/content/ has the page side of each, src/sidepanel/inspect-tools.js the panel's
src/background/tech.js, grab.js  what a site is built with; saving and archiving grabbed tables
data/tech.json          technology fingerprints (generated)
data/clearurls.json     ClearURLs' rules (generated: rules/clean-urls.json via scripts/clean-rules.mjs)
src/background/kit.js   everyday tools: ratings and Wikipedia lookups, page capture (debugger protocol), tab recording
src/capture/            the capture page: screenshot editor, video trim and GIF, screen recorder, joining tab PDFs (bundled to dist/capture.js with gifenc and pdf-lib)
src/report/             the weekly page
src/newtab/             Daily Rothko, the new tab page; src/shared/rothko.js deals the paintings, data/rothko.json lists them (generated by scripts/update-rothko.mjs)
src/stop/               the stop page for IP-logging links
src/offscreen/          model calls: Anthropic SDK and Chrome's Prompt API
src/sidepanel/          the panel (layout.js its screens, desk.css its look)
src/shared/desk.js      what the desk says and suggests for a page
src/shared/impostor.js  the swapped letter in a lookalike address
src/content/cover.js    the cover over a fake login
fonts/                  Newsreader, under the SIL Open Font License
tests/                  node:test
```

Generated files are committed, so **Load unpacked** works straight from a clone. To change anything:

```
npm install
npm test               # unit tests
npm run build          # after bumping autoconsent, tldts or the Anthropic SDK
npm run update-lists   # every few weeks: fresh EasyPrivacy and Tracker Radar
```

## Cloud checks

Off until you turn them on. In the panel, open **Settings**, paste an Anthropic API key, and turn on **Check uncertain logins and payments**. Settings save as you change them.

- **Models:** Claude Haiku 5.5 for routine work (quick page checks, spoiler context). Claude Opus 5.5 for critical reasoning: Ask Claude (high effort) and bot-pattern analysis. Both are configurable.
- **Cost:** a quick check sends about 1,000 tokens and gets back a few hundred, under a tenth of a cent on Haiku 5.5. Asking Claude about a page on Opus 5.5 costs a cent or more, depending on the page. The panel shows today's count and spend, and each receipt carries its own cost.
- **Cap:** 25 quick checks a day by default. Asking Claude about a page isn't capped, since you click it yourself.
- **Refusals:** Opus and Sonnet requests opt into server-side fallback (`fallbacks: "default"`), so a safety decline is retried on another model. A refusal that still stands becomes an info note, never a warning.
- **Where it runs:** model calls happen in an offscreen document, not the service worker. The SDK is 300 KB, and slow calls outlive the worker's idle timer there.
- **What's sent:** the evidence object in `src/shared/assessment.js`: host, registration date, what the page asks for, Scout's local signals, and the page's title, description, headings, field labels and form destinations. Emails and long numbers are redacted. Investigate adds visible text. Values typed into fields are never read.

## Page rules

What the calm layer hides lives in `data/page-rules.json`. A copy ships with Scout; once a day Scout fetches the latest from this repo (`raw.githubusercontent.com`, no personal data, a receipt each time) and validates it. Rules can only hide things: CSS selectors and short text patterns, never code. Each selector is applied on its own, so a broken one fails alone.

When a site changes its markup and something reappears, edit `data/page-rules.json` on GitHub (bump `updated`), commit, and every install picks it up within a day, or at once with **Check for rule updates**.

Two things notice when that happens. In the browser, each page load on a site a rule is written for (YouTube for Shorts, Google search for AI Overviews, Reddit threads for Census) records whether the rule found anything; ten misses in a row over two weeks shows the rule in the Calm section as probably broken. On GitHub, a nightly job (`scripts/rule-canary.mjs`) loads live pages and opens one issue, labeled `page-rules`, when a rule matches nothing, then closes it when everything matches again. A bot check or a failed load counts as blocked, which says nothing about the rule.

## Design rules

- **Local first.** Tier 0 (lists, rules) and Tier 1 (heuristics) run everywhere. Tier 2 is Gemini Nano on the device. Tiers 3 and 4 are cloud models, called with your own key.
- **Escalate on stakes × uncertainty.** A cloud check runs only when the page asks for a password or a card, the local signals are mixed, and nothing is decisive either way.
- **The model can add suspicion, never remove it.** Deterministic red flags stand regardless of what a model says, which blunts pages written to talk the model out of a warning.
- **Cloud calls get extracted fields, never page HTML, cookies or form contents.** Every call gets a receipt.
- **Defer to Chrome, then cover its gaps.** Where Chrome has a native check (Safe Browsing, its on-device scam detection, the C2PA and SynthID checks announced at I/O 2026), Scout relays Chrome's finding in its field notes. It also runs its own check wherever Chrome's coverage stops: metadata Chrome doesn't read, non-Google watermarks, sites and media types Chrome skips.

## Interface

**The desk** (v0.18) is one screen where nothing moves; in v0.20 it became **instruments**, a wall of icon tiles in mixed sizes, some of which show something. Two typefaces divide the work. The serif (Newsreader) is Scout talking; the system font is something you press. Both load from the extension itself, since a privacy tool shouldn't announce itself to a font CDN. The mark is a rider on horseback, an old-world scout. In the toolbar it is a bare glyph like Chrome's own: no tile, transparent, the full 16 dp, in Chrome's toolbar-icon gray (`#474747` light, `#C7C7C7` dark). Chrome doesn't tell extensions which mode its toolbar is in, so Scout ships the set for a dark toolbar. Settings → Chrome → Icon color switches to the light-toolbar set, or to Automatic, which follows light or dark mode as pages report it. A custom color theme tints Chrome's own icons, which an extension can't follow.

- **The desk.** Tiles that show something, each of which you can also press:
  - **Capture**, the largest: your last picture, for the day Scout keeps it, under the button that takes the next one.
  - **The dial**: trackers and ads stopped on this page, one tick each up to forty. Opens **What Scout saw here**, with the checks and everything that left the browser. It reads **Off** while blocking is paused.
  - **Scout's line** about the page.
  - **Type**: the last font you found, in its own letters. The page where you found it draws them and Scout keeps the picture, since the panel can't load another site's font.
  - **Color**: the last one you picked.
  - **The week**: trackers and ads stopped each day, today in blue. Opens the weekly report.

  The rest are icons: full page, record, Ask Claude and Cite, which never change, and three for **Understand**, **Keep** and **Fix**, which offer whatever suits the page and turn blue when that isn't their usual tool. **Today**, **Settings** and **All tools** are at the top right.
- **Point at a tile**, or tab to it, and Scout's line gives way to its name, what it does and what it sends. A small ring marks every tile that sends something off the computer.
- **Drawers** list every tool in a fixed order. One that doesn't suit the page says "not on this page" and stays put. An answer takes the whole panel until you close it. A row of icons at the foot reaches every drawer from anywhere but the desk; from the desk, go through **All tools**. **Esc** goes back to the desk and **/** opens Find, which searches tools and settings together.
- **Color means trouble.** Amber is doubt. Red is a stop, and it turns the whole panel red, with **Leave this page** above Capture. On either, the instruments make room for the reasons, and Capture moves below them. A small doubt that doesn't make the page a warning is counted under Scout's line and listed under **What Scout saw here**. The color follows you into the other screens until you leave. A stop has no dismiss; trusting the site takes a second press.
- **The cover.** New in v0.18: a page caught impersonating a site you protect, or asking for a wallet's recovery phrase, is covered whole before you can type into it. **Leave this page** is the big button; **I know this site** asks again before it lets you through. Young domains, odd shops and other warnings only color the panel. Switch: Settings → Protection → **Cover fake logins**.
- **Every tool says where its data goes** before you use it: a ring and a line on the desk; in the drawers, an outbound chip naming what is sent and to whom ("Domain to Wikidata"), or an AI chip ("Page text to Claude"). The tool list is one file, `src/shared/tools.js`.
- **Capture first.** The largest tile on the desk repeats your last kind of capture (an area, to begin with); the small button on it lists the rest. It becomes **Stop recording** while a tab records. Page tools (captures, area pick, recording, zap) close the panel before they run, so the page is clear and full width; a saved PDF or a failure is reported by a Chrome notification, and images open in the editor. They are also on the toolbar icon's right-click menu, the page's right-click menu, and the shortcuts. While a tab records, a small bar at the bottom left of the page shows the time and **Stop** (its × hides it; the bar is in the recording).
- **When to look.** The toolbar icon shows a blue dot when there's something new in Today you haven't seen (Balanced and Watchful); opening the panel clears it. A stop on a tab you aren't looking at, or a watched story edited without saying so, also raises a native Chrome notification (on macOS, in Notification Center): at most one of a kind every ten minutes and six a day. Clicking one brings you to the tab. Both have switches under Settings → Protection.
- **On the page:** Scout's notes, recipe cards, rating chips and warnings share one set of tokens (`src/content/ui.js`) and carry the rider. A card drawn on a page only ever warns. A page can fake a Scout card, but it can't draw in the side panel or the toolbar, so "nothing found" appears only there.
- **Badge:** an amber `•` for a note, a red `!` for a stop, a blue `•` for something unseen, `REC` while recording; on Watchful, the block count on quiet pages.

## Governing it

Scout runs on its own. What you decide is how much it says.

- **Mode** (Settings, top; **What each mode does** shows the full table): **Quiet** protects silently and speaks only to stop harm. **Balanced** (default) marks what matters on the page and says hello once per site. **Watchful** adds a block count on the icon and a note on every new site. Protection is the same in all three. Each guard also has its own switch, and changing the mode resets those to the mode's defaults.
- **Visible where it matters:** warnings appear on the page beside what they're about. That covers the poisoned clipboard, the swapped address and the paused download, plus the date on the old story, the `$` on the paid link and the note on the tracked email.
- **Mark Scout’s changes** (**Alt+Shift+X**, or Fix): outlines on the page everything Scout blocked, emptied, folded or marked. Blocked ad frames, which Chrome collapses, get a placeholder of their original size so you can see what was there. Press again to put the page back.
- **Reload without Scout** (Fix): reloads the site with Scout's blocking and marks off, for comparison. Restore from the banner; it also ends when you leave the site or after five minutes.
- **Today:** every intervention, warning and tool you used, in plain sentences, newest first. Routine work (trackers, ads, banners) is counted on the **Weekly report**, a page of daily totals: companies blocked most, sites with the most to block, guards that stepped in, and everything that left the browser.
- **Updates:** Scout checks the repo's manifest once a day and shows a banner when a new version is out (`git pull`, then reload). Page rules update themselves daily.

## Known limits

- Ad blocking is network-level only; uBO Lite's cosmetic filters (hiding empty ad slots) aren't included.
- If Chrome has idled the service worker, early tracker events on a page can arrive before Scout is listening. They're still blocked, and the panel counts them as "blocked before Scout could name them."
- Large data files load on first use. Bundling them into the service worker kept Chrome from delivering navigation and rule-match events to it.
- Once, in testing, a page opened in the first moment after install showed no blocks at all, which suggests Chrome hadn't loaded the rules yet. It didn't recur.
- The Gemini Nano tier is wired and feature-detected but untested on real hardware: headless Chromium reports the model as downloadable and can't run it.
- The API key sits unencrypted in the extension's local storage unless you tick **Forget the key when Chrome closes**, which keeps it in memory only. Don't load Scout into a shared Chrome profile.
- Reddit blocked logged-out `.json` requests in May 2026 and is closing its public API through March 2027. Census works from the page you're reading; profile lookups depend on your logged-in session still being served, and stop the moment Reddit returns 403 or 429. Reddit's markup changes; the e2e fixture pins what Scout expects.
- SynthID has no public API, and Chrome gives extensions no way to read its own SynthID check; Scout points to Google's tool instead.
- `'wasm-unsafe-eval'` is in the extension's CSP so c2pa-web can compile its WASM. It permits WebAssembly only, not JavaScript eval.
- Chrome gives extensions no access to TLS certificates, so trust is tied to domain registration rather than the certificate.
- Evidence captures the page's HTML as rendered and a screenshot of the visible part. Images and styles from other servers aren't inside the archive. Scout checks that a timestamp answers its own hash and nonce; the authority's signature is checked with openssl, not in the browser. The evidence signature is Scout's own format, not WACZ's signing spec.
- Watched stories are fetched without cookies, so a story behind a paywall may only be comparable as far as its free text goes.
- The stop page for IP-logging links is a web-accessible page, so a site could tell that Scout is installed by probing for it.
- The wallet pause talks to the page's own world through `postMessage`, which a page can see and forge. A drainer written to target Scout could skip the pause; the wallet's own prompt still appears. Treat the pause as a second pair of eyes, not a lock.
- Who-gets-paid reads the merchant name from hosted checkout pages whose markup Scout's tests can't load (stripe.com and paypal.com are HSTS-preloaded, so the local test server can't stand in for them). It looks for "Return to…" and "Back to…" links, business-name elements and the page title, in that order; if a provider changes its markup, the check goes quiet rather than wrong.
- Checkout integrity sees a skimmer that runs in the shop's own page. One that obfuscates the card number beyond base64 (XOR, encryption) before sending it gets past the leak check; the hidden-frame check still applies.
- v0.14's paid results and posts were checked on modeled pages only: Google, Walmart, eBay and Etsy turn automated browsers away, and the feeds need a sign-in. SponsorBlock's live answers were read; skipping was tested on a stand-in video.
- View image was only checked against a stand-in for Google Images. Find free copy was checked against OpenAlex itself, on stand-in paper pages.
- The page tools were checked on live nodejs.org, GitHub, RubyGems, crates.io and PyPI pages. Of the other newsrooms' bylines, Al Jazeera's were checked live and CNN's and NBC News' against their real pages; the rest are modeled on their addresses. Amazon's listings were checked on real search and product pages, and the “best of” line on a live NBC Select gift guide. Times bylines were only checked against a stand-in for nytimes.com, and the color picker with a stand-in for Chrome's eyedropper.
- YouTube's label data was checked on 14 real watch pages in December 2026 (AI and unlabeled videos; no camera-captured or signed one turned up). The TikTok, Instagram and Threads fields come from other open-source projects' code and have not been checked against the live sites. If a field is wrong or moves, the line goes missing. Instagram's "Captured with a camera" is read from the visible label, since its data field isn't known.
- Saving videos was tested with real MP4, HLS, encrypted HLS and DASH files on a local server. A real Bluesky video and Google's sample HLS and DASH streams were saved from their own servers, through a stand-in player, in December 2026. X, Instagram, TikTok, Reddit and news sites haven't been tried live. For YouTube, everything but the final download was, and the helper hasn't run on a Mac yet.
- Facebook's label data is known from another project's notes (October 2026) and Facebook's own scripts. Matching a label to the right post goes by its links and pictures and was tested on a stand-in page. Label history doesn't cover Facebook posts.
- YouTube Shorts get no line on the page; the panel shows the label instead.
- TrustMark is the only watermark Scout reads. Its models and Adobe's lookup were tested with stand-ins, not with Adobe's real files or service.
- A saved post that its platform hides from signed-out visitors can't be checked daily. Scout checks its label when you open it.

## Roadmap

1. ~~Shield, GPC, Tripwire (local), badge, receipts, memory~~
2. ~~EasyPrivacy, consent-banner auto-reject, the full Public Suffix List, Safe Browsing state~~
3. ~~Escalation engine live: Gemini Nano tier, Claude tiers, daily budget meter, Investigate~~
4. ~~Census: Reddit thread coordination scoring~~
5. ~~Provenance: c2pa-web reading, IPTC and generator labels, original-file retry for Google-hosted images~~ (relaying Chrome's own SynthID/C2PA result has no extension API yet)
6. ~~Ask Scout (right-click links and text), fine print reader with quote checking~~
7. ~~Guards (clipboard, wallet, downloads, session recorders, links, notifications), page marks, x-ray, modes, activity and weekly page, evidence, citations, outlet card, opt-in fingerprint defense, forget-on-close, honest titles, feed limits~~
8. ~~v0.5: a second witness for the ledger, stand-ins, IP-logging links, research mode, WACZ and RFC 3161 evidence, watched stories, rule-rot checks~~
9. ~~v0.6: checkout integrity, who gets paid, sibling shops, wallet requests~~
10. ~~v0.7: everyday tools (recipe filter, Wikipedia first, ratings, page capture, screenshots and recording)~~
11. ~~v0.8: research tools (citations, archive history, transcripts, zapper, clean links, reject-all for unknown banners)~~
12. ~~v0.10: page tools (table grabber, what it's built with, colors, fonts, Times bylines)~~
13. ~~v0.11: where this came from (platform labels, whole-page credentials check, watermark recovery, contradictions, label history)~~
14. ~~v0.12: sponsored listings on Amazon, bylines on more front pages, who gets paid in “best of” lists~~
15. ~~v0.14: Google's sponsored results, four more shops, “around the web” blocks, sponsored posts, YouTube sponsor reads~~
16. ~~v0.15: save a video (files, HLS and DASH in the browser; YouTube through yt-dlp)~~
17. ~~v0.19: Daily Rothko on new tabs~~
18. Brand claim vs. official site (Wikidata), arrived-from-an-ad and AI-answer shop links, after-purchase re-checks
19. Trace a quote to its earliest source (a paid Claude search; opt-in)

## Licenses of bundled data

- EasyPrivacy rules: GPLv3 / CC BY-SA 3.0 (EasyList authors), via uBlock Origin Lite (GPLv3)
- Tracker Radar entity map: CC BY-NC-SA 4.0 (DuckDuckGo), fine for personal, non-commercial use
- EasyList rules: GPLv3 / CC BY-SA 3.0, via uBlock Origin Lite
- Stand-in scripts in `web_accessible_resources/`: GPLv3 (uBlock Origin, Raymond Hill)
- AI-site list: CC0 (laylavish/uBlockOrigin-HUGE-AI-Blocklist)
- autoconsent: MPL-2.0 (DuckDuckGo) · tldts: MIT · Anthropic SDK: MIT · c2pa-web: MIT (Adobe) · ONNX Runtime Web: MIT (Microsoft) · TrustMark: MIT (Adobe; decoder reimplemented, models downloaded on use) · jsQR: Apache-2.0 · gifenc: MIT (Matt DesLauriers) · pdf-lib: MIT · Mediabunny: MPL-2.0 (Vanilagy)
- Recipe-card class names: from Recipe Filter (sean-public/RecipeFilter, GPLv3)
- Technology fingerprints: enthec/webappanalyzer (GPL-3.0), in `data/tech.json`
- Clean-link rules: ClearURLs (ClearURLs/rules, LGPL-3.0), in `data/clearurls.json`
- Citations: doi.org content negotiation (Crossref, DataCite), queried live, not bundled
- Ratings: OMDb API (your key), Wikidata (CC0) and IndieWire's site search, queried live, not bundled
- Honest titles: DeArrow API (sponsor.ajay.app), queried live, not bundled
- Test images in `tests/fixtures/`: Source Kit samples, Apache-2.0
- Daily Rothko's list: National Gallery of Art open data (CC0); the pictures are fetched from the Gallery and not bundled
- C2PA trust list: c2pa-org/conformance-public
