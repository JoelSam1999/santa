# Secret Santa 🎄

A festive Secret Santa website. People enrol with their name, a PIN, two "hint helpers" their Santa can quietly contact, and a wishlist. After enrolment closes, the organiser draws names and each person signs in to see their elf.

- **Website:** hosted on Vercel (`index.html` + `api/santa.js`)
- **Database:** a Google Sheet, run by a small Google Apps Script (`apps-script/Code.gs`)

## Setup (about 10 minutes)

### 1. Google Sheet + Apps Script
1. Create a new Google Sheet, e.g. **Secret Santa — Database**.
2. Open **Extensions → Apps Script**. Delete what's there and paste in all of `apps-script/Code.gs`.
3. On the first line of code, change `ORGANISER_PASSWORD = 'change-me'` to your own password. Save.
4. Choose **setup** in the function menu and click **Run**. Approve the permissions Google asks for. This creates the `Settings`, `Members` and `Assignments` tabs.
5. Click **Deploy → New deployment → ⚙ → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
6. Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.

### 2. Vercel
1. On [vercel.com](https://vercel.com), click **Add New → Project** and import this GitHub repo. Leave all the build settings as they are.
2. Before you deploy, open **Environment Variables** and add:
   - Name: `APPS_SCRIPT_URL`
   - Value: the Web app URL from step 1.6
3. Click **Deploy**.

### 3. Open enrolment
1. Go to `https://<your-site>.vercel.app/#organiser` and sign in with your organiser password.
2. Set the event name, the date enrolment closes, the exchange day and the budget, then click **Save settings**.
3. Send people the normal site link (without `#organiser`).

After you sign in once, an **Organiser tools** link appears in the footer on that device.

## Running the exchange
- **Draw names:** after the close date (or after you click **Close enrolment now**), go to Organiser tools and click **Draw names**. Everyone gets exactly one elf and nobody draws themselves.
- **Forgotten PIN:** in Organiser tools, click **Reset PIN** next to the person's name, then tell them the new PIN privately.
- **Late joiner or someone dropped out:** add or remove them, then click **Redraw names**.

## Good to know
- PINs are stored hashed, so they're never readable in the sheet.
- Who drew whom is stored in the **Assignments** tab, which the script keeps hidden. As organiser you *can* unhide it, so don't peek if you're playing too!
- Wishlists and helper contacts are visible to whoever they're assigned to.
- After you change `Code.gs`, redeploy it with **Deploy → Manage deployments → Edit (pencil) → Version: New version**. The URL stays the same.
