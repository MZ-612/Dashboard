# DigiSolvo

DigiSolvo is a Python-served business workspace for e-commerce and digital
agency operations. Flask serves the interface and same-origin JSON API;
SQLite stores shared records, team accounts, hashed passwords, and sessions.
There are no demo credentials or public database keys in the application.

## Run locally

Use Python 3.10 or later:

```sh
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
export DIGISOLVO_ADMIN_NAME="Workspace Admin"
export DIGISOLVO_ADMIN_EMAIL="you@your-company.example"
export DIGISOLVO_ADMIN_PASSWORD="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
python app.py
```

Open <http://127.0.0.1:8000>. On first startup, the app creates the Admin
account only when the database has no users. The three `DIGISOLVO_ADMIN_*`
variables must be set together; after initialization, changing them does not
change the saved account. Set a new account password through **Team & Access**.

By default, the SQLite database is `data/digisolvo.sqlite3`. Set
`DIGISOLVO_DATABASE_PATH` to choose another location. Keep this database on
persistent storage and back it up securely; it contains private workspace
records. The app creates its directory and database automatically.

## Deploy

Deploy to a Python-capable host that provides a persistent disk/volume, such
as a configured Render or Railway service. Configure:

- Build command: `pip install -r requirements.txt`
- Start command: `gunicorn --bind 0.0.0.0:$PORT app:app`
- `DIGISOLVO_DATABASE_PATH`: a path on the persistent disk, for example
  `/var/data/digisolvo.sqlite3`
- `DIGISOLVO_COOKIE_SECURE=true`
- `DIGISOLVO_ADMIN_NAME`, `DIGISOLVO_ADMIN_EMAIL`, and
  `DIGISOLVO_ADMIN_PASSWORD` as private environment variables for the first
  startup only

Enable HTTPS, restrict access to deployment logs and backups, and rotate or
remove the bootstrap password from the host's environment after account
initialization. Set a new password from the team access screen if needed.
Never deploy this service with `debug=True`, expose the SQLite file, or put
environment values in source control. GitHub Pages is not a production host
for this project because it cannot run the Python API.

The server uses expiring HttpOnly, SameSite cookies, hashed session tokens,
PBKDF2 password hashes, per-IP/email login throttling, and server-side role
and page checks on private API requests. Viewer accounts are read-only.
Cross-site write origins are rejected. SQLite should be hosted on a single
service instance with a persistent local volume; use a shared database service
instead if horizontally scaling the app.

## Tests

```sh
python -m unittest discover -s tests -v
node --check app.js
```
