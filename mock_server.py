"""Local development mock. No database or real HTTP monitoring is performed."""
from copy import deepcopy
from datetime import datetime, timezone, date
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
import json
import re
import secrets
import hashlib

import yaml
from jsonschema import Draft7Validator, FormatChecker

CONTRACT = yaml.safe_load(Path(__file__).with_name("http-monitor.yaml").read_text(encoding="utf-8"))
PATHS = CONTRACT["paths"]


def example(path, method, status):
    return deepcopy(PATHS[path][method]["responses"][str(status)]["content"]["application/json"]["example"])


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def digest(password):
    # Mock-only storage; do not use this as a production password implementation.
    return hashlib.sha256(password.encode()).hexdigest()


# All seed records come from the OpenAPI examples; variations exercise the UI.
down = example("/urls", "get", 200)[0]
pending = example("/urls", "post", 201)
pending["url"] = "https://example.org"
up = dict(down, id=3, url="https://example.net", status="up",
          last_status_code=200, consecutive_failures=0)
users = {"demo_user": {"id": 1, "password": digest("example-password"),
                       "urls": [down, pending, up]}}
tokens = {}


class MockHandler(BaseHTTPRequestHandler):
    def send_json(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        if status == 401:
            self.send_header("WWW-Authenticate", "Bearer")
        self.end_headers()
        self.wfile.write(body)

    def error(self, path, method, status):
        self.send_json(status, example(path, method, status))

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def read_body(self, path, method):
        if self.headers.get_content_type() != "application/json":
            self.error(path, method, 415)
            return None
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 16000:
                raise ValueError()
            data = json.loads(self.rfile.read(length))
            schema = PATHS[path][method]["requestBody"]["content"]["application/json"]["schema"]
            Draft7Validator(schema, format_checker=FormatChecker()).validate(data)
            # URI syntax alone does not ensure an HTTP host exists.
            if "url" in data and not urlsplit(data["url"]).hostname:
                raise ValueError()
            return data
        except Exception:
            self.error(path, method, 400)
            return None

    def authenticate(self, path, method):
        header = self.headers.get("Authorization", "")
        user = tokens.get(header[7:]) if header.startswith("Bearer ") else None
        if not user:
            self.error(path, method, 401)
            return None
        return users[user]

    def do_POST(self):
        path = urlsplit(self.path).path
        if path not in ("/users", "/login", "/urls"):
            self.send_json(404, {"code": "not_found", "message": "Route not found"})
            return
        if path in ("/users", "/login"):
            data = self.read_body(path, "post")
            if data is None:
                return
            name, password = data["username"], data["password"]
            if path == "/users":
                if name in users:
                    self.error(path, "post", 409)
                    return
                uid = len(users) + 1
                users[name] = {"id": uid, "password": digest(password), "urls": []}
                self.send_json(201, {"id": uid, "username": name})
            else:
                if name not in users or users[name]["password"] != digest(password):
                    self.error(path, "post", 401)
                    return
                response = example(path, "post", 200)
                response["access_token"] = secrets.token_urlsafe(24)
                tokens[response["access_token"]] = name
                self.send_json(200, response)
            return
        user = self.authenticate(path, "post")
        if user is None:
            return
        data = self.read_body(path, "post")
        if data is None:
            return
        if len(user["urls"]) >= 20:
            self.error(path, "post", 409)
            return
        item = example(path, "post", 201)
        item.update(data, id=max((u["id"] for u in user["urls"]), default=0)+1,
                    created_at=timestamp())
        user["urls"].append(item)
        self.send_json(201, item)

    def lookup(self, path, method, uid):
        user = self.authenticate(path, method)
        if user is None:
            return None
        item = next((u for u in user["urls"] if u["id"] == uid), None)
        if item is None:
            self.error(path, method, 404)
        return item

    def do_PATCH(self):
        match = re.fullmatch(r"/urls/([1-9][0-9]*)", urlsplit(self.path).path)
        if not match:
            self.send_json(404, {"code":"not_found", "message":"Route not found"})
            return
        path = "/urls/{id}"
        item = self.lookup(path, "patch", int(match[1]))
        if item is None:
            return
        data = self.read_body(path, "patch")
        if data is None:
            return
        item.update(data)
        self.send_json(200, item)

    def do_GET(self):
        request = urlsplit(self.path)
        if request.path == "/urls":
            user = self.authenticate("/urls", "get")
            if user is not None:
                self.send_json(200, user["urls"])
            return
        match = re.fullmatch(r"/urls/([1-9][0-9]*)/(statistics|alerts)", request.path)
        if not match:
            self.send_json(404, {"code":"not_found", "message":"Route not found"})
            return
        uid, kind = int(match[1]), match[2]
        path = "/urls/{id}/" + kind
        item = self.lookup(path, "get", uid)
        if item is None:
            return
        if kind == "alerts":
            # The sample alert belongs to the seeded down URL only.
            result = example(path, "get", 200) if item is down else []
        else:
            dates = parse_qs(request.query).get("date", [])
            try:
                if len(dates) != 1 or date.fromisoformat(dates[0]).isoformat() != dates[0]:
                    raise ValueError()
            except ValueError:
                self.error(path, "get", 400)
                return
            result = example(path, "get", 200)
            result.update(url_id=uid, date=dates[0])
            if dates[0] != "2026-12-05" or item not in (down, up):
                result.update(total_checks=0, successful_checks=0, failed_checks=0)
            elif item is up:
                result.update(total_checks=100, successful_checks=100, failed_checks=0)
        self.send_json(200, result)


if __name__ == "__main__":
    print("Mock API: http://localhost:4010 (Ctrl+C to stop)", flush=True)
    HTTPServer(("127.0.0.1", 4010), MockHandler).serve_forever()
