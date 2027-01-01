# DigiSolvo

DigiSolvo is a small Python-served business workspace. The browser app uses the
same-origin API for login and shared workspace data; hosting only the static
files (for example, GitHub Pages) will not provide those features.

## Run locally

Run `python server.py` and open <http://localhost:8080>. No demo credentials,
records, or accounts are included.

On a new installation, set `DIGISOLVO_ADMIN_EMAIL` and
`DIGISOLVO_ADMIN_PASSWORD` before the first launch to create the initial
administrator. Optionally set `DIGISOLVO_ADMIN_NAME`. The password must be at
least 12 characters.

Example:

```bash
DIGISOLVO_ADMIN_NAME="Primary Administrator" \
DIGISOLVO_ADMIN_EMAIL="admin@example.com" \
DIGISOLVO_ADMIN_PASSWORD="replace-with-a-strong-password" \
python server.py
```

## Hosting

### Deploy to Render

1. In Render, choose **New > Blueprint** and connect this repository's `main`
   branch. Render reads `render.yaml` to configure the Python web service and
   its persistent disk.
2. When prompted, set `DIGISOLVO_ADMIN_EMAIL` and a new, unique
   `DIGISOLVO_ADMIN_PASSWORD` (at least 12 characters). Enter secrets only in
   Render's dashboard; never commit them to this repository.
3. Deploy the Blueprint. The service URL shown by Render is the login-enabled
   website. The health check at `/healthz` confirms the server is running.

The Blueprint mounts persistent storage at `/var/data` so accounts and
workspace data survive service restarts and deploys. The initial admin
environment variables are only used when that disk has no state file. Later
account changes should be made from the signed-in workspace. Back up the
persistent data privately and review Render's current pricing and access
settings before deploying.

GitHub Pages can publish the static files but cannot run the login API or save
shared workspace data. Use the Render service URL for the complete app.
