# OHS Store

The online store for the Ottawa High School (OHS) Store: a storefront for students and families, plus a private dashboard where Mr. Setzer and his student team run everything without touching code. It runs on a small Node.js server with no dependencies to install.

---

## What's included

**Storefront** (`/`)
- A premium red/black/white storefront: a full-bleed hero with a live-rendered hoodie, a scrolling strip of the real Cyclones artwork, the product lineup (hover a card to see the back print), an "about the class" section, the design gallery, Design Studio services, the holiday collection and how-it-works. Sections animate in as you scroll; everything is responsive down to phone width.
- **Realistic product rendering** (`public/js/art.js`; overlays in `public/js/ui.js`): garments and gift items are drawn as lit, shaded SVG illustrations with fabric grain, seams, ribbing, folds and drop shadows. The artwork printed on them is always one of the store's real design files, blended like ink on cloth with a slight fabric distortion. Uploaded product photos replace the drawing wherever one exists.
- **Customizer** with a live front/back preview: blank, color (White, Red or Black), front print (chest, full front or none), an **optional** back print (off by default; only shown if the customer adds it), size, print placement (with placement diagrams), front and back design (or "Other" with a description), quantity and notes. A progress bar tracks the steps, the price updates as you choose, and on phones the preview and price bar stay within reach.
- **Easy ordering in four steps: Choose → Customize → Preview → Checkout.** The home page opens with three clear starting points (shop, customize, request a custom design). Every page in the flow shows which step you're on. The customizer starts with a real design already on the shirt, counts the choices left, and points at anything missing. Before anything goes in the cart, a **Preview** shows the front and back exactly as ordered, every choice with a "Change" link, and the full price with "nothing added at checkout". Cart items can be edited later.
- **Choosing is visual**: every shirt style, color and print-placement option is drawn with the shopper's own color and artwork on it, so they see the result before they click. "Start over" resets the customizer (with Undo), and the last few designs a shopper built appear as "Pick up where you left off" on the home and shop pages (saved only in their browser).
- **Zoom and close-ups**: tap any preview, cart picture or design tile to inspect it full-screen (pinch, scroll, double-tap or +/− to zoom up to 5×, drag to pan), including close-ups of the artwork file itself.
- **Cart always in reach**: adding something opens a cart drawer with Checkout right there; the header cart opens the same drawer, and on phones a floating "View cart · $total" button follows you while you shop.
- **Clear forms**: checkout asks only for name, email and phone (an optional note is tucked away). Mistakes are explained under the field that needs fixing. Confirmations show the order, the number (with a copy button) and what happens next.
- **Holiday collection**: gifts and ornaments (ornament, mug, tote, framed print, card) printed with Cyclones designs, with optional personalization, plus ready-made apparel bundles. Setzer controls every item from the dashboard.
- **Design Studio**: a dedicated section for the graphic design class. Customers pick a project type (team apparel, logo/branding, gifts & ornaments, posters & signage, other), describe the idea in their own words, optionally add up to 3 pictures, and leave contact details. Project name, quantity, date and garment are optional extras. They get a free quote they can accept online.
- **Cart and checkout** (name, email, phone, notes). No customer accounts.
- **Order tracking** by order number + email, with a status timeline and messages from the store.

