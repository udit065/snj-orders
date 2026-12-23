# SNJ Orders website

The office dashboard: the screens and logic of Sachin Dashboard, on data the bridge (`../bridge`)
reads from Tally. Nothing is imported by hand.

| Folder | What it is |
|--------|------------|
| `public/` | The page (`index.html`) and `live.js`, which connects it to the API and shows the sign-in. |
| `tools/` | `from-sachin.mjs` makes `public/index.html` from Sachin Dashboard's page. |
| `server/` | Express + Mongoose: logins, `dashboard.js` (tables from Tally, permissions, follow-ups), and the bridge's endpoints. |

Pages: Home, Insight, Comparison, Reports (with Monthly age-wise outstanding), Payment follow-up, Other Reports, Users.

## Settings (environment variables)

| Name | What |
|------|------|
| `MONGODB_URI` | MongoDB connection string, e.g. from MongoDB Atlas |
| `BRIDGE_TOKEN` | Secret shared with the bridge's `config.ini` (`token = ...`) |
| `SESSION_SECRET` | Long random text that signs the login cookie |
| `STAFF_LOGINS` | `name:password,name2:password2` (passwords of 8+ characters), re-created at every start |
| `HTTPS_ONLY` | `1` when served over HTTPS (Render) |

## Who can sign in

`STAFF_LOGINS` are the owners: they see everything. They add other people on the **Users** page with
an email, a password and the pages they may open; the server checks this on every request.
Distributor and maker logins from before are kept in the database but can't sign in.

## Where the numbers come from

| Page data | From Tally |
|---|---|
| Sales, purchase, receipt, payment | Those vouchers (returns taken off), this financial year and last if Tally has it |
| Sales Order column | Sales Order vouchers |
| Agent, state, GSTIN, phone | The ledger: its group (`AGENT ...`), state, GSTIN, mobile and address |
| Stock sale | Items on each sale, in Tally's stock groups |
| Outstanding | Bills Receivable and Payable; an *On Account* line takes each party to its exact Tally balance |
| Category, Salesman, CRM | Not read yet: a standard Tally ledger has no such field |

## Bringing in a newer Sachin Dashboard

`node tools/from-sachin.mjs <sachin-dashboard>/public/index.html`. Don't edit `public/index.html` by hand.

## Host it for free: MongoDB Atlas + Render

1. **MongoDB Atlas** (cloud.mongodb.com): create a free (M0) cluster. Under *Database Access*
   add a database user with a password. Under *Network Access* allow `0.0.0.0/0`
   (Render's free plan has no fixed address). *Connect > Drivers* gives the connection
   string; put the user's password in it and add the database name `snj` before the `?`:
   `mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/snj?retryWrites=true&w=majority`
2. **Render**: New > Web Service > this repository, branch `mern`.
   - Root Directory: `mern`
   - Build Command: `npm run build`
   - Start Command: `npm start`
   - Instance type: Free
   - Environment: the variables above (`HTTPS_ONLY=1`; make `BRIDGE_TOKEN` and
     `SESSION_SECRET` with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`).
3. On the Tally server, change `website_url` and `token` in the bridge's `config.ini`
   to the new site, and delete `state.json` there so it sends a full copy.

## Run it on your computer

```bash
npm run build                     # installs the server
MONGODB_URI=mongodb://localhost:27017/snj BRIDGE_TOKEN=dev STAFF_LOGINS=me:password123 npm start
```

## Tests

```bash
cd server && npm install && npm test
```

They start a throwaway MongoDB with `mongodb-memory-server`. `test/fixtures/sample-sync.json` is
what the bridge reads from the fake Tally in `../tests` (remake it with `python3 test/make-sample.py`).
