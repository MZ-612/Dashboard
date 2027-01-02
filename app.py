import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
from datetime import datetime, timedelta, timezone
from functools import wraps
from pathlib import Path
from urllib.parse import urlparse

from flask import Flask, abort, current_app, g, jsonify, make_response, request, send_from_directory
from werkzeug.security import check_password_hash, generate_password_hash


MODULES = {
    "orders": "orders",
    "products": "products",
    "customers": "customers",
    "suppliers": "suppliers",
    "campaigns": "campaigns",
    "clients": "clients",
    "projects": "projects",
    "tasks": "tasks",
    "employees": "employees",
    "invoices": "invoices",
    "feedback": "feedback",
}
PAGES = {
    "overview", "ecommerce", "agency", "orders", "products", "customers",
    "suppliers", "campaigns", "clients", "projects", "tasks", "employees",
    "invoices", "feedback", "finance", "reports", "team",
}
ROLE_PAGES = {
    "Admin": sorted(PAGES),
    "Manager": sorted(PAGES - {"finance"}),
    "HR": ["overview", "employees", "feedback", "reports", "tasks", "team"],
    "Staff": ["overview", "customers", "feedback", "orders", "projects", "tasks"],
    "Employee": ["overview", "projects", "tasks"],
    "Viewer": ["overview", "projects", "reports", "tasks"],
}
SESSION_COOKIE = "digisolvo_session"
SESSION_SECONDS = 12 * 60 * 60
LOGIN_WINDOW_SECONDS = 15 * 60
LOGIN_FAILURE_LIMIT = 5
PASSWORD_ITERATIONS = 600_000
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
EMPTY_MODULES = {name: [] for name in MODULES}