**Owner dashboard** (`/admin`)
- **Overview**: revenue, orders, average order, 30-day revenue chart, order status counts, popular items, designs and sizes.
- **Orders**: search, filter by status, update status, mark paid, adjust the price with a reason, message the customer, keep private notes, export to a spreadsheet (CSV), remove a customer's personal details.
- **Approvals**: orders with "Other" designs or bring-your-own apparel wait here for approve/decline. Design and accessory requests get a price and message, or a decline.
- **Products & pricing**: garments (name, price, description, for sale, badges, product photos), print sizes and prices, sizes (with optional extra charge), colors.
- **Designs**: rename, choose front/back, show/hide, upload or replace artwork, add new designs.
- **Holiday collection**: turn on/off, title, subtitle, order-by date, apparel bundles (garment + print + designs + optional price) and gift items (item type, design, color, price, personalization prompt, show/hide, real photo upload).
- **Store settings**: open/close the store, announcements bar, "about the class" text, contact email, pickup and payment text, turn custom requests on/off.
- **Edit the website**: the owner's view of the home page. Change the headline, button and hero designs; move, hide and re-title every section; pick featured designs; add up to 6 of your own "spotlight" blocks (headline, text, design, button, color). A live preview (computer or phone size) updates as you type; nothing goes live until **Publish changes**. While signed in, the storefront shows a small "Team view" bar with **Edit this page**.
- **Team** (owner only): add students with their own 4-8 digit code, switch them off, give out new codes, make someone an owner. Students can run orders and edit the store and website; only owners can manage the team, download backups and the CSV, or erase customer details.
- **Activity**: every sign-in and change, with who did it and when.
- **My account**: change your own code; owners also get the backup and CSV downloads.
- **Cyclone Sam**: a helper in the bottom-right of the dashboard, with a one-minute tour on each person's first sign-in. Sam proposes changes and makes them only after **Do it**, each with **Undo** and logged in Activity. Everything about Sam is on the owner-only **Sam's brain** page and can be changed any time: brain (automatic / Claude / Google / offline), keys with a **Test it** button, how many messages Claude may answer before Sam moves on (default 3; 0 = no limit), what students get (smart Sam / offline Sam / no Sam), personality (friendly / short / fun), the owner's own instructions for Sam, and usage this month:
  - **Offline** (always available): runs in the page with no AI service, internet or key. Understands set phrases ("close the store", "set the Hoodie price to 32", "add an announcement: ...", "change the headline to Go Big Red", "hide the about section", "add a block about senior hoodies", "rename Cyclone 4 to Storm Logo", "mark OHS-ABC1234 paid", "add Ava R. to the team"), tolerates typos, answers questions from live data ("what should I do?", "who hasn't paid?", "best sellers") and explains any task with a **Show me** button.
  - **Google Gemini** (free key from aistudio.google.com/apikey) or **Claude** (`claude-opus-5-5`, paid Anthropic key): Sam understands open-ended requests and can propose edits to any store section (settings, announcements, products, sizes, colors, prints, designs, holiday, website) or orders. The server checks every proposed change with the same validators as the dashboard before showing it. The AI receives the store's catalog, layout, totals and order numbers/status/items, never customer names, emails, phones or notes. Keys are stored only in `data/store.json`, never sent back to the page, and left out of backups.
  - **Claude starter**: paste a Claude key into `sam-starter-key.txt` (next to `server.js`) and the owner's first N Sam messages (default 3, set by `prompts:` in that file) go to Claude; after that Sam uses the Google key if saved, otherwise offline. Anyone with the folder can read that file, so use a key with a low spend limit and delete it afterwards.
- **Pictures in Sam**: attach (📎), drag or paste a picture into Sam's chat. In smart mode the AI sees a 1024 px copy and returns a placement plan (`new_design` with name, group and front/back, `replace_design`, `product_photo` or `holiday_photo`), which the server checks against the catalog; in offline mode Sam asks button questions (and reads hints like "photo of the hoodie" or "new design called ..."). On **Do it** the dashboard creates or updates the right catalog entry and uploads the full-size file through the normal image API, then offers **Show me** (highlights the item), **See it on the store** and **Undo**. Replaced pictures stay on disk so Undo can put them back (`POST /api/admin/images` with `restore`).
- **Orders** also show one big **Next step** button (Approve → Start printing → Ready for pickup → Picked up) and **Mark paid**, each with Undo; every dashboard save offers **Undo** for a few seconds.
- **Photos** uploaded for products and holiday items are turned upright, resized to 1600 px and saved as WebP in the browser before upload (phone photos up to 40 MB work). Design artwork is kept exactly as uploaded, with a warning if it is under 1500 px.

