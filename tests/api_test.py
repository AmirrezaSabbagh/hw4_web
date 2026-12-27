"""Run from project root: python tests/api_test.py (starts its own isolated mock)."""
import json
import sys
import threading
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from mock_server import MockHandler, HTTPServer, CONTRACT
from jsonschema import Draft7Validator, FormatChecker, RefResolver

server = HTTPServer(("127.0.0.1", 0), MockHandler)
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{server.server_port}"
count = 0


def call(method, path, status, body=None, token=None, schema_path=None):
    global count
    headers = {"Accept":"application/json"}
    if token is not None:
        headers["Authorization"] = "Bearer " + token
    if body is not None:
        headers["Content-Type"] = "application/json"
    req = Request(base + path, data=json.dumps(body).encode() if body is not None else None,
                  headers=headers, method=method)
    try:
        res = urlopen(req, timeout=3)
    except HTTPError as exc:
        res = exc
    with res:
        assert res.status == status, (method,path,res.status,status)
        value = json.load(res)
        assert res.headers["Access-Control-Allow-Origin"] == "*"
    operation = CONTRACT["paths"][schema_path or path][method.lower()]
    schema = operation["responses"][str(status)]["content"]["application/json"]["schema"]
    # The OpenAPI URL schema uses nullable (not a JSON Schema keyword).
    def nullable(obj):
        if isinstance(obj, dict):
            if obj.get("nullable") and isinstance(obj.get("type"), str):
                obj["type"] = [obj["type"], "null"]
            for val in obj.values():
                nullable(val)
        elif isinstance(obj, list):
            for val in obj:
                nullable(val)
    from copy import deepcopy
    rewritten = deepcopy(CONTRACT)
    nullable(rewritten)
    validator = Draft7Validator(schema, resolver=RefResolver.from_schema(rewritten), format_checker=FormatChecker())
    validator.validate(value)
    count += 1
    return value


try:
    demo = {"username":"demo_user","password":"example-password"}
    call("POST","/users",409,demo)
    call("POST","/users",400,{"username":"$","password":"short"})
    call("POST","/login",401,dict(demo,password="wrong-pass"))
    token = call("POST","/login",200,demo)["access_token"]
    call("GET","/urls",401)
    items = call("GET","/urls",200,token=token)
    assert {u["status"] for u in items} == {"up","down","pending"}
    for uid, expected in [(1,100),(2,0),(3,100)]:
        data = call("GET",f"/urls/{uid}/statistics?date=2026-12-05",200,token=token,schema_path="/urls/{id}/statistics")
        assert data["total_checks"] == expected
        assert data["successful_checks"] + data["failed_checks"] == expected
        alerts = call("GET",f"/urls/{uid}/alerts",200,token=token,schema_path="/urls/{id}/alerts")
        assert len(alerts) == (1 if uid==1 else 0)
    call("GET","/urls/99/alerts",404,token=token,schema_path="/urls/{id}/alerts")
    call("GET","/urls/1/statistics?date=bad",400,token=token,schema_path="/urls/{id}/statistics")
    call("POST","/urls",400,{"url":"ftp://example.com","interval_seconds":29,"failure_threshold":101},token)
    item = call("POST","/urls",201,{"url":"https://test.example","interval_seconds":30,"failure_threshold":0},token)
    uid = item["id"]
    assert item["status"] == "pending" and item["last_checked_at"] is None
    changed = call("PATCH",f"/urls/{uid}",200,{"interval_seconds":300,"failure_threshold":100},token,"/urls/{id}")
    assert changed["url"] == item["url"] and changed["interval_seconds"] == 300
    call("PATCH",f"/urls/{uid}",400,{"url":"https://other.example"},token,"/urls/{id}")
    new = {"username":"new_user","password":"example-password"}
    call("POST","/users",201,new)
    other = call("POST","/login",200,new)["access_token"]
    assert call("GET","/urls",200,token=other) == []
    call("GET",f"/urls/{uid}/alerts",404,token=other,schema_path="/urls/{id}/alerts")
    for n in range(20):
        call("POST","/urls",201,{"url":f"https://example.com/{n}","interval_seconds":30,"failure_threshold":3},other)
    call("POST","/urls",409,{"url":"https://example.com/21","interval_seconds":30,"failure_threshold":3},other)
    print(f"PASS: {count} HTTP responses checked against OpenAPI response schemas.")
finally:
    server.shutdown()
    server.server_close()
