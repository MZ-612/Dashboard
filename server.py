import json
import hashlib
import hmac
import os
import secrets
import threading
import time
from http.cookies import SimpleCookie
from datetime import date, datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent
STATE_FILE = Path(os.environ.get("DIGISOLVO_STATE_FILE", ROOT / "workspace-state.json"))
PORT = int(os.environ.get("PORT", "8080"))
PASSWORD_ITERATIONS = 240000
SESSION_TTL_SECONDS = 12 * 60 * 60
sessions = {}
sessions_lock = threading.Lock()
state_lock = threading.RLock()
login_attempts = {}
login_attempts_lock = threading.Lock()
COOKIE_SECURE = os.environ.get("DIGISOLVO_COOKIE_SECURE", "").lower() in {"1", "true", "yes"}


def password_digest(password, salt):
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), bytes.fromhex(salt), PASSWORD_ITERATIONS
    ).hex()


def create_password_fields(password):
    salt = secrets.token_hex(16)
    return {"passwordSalt": salt, "passwordHash": password_digest(password, salt)}


def verify_password(user, password):
    salt = user.get("passwordSalt")
    expected = user.get("passwordHash")
    return bool(
        isinstance(salt, str)
        and isinstance(expected, str)
        and hmac.compare_digest(password_digest(password, salt), expected)
    )


def public_state(state):
    result = dict(state)
    result["teamUsers"] = [
        {
            key: value
            for key, value in user.items()
            if key not in {"password", "passwordSalt", "passwordHash"}
        }
        for user in state.get("teamUsers", [])
    ]
    return result


def prepare_team_users(incoming, existing):
    previous_users = {
        str(user.get("id")): user
        for user in existing
        if isinstance(user, dict) and user.get("id") is not None
    }
    prepared = []
    for incoming_user in incoming:
        if not isinstance(incoming_user, dict):
            continue
        user = dict(incoming_user)
        password = user.pop("password", "")
        user.pop("passwordSalt", None)
        user.pop("passwordHash", None)
        previous = previous_users.get(str(user.get("id")))
        if password:
            if len(str(password)) < 12:
                raise ValueError("Passwords must be at least 12 characters")
            user.update(create_password_fields(str(password)))
        elif previous:
            for key in ("passwordSalt", "passwordHash"):
                if key in previous:
                    user[key] = previous[key]
        prepared.append(user)
    return prepared

DEFAULT_STATE = {
    "db": {
        "products": [],
        "customers": [],
        "orders": [],
        "suppliers": [],
        "campaigns": [],
        "clients": [],
        "projects": [],
        "employees": [],
        "tasks": [],
        "invoices": [],
        "feedback": []
    },
    "teamUsers": [],
    "auditLogs": []
}


def read_state():
    if not STATE_FILE.exists():
        state = json.loads(json.dumps(DEFAULT_STATE))
        email = os.environ.get("DIGISOLVO_ADMIN_EMAIL", "").strip().lower()
        password = os.environ.get("DIGISOLVO_ADMIN_PASSWORD", "")
        if email and password:
            if len(password) < 12:
                raise RuntimeError("DIGISOLVO_ADMIN_PASSWORD must be at least 12 characters")
            state["teamUsers"] = [{
                "id": "USR-001",
                "name": os.environ.get("DIGISOLVO_ADMIN_NAME", "Workspace Admin").strip(),
                "email": email,
                "role": "Admin",
                "status": "Active",
                "permissions": ["All pages"],
                **create_password_fields(password),
            }]
        write_state(state)
    try:
        state = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        if "db" not in state:
            state["db"] = DEFAULT_STATE["db"]
        if "teamUsers" not in state:
            state["teamUsers"] = DEFAULT_STATE["teamUsers"]
        if "auditLogs" not in state:
            state["auditLogs"] = []
        changed = False
        for user in state["teamUsers"]:
            if isinstance(user, dict) and "password" in user:
                password = user.pop("password")
                if password is not None:
                    user.update(create_password_fields(str(password)))
                changed = True
        if changed:
            write_state(state)
        return state
    except (json.JSONDecodeError, OSError):
        write_state(DEFAULT_STATE)
        return DEFAULT_STATE


def write_state(state):
    with state_lock:
        STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
        temporary = STATE_FILE.with_suffix(STATE_FILE.suffix + ".tmp")
        temporary.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(temporary, STATE_FILE)


class WorkspaceHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def request_user(self):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
            token = cookie["digisolvo_session"].value
        except (KeyError, ValueError):
            return None
        with sessions_lock:
            session = sessions.get(token)
            if not session or session["expires"] <= time.time():
                sessions.pop(token, None)
                return None
        state = read_state()
        return next(
            (user for user in state["teamUsers"] if user.get("id") == session["user_id"] and user.get("status") == "Active"),
            None,
        )

    def check_origin(self):
        origin = self.headers.get("Origin")
        if not origin:
            return True
        parsed = urlparse(origin)
        return parsed.scheme in {"http", "https"} and parsed.netloc.casefold() == self.headers.get("Host", "").casefold()

    def set_session_cookie(self, token, max_age):
        cookie = f"digisolvo_session={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={max_age}"
        if COOKIE_SECURE:
            cookie += "; Secure"
        self.send_header("Set-Cookie", cookie)

    def do_GET(self):
        path = unquote(urlparse(self.path).path)
        if path == "/healthz":
            self.send_json(200, {"status": "ok"})
            return
        if path == "/api/session":
            user = self.request_user()
            if not user:
                self.send_json(401, {"error": "Sign in required"})
                return
            self.send_json(200, {
                key: value
                for key, value in user.items()
                if key not in {"password", "passwordSalt", "passwordHash"}
            })
            return
        if path == "/api/state":
            if not self.request_user():
                self.send_json(401, {"error": "Sign in required"})
                return
            self.send_json(200, public_state(read_state()))
            return
        if Path(path).name.casefold() in {"workspace-state.json", "server.py"}:
            self.send_error(404)
            return
        super().do_GET()

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        if path in {"/api/login", "/api/logout", "/api/state"} and not self.check_origin():
            self.send_json(403, {"error": "Request origin is not allowed"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length < 0 or length > 1024 * 1024:
                self.send_json(413, {"error": "Request is too large"})
                return
            body = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
        except (json.JSONDecodeError, UnicodeDecodeError):
            self.send_json(400, {"error": "Invalid JSON"})
            return

        if path == "/api/logout":
            cookie = SimpleCookie()
            try:
                cookie.load(self.headers.get("Cookie", ""))
                token = cookie["digisolvo_session"].value
            except (KeyError, ValueError):
                token = None
            if token:
                with sessions_lock:
                    sessions.pop(token, None)
            self.send_response(204)
            self.send_header("Cache-Control", "no-store")
            self.set_session_cookie("", 0)
            self.end_headers()
            return

        if path == "/api/state":
            user = self.request_user()
            if not user:
                self.send_json(401, {"error": "Sign in required"})
                return
            if user.get("role") == "Viewer":
                self.send_json(403, {"error": "Your role cannot modify workspace data"})
                return
            with state_lock:
                state = read_state()
                try:
                    if isinstance(body.get("db"), dict):
                        state["db"] = body["db"]
                    if isinstance(body.get("teamUsers"), list):
                        if user.get("role") not in {"Admin", "Manager", "HR"}:
                            self.send_json(403, {"error": "Only authorized users can manage team accounts"})
                            return
                        state["teamUsers"] = prepare_team_users(
                            body["teamUsers"], state.get("teamUsers", [])
                        )
                    if isinstance(body.get("auditLogs"), list):
                        state["auditLogs"] = body["auditLogs"][-100:]
                except ValueError as error:
                    self.send_json(400, {"error": str(error)})
                    return
                write_state(state)
            self.send_json(200, {"ok": True})
            return

        if path == "/api/login":
            email = str(body.get("email", "")).strip().lower()
            password = str(body.get("password", ""))
            ip = self.client_address[0]
            now = time.time()
            with login_attempts_lock:
                attempts = [attempt for attempt in login_attempts.get(ip, []) if now - attempt < 900]
                if len(attempts) >= 10:
                    self.send_json(429, {"error": "Too many sign-in attempts"})
                    return
            with state_lock:
                state = read_state()
                for user in state["teamUsers"]:
                    expires = str(user.get("expires", "")).strip()
                    expired = bool(expires and expires < date.today().isoformat())
                    if str(user.get("email", "")).strip().lower() == email and verify_password(user, password) and user.get("status") == "Active" and not expired:
                        token = secrets.token_urlsafe(32)
                        with sessions_lock:
                            sessions[token] = {"user_id": user["id"], "expires": now + SESSION_TTL_SECONDS}
                        with login_attempts_lock:
                            login_attempts.pop(ip, None)
                        user["lastLogin"] = datetime.now().isoformat(timespec="seconds")
                        state.setdefault("auditLogs", []).append({
                            "time": user["lastLogin"],
                            "user": user["name"],
                            "action": "Signed in",
                            "by": user["name"]
                        })
                        state["auditLogs"] = state["auditLogs"][-100:]
                        write_state(state)
                        safe_user = {
                            key: value
                            for key, value in user.items()
                            if key not in {"password", "passwordSalt", "passwordHash"}
                        }
                        response_body = json.dumps(safe_user, ensure_ascii=False).encode("utf-8")
                        self.send_response(200)
                        self.send_header("Content-Type", "application/json")
                        self.send_header("Content-Length", str(len(response_body)))
                        self.send_header("Cache-Control", "no-store")
                        self.set_session_cookie(token, SESSION_TTL_SECONDS)
                        self.end_headers()
                        self.wfile.write(response_body)
                        return
            with login_attempts_lock:
                login_attempts[ip] = attempts + [now]
            if not state["teamUsers"]:
                self.send_json(503, {"error": "No workspace administrator is configured"})
                return
            self.send_json(401, {"error": "Incorrect email, password or inactive account"})
            return

        self.send_json(404, {"error": "Not found"})


if __name__ == "__main__":
    read_state()
    print(f"DigiSolvo server running on port {PORT}")
    ThreadingHTTPServer(("0.0.0.0", PORT), WorkspaceHandler).serve_forever()
