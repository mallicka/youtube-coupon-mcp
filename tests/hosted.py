"""OAuth interoperability test with ephemeral WebAuthn registration and assertion."""

import hashlib
import json
import os
import secrets
import tempfile
from datetime import UTC
from urllib.parse import parse_qs, urlsplit

import cbor2
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from webauthn.helpers import bytes_to_base64url as b64


def sha(data):
    return hashlib.sha256(data).digest()


class TestDevice:
    def __init__(self):
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.credential = secrets.token_bytes(32)

    def respond(self, origin, challenge, create):
        client = json.dumps(
            {
                "type": "webauthn.create" if create else "webauthn.get",
                "challenge": challenge,
                "origin": origin,
            }
        ).encode()
        rp_hash = sha(urlsplit(origin).hostname.encode())
        data = rp_hash + bytes([0x45 if create else 0x05]) + (1 if create else 2).to_bytes(4, "big")
        response = {"clientDataJSON": b64(client)}
        if create:
            public = self.key.public_key().public_numbers()
            cose = cbor2.dumps(
                {1: 2, 3: -7, -1: 1, -2: public.x.to_bytes(32, "big"), -3: public.y.to_bytes(32, "big")}
            )
            data += bytes(16) + len(self.credential).to_bytes(2, "big") + self.credential + cose
            response["attestationObject"] = b64(
                cbor2.dumps({"fmt": "none", "attStmt": {}, "authData": data})
            )
        else:
            response["authenticatorData"] = b64(data)
            response["signature"] = b64(self.key.sign(data + sha(client), ec.ECDSA(hashes.SHA256())))
        return {
            "type": "public-key",
            "id": b64(self.credential),
            "rawId": b64(self.credential),
            "response": response,
        }


