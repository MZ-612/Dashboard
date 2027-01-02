import os
import secrets
import tempfile
import unittest
from unittest.mock import patch

from app import create_app


class DashboardApiTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.database = os.path.join(self.temporary.name, "workspace.sqlite3")
        self.admin_password = secrets.token_urlsafe(24)
        self.staff_password = secrets.token_urlsafe(24)
        self.viewer_password = secrets.token_urlsafe(24)
        with patch.dict(os.environ, {
            "DIGISOLVO_ADMIN_NAME": "Test Admin",
            "DIGISOLVO_ADMIN_EMAIL": "admin@example.test",
            "DIGISOLVO_ADMIN_PASSWORD": self.admin_password,
        }):
            self.app = create_app({
                "TESTING": True,
                "DATABASE_PATH": self.database,
                "COOKIE_SECURE": False,
            })
        self.client = self.app.test_client()

    def tearDown(self):
        self.temporary.cleanup()

    def login(self, client=None, email="admin@example.test", password=None):
        return (client or self.client).post(
            "/api/login",
            json={"email": email, "password": password or self.admin_password},
        )

    def test_login_returns_httponly_session_and_never_returns_password_hash(self):
        self.assertEqual(self.client.get("/api/session").get_json(), {"authenticated": False})
        response = self.login()
        self.assertEqual(response.status_code, 200)
        cookie = response.headers["Set-Cookie"]
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Lax", cookie)
        state = self.client.get("/api/state").get_json()
        self.assertEqual(state["user"]["name"], "Test Admin")
        self.assertNotIn("password_hash", state["user"])
        self.assertEqual(state["db"]["orders"], [])
        self.assertTrue(self.client.get("/api/session").get_json()["authenticated"])

    def test_private_api_rejects_anonymous_and_cross_origin_requests(self):
        self.assertEqual(self.client.get("/api/state").status_code, 401)
        self.assertEqual(self.client.put("/api/state", json={"db": {}}).status_code, 401)
        response = self.client.post(
            "/api/login",
            json={"email": "admin@example.test", "password": self.admin_password},
            headers={"Origin": "https://attacker.example"},
        )
        self.assertEqual(response.status_code, 403)

    def test_sign_out_revokes_the_server_session(self):
        self.login()
        response = self.client.post("/api/logout", json={})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.client.get("/api/state").status_code, 401)

    def test_page_permissions_limit_state_reads_and_writes(self):
        self.assertEqual(self.login().status_code, 200)
        response = self.client.post("/api/team", json={
            "name": "Store Staff",
            "email": "staff@example.test",
            "password": self.staff_password,
            "role": "Staff",
            "status": "Active",
            "permissions": ["overview", "orders"],
        })
        self.assertEqual(response.status_code, 201)
        staff_client = self.app.test_client()
        self.assertEqual(self.login(staff_client, "staff@example.test", self.staff_password).status_code, 200)
        state = staff_client.get("/api/state").get_json()
        self.assertIn("orders", state["db"])
        self.assertNotIn("products", state["db"])
        self.assertEqual(staff_client.put("/api/state", json={"db": {"products": []}}).status_code, 403)
        self.assertEqual(staff_client.put("/api/state", json={"db": {"orders": [{"id": "O-1"}]}}).status_code, 200)

    def test_viewer_cannot_write_even_when_given_a_record_page(self):
        self.login()
        created = self.client.post("/api/team", json={
            "name": "Read Only",
            "email": "viewer@example.test",
            "password": self.viewer_password,
            "role": "Viewer",
            "status": "Active",
            "permissions": ["overview", "orders"],
        })
        self.assertEqual(created.status_code, 201)
        viewer = self.app.test_client()
        self.assertEqual(self.login(viewer, "viewer@example.test", self.viewer_password).status_code, 200)
        self.assertEqual(viewer.put("/api/state", json={"db": {"orders": [{"id": "O-2"}]}}).status_code, 403)

    def test_repeated_failed_logins_are_rate_limited(self):
        wrong_password = secrets.token_urlsafe(24)
        for _ in range(5):
            self.assertEqual(self.login(password=wrong_password).status_code, 401)
        self.assertEqual(self.login(password=wrong_password).status_code, 429)

    def test_admin_can_create_update_and_deactivate_accounts(self):
        self.login()
        admin_id = self.client.get("/api/state").get_json()["user"]["id"]
        last_admin = self.client.put(f"/api/team/{admin_id}", json={"role": "Manager"})
        self.assertEqual(last_admin.status_code, 409)
        created = self.client.post("/api/team", json={
            "name": "Agency Manager",
            "email": "manager@example.test",
            "password": self.staff_password,
            "role": "Manager",
            "status": "Active",
            "permissions": ["overview", "projects"],
        })
        self.assertEqual(created.status_code, 201)
        user_id = created.get_json()["user"]["id"]
        updated = self.client.put(f"/api/team/{user_id}", json={"status": "Inactive"})
        self.assertEqual(updated.status_code, 200)
        member_client = self.app.test_client()
        self.assertEqual(self.login(member_client, "manager@example.test", self.staff_password).status_code, 401)


if __name__ == "__main__":
    unittest.main()
