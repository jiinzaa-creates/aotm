# Firebase Hosting setup

The browser client deploys to Firebase Hosting from `.github/workflows/deploy.yml`, using the config in
`firebase.json`. The game server stays on Cloudflare. This file lists the values both deploys need and
what a good run prints.

Written from the workflow files and the deploy action's source. **No Firebase deploy has run yet**, so
section 5 says what to look for, not what was seen.

## 1. Order matters

The client build needs the server's URL, and the server needs the Firebase project id. So:

1. Set `DATABASE_URL` on the Worker (section 3c).
2. Add the Cloudflare secret and the `FIREBASE_PROJECT_ID` variable (sections 2 and 3a).
3. Run the `cloudflare` workflow. Copy the Worker URL it prints.
4. Add `VITE_API_BASE` with that URL (section 3b).
5. Add the Firebase service account secret (section 2).
6. Run the `deploy` workflow. Then check the page (section 5).

No Worker redeploy is needed after step 6: its `CROSS_SITE_ORIGINS` already names the Firebase site,
because the workflow builds it from `FIREBASE_PROJECT_ID`.

## 2. Service account

The action needs a Google service account key, kept only as a GitHub secret.

1. Open the Google Cloud console, **IAM & Admin → Service accounts**, with your Firebase project
   selected.
2. **Create service account**. Name it `github-action-aotm`. Skip the optional access steps.
3. Give it two roles:
   - **Firebase Hosting Admin** (`roles/firebasehosting.admin`): deploys the files.
   - **Service Usage Consumer** (`roles/serviceusage.serviceUsageConsumer`): lets the CLI check that
     the Hosting API is enabled. Recent `firebase-tools` versions call that API and fail with a 403
     without this role.
     Do not add Firebase Authentication Admin or Cloud Run Viewer. This site has no Auth and no Cloud Run
     rewrite, and those roles add power you do not need.
4. Open the account → **Keys → Add key → Create new key → JSON**. The browser downloads a `.json` file.
5. Repository → **Settings → Secrets and variables → Actions → Secrets → New repository secret**:
   name `FIREBASE_SERVICE_ACCOUNT`, value: the whole file content.

Do not commit the file, paste it in chat, or keep it in the repository folder.

`firebase init hosting:github` does steps 2–5 for you, but it needs the Firebase CLI logged in on your
own machine. The steps above work without it.

## 3. The values

### a. `FIREBASE_PROJECT_ID` (repository variable, not a secret)

The project id, as shown in **Firebase console → Project settings → General**. It looks like
`aotm-1f2e3d`. The client and the server both use it:

- `deploy.yml` publishes to `https://<project-id>.web.app/`.
- `cloudflare.yml` passes `https://<project-id>.web.app` to the Worker as `CROSS_SITE_ORIGINS`, the
  one origin allowed to log in from another site.

So a wrong id gives two failures at once: no site, and a login refused from the site.

### b. `VITE_API_BASE` (repository variable)

The game server's https URL, with no trailing slash: `https://aotm.<account>.workers.dev`. The
`cloudflare` workflow prints it. A production build refuses `http://`.

Leave it unset only if the server will serve the page itself. For Firebase Hosting it is required:
the page and the server are different sites.

### c. `DATABASE_URL` (Worker secret)

Supabase → **Project Settings → Database → Connection string → Session pooler** (port 5432). Keep
`?sslmode=require` on it; the server warns at boot without it. The direct host `db.<ref>.supabase.co`
is IPv6-only, so use the pooler.

```bash
npx wrangler secret put DATABASE_URL
```

Paste the string at the prompt. Do not write it into a file, a workflow or a chat message; a password
that appears in a chat is a password you must rotate.

## 4. What each workflow needs