def check(c, origin, verify_catalog=None):
    resource = origin + "/mcp"
    headers = {"accept": "application/json, text/event-stream"}

    def rpc(method, params, expected=200):
        response = c.post(
            "/mcp", headers=headers, json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        )
        assert response.status_code == expected, (method, response.status_code)
        if expected == 401:
            assert "resource_metadata" in response.headers["www-authenticate"]
        else:
            return response.json()["result"]

    rpc("tools/list", {}, 401)
    assert c.get("/.well-known/oauth-protected-resource/mcp").json()["resource"] == resource
    assert c.get("/.well-known/oauth-protected-resource").json()["resource"] == resource
    meta = c.get("/.well-known/oauth-authorization-server").json()
    assert "S256" in meta["code_challenge_methods_supported"]
    print("OAuth discovery and anonymous challenge passed")
    redirect = "http://127.0.0.1:58123/callback"
    r = c.post(
        "/register",
        json={
            "redirect_uris": [redirect],
            "client_name": "Coupon integration check",
            "grant_types": ["authorization_code", "refresh_token"],
            "token_endpoint_auth_method": "none",
        },
    )
    assert r.status_code == 201, r.status_code
    client_id = r.json()["client_id"]
    assert (
        c.post("/register", json={"redirect_uris": ["http://example.com/callback"]}).status_code == 400
    )
    device = TestDevice()
    for mode in ["create", "get"]:
        verifier = secrets.token_urlsafe(48)
        state = secrets.token_urlsafe()
        params = {
            "client_id": client_id,
            "redirect_uri": redirect,
            "code_challenge_method": "S256",
            "code_challenge": b64(sha(verifier.encode())),
            "state": state,
            "response_type": "code",
            "resource": resource,
            "scope": "coupons:read",
        }
        auth = c.get("/authorize", params=params)
        assert auth.status_code in (302, 303, 307), auth.status_code
        location = auth.headers["location"]
        assert location.startswith(origin + "/connect?"), "Check authorization redirect"
        ticket = parse_qs(urlsplit(location).query)["ticket"][0]
        page = c.get(location)
        assert page.status_code == 200, page.status_code
        options = json.JSONDecoder().raw_decode(page.text.split("const options=", 1)[1])[0]
        cred = device.respond(origin, options[mode]["challenge"], mode == "create")
        r = c.post(
            "/connect/verify",
            headers={"origin": origin},
            json={"ticket": ticket, "credential": cred, "mode": mode},
        )
        assert r.status_code == 200, r.status_code
        callback = r.json()["redirect"]
        assert callback.startswith(redirect + "?")
        granted = parse_qs(urlsplit(callback).query)
        assert granted["state"] == [state]
        payload = {
            "grant_type": "authorization_code",
            "client_id": client_id,
            "resource": resource,
            "redirect_uri": redirect,
            "code": granted["code"][0],
            "code_verifier": verifier,
        }
        assert (
            c.post("/token", data={**payload, "resource": "https://example.org/mcp"}).status_code == 400
        )
        answer = c.post("/token", data=payload)
        assert answer.status_code == 200, answer.status_code
        print("Passkey", mode, "and PKCE exchange passed")
        tokens = answer.json()
        assert c.post("/token", data=payload).status_code in (400, 401)
        headers["authorization"] = "Bearer " + tokens["access_token"]
        result = rpc(
            "initialize",
            {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "check", "version": "1"},
            },
        )
        assert result["serverInfo"]["name"] == "ClipDeals"
        tools = rpc("tools/list", {})["tools"]
        assert {t["name"] for t in tools} == {"list_buckets", "sync_status", "search_deals"}
        assert all(t["annotations"]["readOnlyHint"] for t in tools)
        result = rpc(
            "tools/call",
            {"name": "search_deals", "arguments": {"channel": "Fireship", "months_back": 2}},
        )
        assert not result.get("isError"), "Search failed"
        print("MCP search returned", result["structuredContent"]["total"], "Fireship offers")
        if mode == "create" and verify_catalog:
            verify_catalog(rpc)
        r = c.post(
            "/token",
            data={
                "grant_type": "refresh_token",
                "refresh_token": tokens["refresh_token"],
                "resource": resource,
                "client_id": client_id,
            },
        )
        assert r.status_code == 200, r.status_code
        rotated = r.json()
        assert rotated["refresh_token"] != tokens["refresh_token"]
        headers["authorization"] = "Bearer " + rotated["access_token"]
        rpc("tools/list", {})
        assert (
            c.post(
                "/revoke", data={"client_id": client_id, "token": rotated["refresh_token"]}
            ).status_code
            == 200
        )
        rpc("tools/list", {}, 401)
        print("Refresh, rotation, revocation passed")


if __name__ == "__main__":
    import pgserver
    from starlette.testclient import TestClient

    with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
        db = pgserver.get_server(tmp)
        try:
            os.environ.update(MCP_ORIGIN="https://localhost", DATABASE_URL=db.get_uri())
            from datetime import datetime

            from api.index import CHANNEL_IDS, app
            from hosted.store import connection, put

            async def seed():
                async with connection() as conn:
                    await put(
                        conn,
                        "index",
                        "public",
                        {
                            "status": {"finished": "today"},
                            "deals": [
                                {
                                    "channel_name": "Fireship",
                                    "channel_id": CHANNEL_IDS["fireship"],
                                    "published_at": datetime.now(UTC).isoformat(),
                                    "code": "TEST",
                                },
                                {
                                    "channel_name": "Nate Herk | AI Automation",
                                    "channel_id": CHANNEL_IDS["nateherk"],
                                    "bucket": "automation",
                                    "published_at": datetime.now(UTC).isoformat(),
                                    "code": "DEMO",
                                },
                            ],
                        },
                    )

            import asyncio

            def verify_catalog(rpc):
                for alias in ("@NateHerk", "Nate Herk", "Nate Herk | AI Automation"):
                    response = rpc(
                        "tools/call",
                        {"name": "search_deals", "arguments": {"channel": alias}},
                    )["structuredContent"]
                    assert response["total"] == 1 and response["deals"][0]["code"] == "DEMO"

            asyncio.run(seed())
            with TestClient(app, base_url="https://localhost", follow_redirects=False) as client:
                check(client, "https://localhost", verify_catalog)
        finally:
            db.cleanup()