def create_app(test_config=None):
    app = Flask(__name__, static_folder=None)
    app.config.update(
        DATABASE_PATH=os.environ.get(
            "DIGISOLVO_DATABASE_PATH", str(Path(__file__).parent / "data" / "digisolvo.sqlite3")
        ),
        MAX_CONTENT_LENGTH=1_000_000,
        COOKIE_SECURE=os.environ.get("DIGISOLVO_COOKIE_SECURE", "false").lower() == "true",
    )
    if test_config:
        app.config.update(test_config)
    initialize_database(app)

    @app.after_request
    def security_headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Cache-Control"] = "no-store" if request.path.startswith("/api/") else "no-cache"
        return response

    @app.before_request
    def check_request_origin():
        if request.method not in {"POST", "PUT", "PATCH", "DELETE"}:
            return None
        origin = request.headers.get("Origin")
        if not origin:
            return None
        parsed = urlparse(origin)
        if parsed.netloc != request.host or parsed.scheme not in {"http", "https"}:
            return jsonify(error="Cross-origin requests are not allowed."), 403
        return None

    @app.get("/")
    def index():
        return send_from_directory(app.root_path, "index.html")

    @app.get("/<path:asset>")
    def static_asset(asset):
        if asset == "favicon.ico":
            return "", 204
        if asset not in {"app.js", "login.css"}:
            abort(404)
        return send_from_directory(app.root_path, asset)

    @app.post("/api/login")
    def login():
        payload = request.get_json(silent=True) or {}
        email = str(payload.get("email", "")).strip().lower()[:254]
        password = payload.get("password")
        if not isinstance(password, str) or len(password) > 1024 or not EMAIL_RE.fullmatch(email):
            return jsonify(error="Enter a valid work email and password."), 400

        conn = get_db()
        ip_key = request.remote_addr or "unknown"
        cutoff = int(time.time()) - LOGIN_WINDOW_SECONDS
        failures = conn.execute(
            """SELECT COUNT(*) FROM login_attempts
               WHERE ip_key = ? AND email = ? AND succeeded = 0 AND attempted_at > ?""",
            (ip_key, email, cutoff),
        ).fetchone()[0]
        if failures >= LOGIN_FAILURE_LIMIT:
            return jsonify(error="Too many sign-in attempts. Wait 15 minutes before trying again."), 429

        row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
        valid = row is not None and check_password_hash(row["password_hash"], password)
        active = valid and row["status"] == "Active"
        conn.execute(
            "INSERT INTO login_attempts (ip_key, email, attempted_at, succeeded) VALUES (?, ?, ?, ?)",
            (ip_key, email, int(time.time()), int(active)),
        )
        conn.commit()
        if not active:
            return jsonify(error="Email or password is incorrect, or this account is inactive."), 401

        conn.execute("DELETE FROM login_attempts WHERE ip_key = ? AND email = ?", (ip_key, email))
        token = secrets.token_urlsafe(32)
        expires = int(time.time()) + SESSION_SECONDS
        conn.execute(
            "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
            (token_digest(token), row["id"], expires),
        )
        conn.commit()
        response = make_response(jsonify(user=safe_user(row)))
        response.set_cookie(
            SESSION_COOKIE,
            token,
            max_age=SESSION_SECONDS,
            httponly=True,
            secure=app.config["COOKIE_SECURE"],
            samesite="Lax",
            path="/",
        )
        return response

    @app.post("/api/logout")
    @authenticated
    def logout():
        get_db().execute("DELETE FROM sessions WHERE token_hash = ?", (g.session_hash,))
        get_db().commit()
        response = make_response(jsonify(ok=True))
        response.delete_cookie(SESSION_COOKIE, path="/", httponly=True, secure=app.config["COOKIE_SECURE"], samesite="Lax")
        return response

    @app.get("/api/state")
    @authenticated
    def get_state():
        return jsonify(state_payload())

    @app.get("/api/session")
    def get_session():
        token = request.cookies.get(SESSION_COOKIE, "")
        if not token or len(token) > 128:
            return jsonify(authenticated=False)
        digest = token_digest(token)
        row = get_db().execute(
            """SELECT u.*, s.token_hash, s.expires_at FROM sessions s
               JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?""",
            (digest,),
        ).fetchone()
        if not row or row["expires_at"] <= int(time.time()) or row["status"] != "Active":
            if row:
                get_db().execute("DELETE FROM sessions WHERE token_hash = ?", (digest,))
                get_db().commit()
            return jsonify(authenticated=False)
        g.user = row
        g.session_hash = digest
        return jsonify(authenticated=True, **state_payload())

    def state_payload():
        allowed = user_pages(g.user)
        data = {}
        conn = get_db()
        for module, page in MODULES.items():
            if page in allowed:
                row = conn.execute("SELECT value FROM workspace_state WHERE key = ?", (module,)).fetchone()
                data[module] = json.loads(row["value"]) if row else []
        logs = []
        members = []
        if "team" in allowed:
            members = [
                safe_user(row)
                for row in conn.execute(
                    "SELECT id, email, name, role, status, permissions, department, job_title, phone FROM users ORDER BY name COLLATE NOCASE"
                )
            ]
            logs = [
                dict(row)
                for row in conn.execute(
                    "SELECT action, user_name AS user, actor_name AS by, created_at AS time FROM audit_logs ORDER BY id DESC LIMIT 50"
                )
            ]
        return {"user": safe_user(g.user), "pages": allowed, "db": data, "auditLogs": logs, "team": members}

    @app.put("/api/state")
    @authenticated
    def update_state():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict) or not isinstance(payload.get("db"), dict):
            return jsonify(error="Workspace data must be an object."), 400
        submitted = payload["db"]
        if set(submitted) - set(MODULES):
            return jsonify(error="Unknown workspace module."), 400
        if not submitted:
            return jsonify(ok=True)
        if g.user["role"] == "Viewer":
            return jsonify(error="Viewer accounts are read-only."), 403
        allowed = user_pages(g.user)
        denied = [key for key in submitted if MODULES[key] not in allowed]
        if denied:
            return jsonify(error="You do not have permission to change this workspace area."), 403
        for key, records in submitted.items():
            if not isinstance(records, list) or len(records) > 10_000:
                return jsonify(error=f"Invalid records for {key}."), 400
            if any(not isinstance(item, dict) for item in records):
                return jsonify(error=f"Invalid records for {key}."), 400
        conn = get_db()
        for key, records in submitted.items():
            conn.execute(
                "INSERT INTO workspace_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (key, json.dumps(records, ensure_ascii=False, separators=(",", ":"))),
            )
            add_audit(conn, f"Updated {key}", g.user["name"], g.user["name"])
        conn.commit()
        return jsonify(ok=True)

    @app.get("/api/team")
    @authenticated
    def get_team():
        if "team" not in user_pages(g.user):
            return jsonify(error="You do not have permission to view team access."), 403
        return jsonify(users=[
            safe_user(row)
            for row in get_db().execute(
                "SELECT id, email, name, role, status, permissions, department, job_title, phone FROM users ORDER BY name COLLATE NOCASE"
            )
        ])

    @app.post("/api/team")
    @authenticated
    def create_team_user():
        if g.user["role"] != "Admin":
            return jsonify(error="Only an Admin can manage team accounts."), 403
        payload = request.get_json(silent=True) or {}
        error = validate_user_payload(payload, creating=True)
        if error:
            return jsonify(error=error), 400
        user_id = secrets.token_urlsafe(12)
        try:
            get_db().execute(
                """INSERT INTO users (id, email, name, role, status, permissions, department, job_title, phone, password_hash)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                user_values(user_id, payload, creating=True),
            )
            add_audit(get_db(), "Created team account", payload["name"], g.user["name"])
            get_db().commit()
        except sqlite3.IntegrityError:
            return jsonify(error="An account with that email already exists."), 409
        return jsonify(user=safe_user(get_db().execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone())), 201

    @app.put("/api/team/<user_id>")
    @authenticated
    def update_team_user(user_id):
        if g.user["role"] != "Admin":
            return jsonify(error="Only an Admin can manage team accounts."), 403
        conn = get_db()
        existing = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not existing:
            return jsonify(error="Team account not found."), 404
        payload = request.get_json(silent=True) or {}
        error = validate_user_payload(payload, creating=False)
        if error:
            return jsonify(error=error), 400
        new_role = payload.get("role", existing["role"])
        new_status = payload.get("status", existing["status"])
        if existing["role"] == "Admin" and (new_role != "Admin" or new_status != "Active"):
            if active_admin_count(conn) <= 1:
                return jsonify(error="The last active Admin account cannot be demoted or deactivated."), 409
        fields = {
            "email": str(payload.get("email", existing["email"])).strip().lower(),
            "name": str(payload.get("name", existing["name"])).strip(),
            "role": new_role,
            "status": new_status,
            "permissions": json.dumps(normalize_permissions(payload.get("permissions", json.loads(existing["permissions"])))),
            "department": str(payload.get("department", existing["department"] or "")).strip(),
            "job_title": str(payload.get("job_title", existing["job_title"] or "")).strip(),
            "phone": str(payload.get("phone", existing["phone"] or "")).strip(),
        }
        if not EMAIL_RE.fullmatch(fields["email"]) or not fields["name"]:
            return jsonify(error="Enter a valid email address and name."), 400
        password = payload.get("password")
        if password is not None and (not isinstance(password, str) or len(password) < 12 or len(password) > 1024):
            return jsonify(error="Passwords must be between 12 and 1024 characters."), 400
        sql = "UPDATE users SET email=?, name=?, role=?, status=?, permissions=?, department=?, job_title=?, phone=?"
        params = list(fields.values())
        if password:
            sql += ", password_hash=?"
            params.append(generate_password_hash(password, method="pbkdf2:sha256:600000"))
        sql += " WHERE id=?"
        params.append(user_id)
        try:
            conn.execute(sql, params)
            if new_status != "Active":
                conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
            add_audit(conn, "Updated team account", fields["name"], g.user["name"])
            conn.commit()
        except sqlite3.IntegrityError:
            return jsonify(error="An account with that email already exists."), 409
        return jsonify(user=safe_user(conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()))

    @app.delete("/api/team/<user_id>")
    @authenticated
    def delete_team_user(user_id):
        if g.user["role"] != "Admin":
            return jsonify(error="Only an Admin can manage team accounts."), 403
        conn = get_db()
        existing = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not existing:
            return jsonify(error="Team account not found."), 404
        if existing["id"] == g.user["id"]:
            return jsonify(error="You cannot delete your own account."), 409
        if existing["role"] == "Admin" and existing["status"] == "Active" and active_admin_count(conn) <= 1:
            return jsonify(error="The last active Admin account cannot be deleted."), 409
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        add_audit(conn, "Deleted team account", existing["name"], g.user["name"])
        conn.commit()
        return jsonify(ok=True)

    @app.errorhandler(413)
    def too_large(_error):
        return jsonify(error="Request is too large."), 413

    return app


def get_db():
    if "db" not in g:
        conn = sqlite3.connect(current_app.config["DATABASE_PATH"])
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        g.db = conn
    return g.db


def initialize_database(app):
    path = Path(app.config["DATABASE_PATH"])
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.executescript(
        """
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
            name TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL,
            permissions TEXT NOT NULL DEFAULT '[]', department TEXT NOT NULL DEFAULT '',
            job_title TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
            password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS workspace_state (
            key TEXT PRIMARY KEY, value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS login_attempts (
            id INTEGER PRIMARY KEY AUTOINCREMENT, ip_key TEXT NOT NULL, email TEXT NOT NULL,
            attempted_at INTEGER NOT NULL, succeeded INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS login_attempts_lookup
            ON login_attempts (ip_key, email, attempted_at);
        CREATE TABLE IF NOT EXISTS audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, user_name TEXT NOT NULL,
            actor_name TEXT NOT NULL, created_at TEXT NOT NULL
        );
        """
    )
    conn.executemany(
        "INSERT OR IGNORE INTO workspace_state (key, value) VALUES (?, '[]')",
        ((key,) for key in MODULES),
    )
    conn.execute("DELETE FROM sessions WHERE expires_at <= ?", (int(time.time()),))
    conn.commit()
    existing = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    email = os.environ.get("DIGISOLVO_ADMIN_EMAIL", "").strip().lower()
    password = os.environ.get("DIGISOLVO_ADMIN_PASSWORD", "")
    name = os.environ.get("DIGISOLVO_ADMIN_NAME", "").strip()
    if not existing and any((email, password, name)) and not all((email, password, name)):
        raise RuntimeError("Set DIGISOLVO_ADMIN_NAME, DIGISOLVO_ADMIN_EMAIL, and DIGISOLVO_ADMIN_PASSWORD together.")
    if not existing and email and password and name:
        if not EMAIL_RE.fullmatch(email) or len(password) < 12 or len(password) > 1024:
            raise RuntimeError("Initial admin configuration requires a valid email and a password between 12 and 1024 characters.")
        conn.execute(
            """INSERT INTO users (id, email, name, role, status, permissions, password_hash)
               VALUES (?, ?, ?, 'Admin', 'Active', '[]', ?)""",
            (secrets.token_urlsafe(12), email, name, generate_password_hash(password, method="pbkdf2:sha256:600000")),
        )
        conn.commit()
    conn.close()
    app.teardown_appcontext(close_db)


def close_db(_error=None):
    conn = g.pop("db", None)
    if conn is not None:
        conn.close()


def authenticated(handler):
    @wraps(handler)
    def wrapped(*args, **kwargs):
        token = request.cookies.get(SESSION_COOKIE, "")
        if not token or len(token) > 128:
            return jsonify(error="Please sign in to continue."), 401
        digest = token_digest(token)
        row = get_db().execute(
            """SELECT u.*, s.token_hash, s.expires_at FROM sessions s
               JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?""",
            (digest,),
        ).fetchone()
        if not row or row["expires_at"] <= int(time.time()) or row["status"] != "Active":
            if row:
                get_db().execute("DELETE FROM sessions WHERE token_hash = ?", (digest,))
                get_db().commit()
            return jsonify(error="Your session expired. Please sign in again."), 401
        g.user = row
        g.session_hash = digest
        return handler(*args, **kwargs)
    return wrapped


def token_digest(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def safe_user(row):
    permissions = json.loads(row["permissions"]) if row["permissions"] else []
    return {
        "id": row["id"],
        "email": row["email"],
        "name": row["name"],
        "role": row["role"],
        "status": row["status"],
        "permissions": permissions,
        "department": row["department"] or "",
        "jobTitle": row["job_title"] or "",
        "phone": row["phone"] or "",
    }


def user_pages(user):
    explicit = json.loads(user["permissions"]) if user["permissions"] else []
    if user["role"] == "Admin":
        return list(ROLE_PAGES["Admin"])
    requested = set(explicit) if explicit else set(ROLE_PAGES.get(user["role"], []))
    return sorted(requested & PAGES)


def validate_user_payload(payload, creating):
    role = payload.get("role", "Staff" if creating else None)
    status = payload.get("status", "Active" if creating else None)
    if role is not None and role not in ROLE_PAGES:
        return "Choose a valid team role."
    if status is not None and status not in {"Active", "Inactive"}:
        return "Choose a valid account status."
    if creating:
        email = str(payload.get("email", "")).strip().lower()
        name = str(payload.get("name", "")).strip()
        password = payload.get("password")
        if not EMAIL_RE.fullmatch(email) or not name:
            return "Enter a valid email address and name."
        if not isinstance(password, str) or len(password) < 12 or len(password) > 1024:
            return "Passwords must be between 12 and 1024 characters."
    if "permissions" in payload:
        if not isinstance(payload["permissions"], list) or any(
            not isinstance(page, str) or page not in PAGES for page in payload["permissions"]
        ):
            return "Choose valid page permissions."
    return None


def normalize_permissions(permissions):
    if not isinstance(permissions, list):
        return []
    return sorted({page for page in permissions if isinstance(page, str) and page in PAGES})


def user_values(user_id, payload, creating):
    return (
        user_id,
        str(payload["email"]).strip().lower(),
        str(payload["name"]).strip(),
        payload.get("role", "Staff"),
        payload.get("status", "Active"),
        json.dumps(normalize_permissions(payload.get("permissions", []))),
        str(payload.get("department", "")).strip(),
        str(payload.get("job_title", "")).strip(),
        str(payload.get("phone", "")).strip(),
        generate_password_hash(payload["password"], method="pbkdf2:sha256:600000"),
    )


def active_admin_count(conn):
    return conn.execute(
        "SELECT COUNT(*) FROM users WHERE role = 'Admin' AND status = 'Active'"
    ).fetchone()[0]


def add_audit(conn, action, user_name, actor_name):
    conn.execute(
        "INSERT INTO audit_logs (action, user_name, actor_name, created_at) VALUES (?, ?, ?, ?)",
        (action, user_name, actor_name, datetime.now(timezone.utc).isoformat(timespec="seconds")),
    )


app = create_app()


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", "8000")), debug=False)