The catalog starts with every product, option and price from the original "OHS Store Custom Order Form" Google Form.

---

## Run it on your computer

**Easiest:** double-click `Start OHS Store` (Windows) or `Start OHS Store (Mac)`. It checks for Node.js, starts the store on port 3001 and opens the browser straight at the dashboard sign-in. The first time, it asks the owner to pick a 4-digit code; after that, typing the code is all it takes. `START HERE.html` walks through it in plain English. The manual way:

1. Install **Node.js 20 or newer** (built and tested with Node 24) from <https://nodejs.org>. Nothing else is needed: there is no `npm install` step.
2. In this folder, run:

   ```bash
   node server.js
   ```

3. Open <http://localhost:8740> for the store and <http://localhost:8740/admin> for the dashboard (the double-click start files use port 3001).

### Signing in: codes, not passwords

Everyone signs in with **only a code** (4 to 8 digits). Codes are unique, so the code says who is signing in. They are stored only as salted scrypt hashes.

- **First start on this computer:** `/admin` shows *Welcome!* and asks the owner to pick a code. This set-up screen only works from the computer running the store (127.0.0.1 / ::1), and only while no one is on the team.
- **Hosted server:** set `OWNER_PIN` (and optionally `OWNER_NAME`) for the first start instead.
- **Forgot the owner code?** Stop the server, then double-click `Reset Owner Code` (or run `node tools/reset-owner-code.js 4829`) and start it again.
- Codes like 1234 or 1111 are refused. Wrong codes are limited to 10 per address per 15 minutes (60 per 15 minutes overall), so a 4-digit code cannot be guessed in any reasonable time. For a store on the open internet, owners may prefer a 6-8 digit code.
- Older installs that used a password are upgraded automatically: the password is removed and the set-up screen asks for a code.

## Putting it online (hosting)

The store needs a computer that is always on and runs Node.js. Static-only hosting (GitHub Pages, Google Sites) **will not work** for this version. Any of these does:

- **A district or school server** (best for privacy, if district IT will host it).
- **A small cloud server** (for example a $5–$12/month Linux VM from DigitalOcean, AWS Lightsail, Linode or Azure).
- **A Node hosting platform with a persistent disk** (for example Render or Railway with a mounted volume). Point `DATA_DIR` at the mounted volume and set `HOST=0.0.0.0` (these platforms supply `PORT` and HTTPS themselves; also set `TRUST_PROXY=1 COOKIE_SECURE=1`). Without a persistent disk, orders are lost on every redeploy.

Requirements in every case:

