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

Use a Python-capable host connected to the GitHub repository, not GitHub Pages.
Configure these environment variables in the host's secret/settings panel:

- `DIGISOLVO_ADMIN_EMAIL`: initial admin email; only used when creating new state.
- `DIGISOLVO_ADMIN_PASSWORD`: unique initial admin password; only used when creating new state.
- `DIGISOLVO_COOKIE_SECURE`: set to `true` when the site is served over HTTPS.
- `DIGISOLVO_STATE_FILE`: path to a persistent private disk file, such as
  `/var/data/workspace-state.json`.

Attach persistent storage at the selected state-file path. Do not commit the
state file, account data, or environment secrets. Back up persistent data
privately. Review the host's pricing and access settings before making the site
public. Existing state files are not changed by the bootstrap environment
variables; configure users through the signed-in workspace instead.
