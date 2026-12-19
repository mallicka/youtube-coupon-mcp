import html
import json
import secrets
from urllib.parse import urlsplit

from psycopg.errors import UniqueViolation
from starlette.responses import HTMLResponse, JSONResponse
from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url
from webauthn.helpers.exceptions import WebAuthnException
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from .auth import ORIGIN, RESOURCE, RP, grant_code
from .store import connection, lookup, put, read

UV = UserVerificationRequirement.REQUIRED


def page(body):
    return HTMLResponse(
        """<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ClipDeals · YouTube coupon search</title>
<style>
*{box-sizing:border-box}body{font:16px/1.55 system-ui;background:#f6f5fc;color:#221f35;
margin:0;min-height:100svh;display:grid;place-items:center;padding:18px}
main{background:white;border:1px solid #e3dfef;box-shadow:0 8px 40px #5032ac09;
border-radius:24px;padding:clamp(22px,5vw,40px);width:min(100%,470px);overflow-wrap:anywhere}
strong,a{color:#6343d9}h1{font-size:1.65rem;line-height:1.2;letter-spacing:-.04em}
p{color:#534f67}code{background:#f3f1fc;display:block;padding:12px;border-radius:8px}
button{display:block;width:100%;padding:12px;border:1px solid #dad4eb;
background:white;color:#4729bb;font:inherit;font-weight:600;border-radius:10px;margin-top:10px;cursor:pointer}
button:first-of-type{background:#6442dd;color:white}button:disabled{opacity:.6}
small{color:#665f7e;display:block;margin-top:18px}#error{color:#a12b42}
</style><main><strong>▶ &nbsp;ClipDeals</strong>"""
        + body
        + "</main></html>"
    )


async def home(request):
    return page(f"""<h1>YouTube coupon search for AI agents</h1>
    <p>Add this Streamable HTTP server in your agent’s connector settings and choose OAuth.</p>
    <code>{html.escape(RESOURCE)}</code>
    <p>Use your device’s passkey to connect. Try asking for Fireship coupons from the past two months.</p>
    <small>Public video descriptions only. Offers can expire. Check the terms before purchase.</small>
    <p><a href="https://github.com/mallicka/youtube-coupon-mcp">Source and setup guide ↗</a></p>""")


async def consent(request):
    ticket = request.query_params.get("ticket", "")
    flow = await lookup("flow", ticket) if len(ticket) == 43 else None
    if not flow:
        return HTMLResponse("This request expired. Reconnect from your agent.", 400)
    challenge = base64url_to_bytes(flow["challenge"])
    registration = generate_registration_options(
        rp_id=RP,
        rp_name="ClipDeals",
        user_id=base64url_to_bytes(flow["subject"]),
        user_name="Reader " + flow["subject"][:8],
        challenge=challenge,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED,
            require_resident_key=True,
            user_verification=UV,
        ),
    )
    authentication = generate_authentication_options(rp_id=RP, challenge=challenge, user_verification=UV)
    options = json.dumps(
        {
            "create": json.loads(options_to_json(registration)),
            "get": json.loads(options_to_json(authentication)),
        }
    ).replace("<", "\\u003c")
    recipient = html.escape(urlsplit(flow["params"]["redirect_uri"]).netloc)
    nonce = secrets.token_urlsafe(24)
    response = page(
        f"""<h1>Allow coupon search?</h1>
    <p>This agent can search the public coupon index and view creator lists and refresh status.</p>
    <code>{recipient}</code>
    <p>Continue only if you recognize this destination. To cancel, close this tab.</p>
    <button id="create">Create a passkey and allow</button>
    <button id="get">Allow with an existing passkey</button>
    <p role="alert" id="error"></p>
    <small>We store a random reader ID and your passkey’s public verification data. Your biometric data stays on your device. Disconnect in your agent’s settings.</small>
    <script nonce="{nonce}">const options={options};</script>
    <script nonce="{nonce}">"""
        + SCRIPT
        + "</script>"
    )
    response.headers["Content-Security-Policy"] = (
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-"
        + nonce
        + "'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
    )
    return response


SCRIPT = """
const buttons=document.querySelectorAll('button');
async function approve(mode){
  buttons.forEach(b=>b.disabled=true);
  const message=document.querySelector('#error');
  message.textContent='';
  try{
    const creating=mode==='create';
    if(!window.PublicKeyCredential?.parseCreationOptionsFromJSON)
      throw Error('Open this page in a current browser that supports passkeys.');
    const publicKey=creating ? PublicKeyCredential.parseCreationOptionsFromJSON(options.create)
        : PublicKeyCredential.parseRequestOptionsFromJSON(options.get);
    const credential=await navigator.credentials[mode]({publicKey});
    const ticket=new URLSearchParams(location.search).get('ticket');
    const result=await fetch('/connect/verify',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({mode,ticket,credential:credential.toJSON()})});
    if(!result.ok)throw Error('Could not verify this passkey. Reconnect from your agent.');
    location.replace((await result.json()).redirect);
  }catch(e){
    message.textContent=e.name==='NotAllowedError'?'Passkey request canceled. Try again when ready.':e.message;
    buttons.forEach(b=>b.disabled=false);
  }
}
buttons.forEach(b=>b.onclick=()=>approve(b.id));
"""


async def verify(request):
    if (
        request.headers.get("origin") != ORIGIN
        or request.headers.get("content-type") != "application/json"
    ):
        return JSONResponse({"error": "Invalid origin or request type"}, 403)
    try:
        data = await request.json()
        mode, credential = data["mode"], data["credential"]
        async with connection() as db:
            flow = await read(db, "flow", data["ticket"], consume=True)
            if not flow or mode not in ("get", "create"):
                raise ValueError()
            args = {
                "credential": credential,
                "expected_origin": ORIGIN,
                "expected_rp_id": RP,
                "expected_challenge": base64url_to_bytes(flow["challenge"]),
                "require_user_verification": True,
            }
            if mode == "create":
                result = verify_registration_response(**args)
                subject = flow["subject"]
                await put(
                    db,
                    "passkey",
                    bytes_to_base64url(result.credential_id),
                    {
                        "subject": subject,
                        "key": bytes_to_base64url(result.credential_public_key),
                        "counter": result.sign_count,
                    },
                )
            else:
                key = await read(db, "passkey", credential["id"], consume=True)
                if not key:
                    raise ValueError()
                result = verify_authentication_response(
                    **args,
                    credential_public_key=base64url_to_bytes(key["key"]),
                    credential_current_sign_count=key["counter"],
                )
                subject = key["subject"]
                key["counter"] = result.new_sign_count
                await put(db, "passkey", credential["id"], key)
            redirect = await grant_code(db, flow, subject)
        return JSONResponse({"redirect": redirect})
    except (ValueError, TypeError, KeyError, AttributeError, WebAuthnException, UniqueViolation):
        return JSONResponse({"error": "Passkey verification failed"}, 400)