1. **HTTPS.** Put a reverse proxy in front that handles certificates. With [Caddy](https://caddyserver.com) the whole config is:

   ```
   store.example.org {
       reverse_proxy 127.0.0.1:8740
   }
   ```

   Then start the store with `TRUST_PROXY=1 COOKIE_SECURE=1 node server.js`.
2. **A persistent disk** for the `data/` folder.
3. **Keep it running** after reboots, for example with a systemd service on Linux:

   ```ini
   # /etc/systemd/system/ohs-store.service
   [Unit]
   Description=OHS Store
   After=network.target

   [Service]
   WorkingDirectory=/opt/ohs-store
   ExecStart=/usr/bin/node server.js
   Environment=TRUST_PROXY=1 COOKIE_SECURE=1 DATA_DIR=/var/lib/ohs-store
   Restart=always
   User=ohsstore

   [Install]
   WantedBy=multi-user.target
   ```

   Then run `sudo systemctl enable --now ohs-store`.
4. **A web address** (domain or subdomain), e.g. `store.ottawaschools.org`, pointed at the server.

To update the site later, replace the code files and restart. Never replace or delete the `data/` folder.

---

## Backups

Everything the store knows is in the `data/` folder:

| Path | Contents |
|---|---|
| `data/store.json` | Orders, requests, products, prices, designs, settings, website layout, team (code hashes) and activity log |
| `data/media/` | Images uploaded in the dashboard (designs, product photos) |
| `data/uploads/` | Reference images customers attached to requests (private) |
| `data/backups/` | Automatic daily copy of `store.json`, last 30 days |
| `data/outbox.log` | Emails the store *would* have sent (see Email below) |

- **Automatic:** a dated copy of `store.json` is saved once a day in `data/backups/`.
- **From the dashboard:** My account → *Download full backup* (owner only; code hashes are left out).
- **Recommended:** copy the whole `data/` folder to another place (district file share, cloud drive) every week, ideally automatically. These backups contain student contact details, so store them somewhere access-controlled.
- **Restore:** stop the server, replace `data/store.json` with the backup (and restore `media/` and `uploads/` if you have them), start the server.

---

## Security built in

- Sign-in codes stored only as salted **scrypt** hashes; never in plain text. Owner-only actions are checked on the server, not just hidden in the page. The site-editor preview frame is allowed only from the store's own origin (`frame-ancestors 'self'`), and drafts are passed with an origin-checked `postMessage`.
- Sign-in sessions use a random token in an **HttpOnly, SameSite=Strict** cookie (plus `Secure` over HTTPS). Sessions expire after 2 hours idle or 12 hours total, and a server restart signs everyone out. Changing a code signs out that person's other devices.
- **Sign-in rate limiting** (5 wrong tries per 15 minutes per address, plus a global limit) and rate limits on checkout, requests and tracking.
- **CSRF protection:** every change must come from the store's own pages (Origin check), and dashboard changes also need a per-session token.
- **Server-side pricing:** the browser never decides a price; checkout re-prices every item from the catalog.
- **Input validation** on every field, and all customer text is escaped when shown in the dashboard.
- **Safe uploads:** PNG, JPEG or WebP only, identified by their file contents (not the name), with size and pixel limits. SVG and everything else is refused. Customer reference images are only viewable by the signed-in owner.
- **Strict Content-Security-Policy** (no inline scripts or styles, no third-party code), plus `nosniff`, no framing and HSTS over HTTPS.
- Order and request numbers are random (not guessable), and tracking requires the matching email.
- Spreadsheet exports neutralize formula injection.

---

## Needs setup outside this code (checklist for go-live)

1. **Hosting with HTTPS and a persistent disk.** See *Putting it online*. Someone has to own the server, the domain and the certificate (Caddy renews it automatically).
2. **District IT and privacy approval.** The store collects student **names, email addresses and phone numbers**, and customers may upload images. Ask district IT / the privacy officer to approve where it is hosted, who can access it, how long data is kept, and the backup location. Check district policy and any student-privacy rules that apply (for example FERPA and state student-data laws). The dashboard's *Remove customer details* button supports a retention policy (e.g. clear details at the end of each semester).
3. **Email notifications (SMTP).** Not connected yet. Right now confirmation and status emails are written to `data/outbox.log` instead of being sent. Connecting needs an SMTP account (district Google Workspace / Microsoft 365 relay, or a service like Postmark or SendGrid) and a small addition to the `notify()` function in `server.js` (Node has no built-in mail sender, so this is the one place a library or an email service's web API would be added). Customers can already see every update on the tracking page without email.
4. **Online payments (optional).** The store currently uses *pay at pickup*; the owner marks orders paid in the dashboard. Taking cards online would need an account with a payment provider (Square, Stripe, or the district's existing system such as MySchoolBucks or RevTrak) and integration work, plus approval from the district business office.
5. **New designs added Oct 28, 2026 (28).** Ten came as full-size files (about 1250 px): Cyclone Country Football, Set the Storm Loose, Run with the Storm, Storm Warning, Fast Break Storm, Own the Paint, Chase the Wind, Finish in the Eye of the Storm, Sleigh the Season, and Merry Christmas from Cyclone Country. Twelve were cut from two design sheets: Cyclones Arch Tornado, Cyclone Basketball Team, Ottawa Cyclones Basketball, Game Day, Ottawa Track Wings, Track & Field, Cyclones Cross Country, Cyclones Holiday Script, Merry Cyclones, Santa Tornado, Cyclones Tree, and Tornado Ornament. The sheet cut-outs are only about 350 px, so each carries a note asking for the full-size original. Six more came from two print-design packs as full-size 3600 px files: No Easy Buckets, Beyond the Arc, The Sixth Man, Throw Squad, Hoops & Holly and Cyclone Express. The other six in those packs were left out: 4×400 Relay Club and The Final Lap have white lettering that disappears on white shirts, Full Court Press has its title running into the court drawing, A Very Cyclone Christmas has lettering colliding with the snowflakes, Hurdle Crew's hurdles read as buckets, and that pack's Sleigh the Season is weaker than the one already in the store. 41 designs in total. Designs are now grouped (Cyclones classics, Sports, Holiday). Customers filter by group on the Designs page and in the customizer, and Setzer sets each design's group on the dashboard's Designs page.
6. **Original artwork files (most important for print quality).** The store ships web-sized copies of every design as WebP: `<id>.webp` (640 px, used on the pages) and `<id>@2x.webp` (960 px, used for zoom), to keep the download small. They are not print files. The full-size artwork is kept separately (`OHS-Design-Originals`, alongside this folder on the class computer). Thirteen of the designs were rebuilt from screenshots and the twelve cut from design sheets are small (about 350 px), so a 14-inch print needs the original files (roughly 2000+ px). Uploading an original on the dashboard's **Designs** page replaces the web copy everywhere.
7. **Real product photos.** There were no product photos in the old form, so the store shows drawn, shaded garments and gift items with the real artwork printed on them. Upload photos of the actual blanks in **Products & pricing → Upload product photo** and of finished gifts in **Holiday collection → Upload real photo**; they replace the drawings on shop and collection cards. The customizer keeps the drawing for the live preview, since it has to re-render every choice.
8. **Store details to fill in:** contact email, pickup location and times, payment instructions (Store settings), and a review of the three starter holiday items (they are built from real designs and products, priced at garment + print).
9. **Set the owner code** on first sign-in (or with `OWNER_PIN`), then add students on the **Team** page, each with their own code.
10. **Review the starter holiday gifts and prices.** The ornament, mug, tote and framed print are starting points with guessed prices; the framed print is hidden by default. Setzer decides what is actually offered.

---

## Files

```
server.js              Web server, API and all store rules
lib/catalog.js         Public catalog, server-side pricing, validation of dashboard edits
lib/seed.js            Starting catalog from the original Google Form
lib/store.js           Atomic JSON storage and daily backups
lib/security.js        scrypt hashing, sessions, rate limiting
lib/team.js            team members, codes, roles, activity log
lib/site.js            home page layout (site editor) and its validation
public/admin/sam.js    Cyclone Sam, the built-in helper
lib/images.js          Upload checks (PNG/JPEG/WebP by magic bytes, size limits)
lib/validate.js        Input validation helpers
public/                Storefront (index.html, css/, js/), design artwork (images/designs/) and self-hosted fonts (fonts/: Inter and Oswald, SIL Open Font License)
public/admin/          Owner dashboard
tools/reset-owner-code.js  Reset the owner code
tools/upscale-designs.py How the 2x copies of the screenshot artwork were made (works on PNG originals; Python 3 + Pillow + numpy)
Start OHS Store(.bat / Mac .command), Reset Owner Code(.bat / Mac .command)  Double-click helpers
START HERE.html          Plain-English guide for Mr. Setzer (images in docs/guide/)
test/e2e.js            End-to-end test
docs/screenshots/      Desktop (1440 px) and phone (390 px) screenshots of every main page and the dashboard, taken from a demo copy with sample orders
data/                  Created on first run: the store's data (never commit or share it)
```