| Workflow              | Secret                     | Variable                                                                         | Account need          |
| --------------------- | -------------------------- | -------------------------------------------------------------------------------- | --------------------- |
| `deploy` (client)     | `FIREBASE_SERVICE_ACCOUNT` | `FIREBASE_PROJECT_ID`, `VITE_API_BASE`                                           | a Firebase project    |
| `cloudflare` (server) | `CLOUDFLARE_API_TOKEN`     | `FIREBASE_PROJECT_ID`, `CLOUDFLARE_ACCOUNT_ID` (only with more than one account) | Workers **Paid** plan |

The `cloudflare` workflow also has a `check` job that runs the dry run with no secret at all, so the
config is proven before anything is published.

Neither workflow runs on a push while these values are missing. Start one from the **Actions** tab when
you want it, or add its `push` trigger back once the values exist: the comment at the top of each file
shows the three lines to restore.

## 5. What a good first run prints

### The `deploy` workflow

1. Every gate step passes: `format:check`, `typecheck`, `lint`, `test`, `Balance band`,
   `Build the client for Firebase Hosting`, `Write the release manifest`.
2. `Check the deploy settings are set` passes silently. If a value is missing it fails and names it,
   for example:
   `Missing for a Firebase deploy: FIREBASE_SERVICE_ACCOUNT(secret) FIREBASE_PROJECT_ID(variable)`,
   shown as an error annotation.
3. `Deploy to Firebase Hosting` groups its work and ends with a line that carries the site URL as
   `details_url` (the action prints its result object). The URL must be `https://<project-id>.web.app/`.
4. `Check the published page` is the gate. A good run prints one line:
   `Pages check passed for https://<project-id>.web.app/ (N requests).`
   N counts the page, each asset it names, `404.html` and `release.json`. A bad one prints
   `Pages check failed for …` and one ` -` line per problem (a 404, a wrong content type, or a
   `release.json` commit that does not match the run).

### The `cloudflare` workflow

1. The `check` job prints the dry run: the bundle size, the binding `GAME_SERVER`, the four plain
   variables, and the container `aotm-gameserver` from `./Dockerfile`.
2. `Deploy the Worker and container` builds the image, uploads it and prints the Worker's own URL,
   `https://aotm.<account>.workers.dev`. That URL is the value for `VITE_API_BASE`.

### Proving the server, once it is up

```bash
npm run probe -- https://aotm.<account>.workers.dev
npm run smoke -- https://aotm.<account>.workers.dev
```

`probe` prints one JSON object with `"ok": true`, `"ready": true`, the version and the commit.
`smoke` ends with `ALL CHECKS PASSED`. Then open the Firebase URL, register, and check in the browser's
application panel that the session cookie is `HttpOnly`, `Secure` and `SameSite=None`.

## 6. When it fails

| What you see                                         | Cause                                                  | Fix                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------- |
| `Missing for a Firebase deploy: …`                   | a secret or variable is absent                         | add the named item in Settings → Secrets and variables → Actions     |
| `HTTP Error: 403, … permission`                      | the service account lacks a role                       | add Firebase Hosting Admin and Service Usage Consumer                |
| `Failed to get Firebase project …`                   | `FIREBASE_PROJECT_ID` is misspelled or another project | copy the id from Project settings                                    |
| `Check the published page` fails on `release.json`   | the site served an older release                       | re-run the workflow; check the run's commit matches `release.json`   |
| Page loads, then "The doors are closed"              | the client cannot reach the server                     | `VITE_API_BASE` is wrong, or the Worker is down: run `npm run probe` |
| Login fails, network shows 401 or a missing cookie   | the page's origin is not allowed by the server         | check that `FIREBASE_PROJECT_ID` is the same in both workflows       |
| Works after the workflow, breaks after a hand deploy | `wrangler deploy` used the file's same-origin defaults | deploy through the `cloudflare` workflow, which passes both values   |
| `Missing for a Cloudflare deploy: …`                 | the token or the project id is absent                  | add `CLOUDFLARE_API_TOKEN` and `FIREBASE_PROJECT_ID`                 |

The GitHub Pages site at <https://jiinzaa-creates.github.io/aotm/> is retired. Do not test a login
there: it runs an old build and its origin is no longer allowed.
