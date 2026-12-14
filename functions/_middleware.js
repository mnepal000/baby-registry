// Password gate for /care/ only. The password lives in the Cloudflare
// Pages secret CARE_PASSWORD, never in this repo. Fails closed if unset.

const COOKIE = "dallu_care";
const MAX_AGE = 60 * 60 * 24 * 30;

function loginPage(error) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Dallu Care Guide</title>
<style>
  body{font-family:system-ui,-apple-system,sans-serif;background:#eaf0f7;color:#16233a;
       display:flex;min-height:100dvh;align-items:center;justify-content:center;margin:0;padding:20px}
  main{background:#fff;border-radius:18px;padding:28px 24px;max-width:360px;width:100%;
       box-shadow:0 10px 34px rgba(22,35,58,.14)}
  h1{font-size:22px;margin:0 0 6px} p{color:#52637a;margin:0 0 18px;line-height:1.45}
  label{display:block;font-weight:700;margin-bottom:8px}
  input{width:100%;box-sizing:border-box;font-size:17px;padding:13px 14px;border:1.5px solid #b9c7da;
        border-radius:12px;margin-bottom:14px}
  button{width:100%;font-size:17px;font-weight:800;padding:14px;border:0;border-radius:12px;
         background:#2456a6;color:#fff;cursor:pointer}
  .err{color:#b3261e;font-weight:700;margin:0 0 14px}
  @media (prefers-color-scheme:dark){body{background:#0e1622;color:#e8eef7}
    main{background:#182437} p{color:#a9b8cc} input{background:#0e1622;color:#e8eef7;border-color:#33465f}}
</style></head><body><main>
<h1>Dallu Care Guide</h1>
<p>This guide is private. Enter the family password to continue.</p>
${error ? `<p class="err">${error}</p>` : ""}
<form method="POST" action="/care/">
<label for="pw">Password</label>
<input id="pw" name="password" type="password" autocomplete="current-password" required autofocus>
<button type="submit">Open the guide</button>
</form></main></body></html>`;
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function isAuthed(request, secret) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!match) return false;
  const [expiry, sig] = decodeURIComponent(match[1]).split(".");
  if (!expiry || !sig || Number(expiry) < Date.now()) return false;
  return safeEqual(sig, await hmacHex(secret, `dallu-care:${expiry}`));
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.pathname !== "/care" && !url.pathname.startsWith("/care/")) {
    return context.next();
  }
  const secret = context.env.CARE_PASSWORD;
  if (!secret) {
    return new Response(loginPage("Password protection is not set up yet. Please try again later."), {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  if (context.request.method === "POST") {
    const form = await context.request.formData().catch(() => null);
    const password = form ? String(form.get("password") || "") : "";
    if (safeEqual(password, secret)) {
      const expiry = Date.now() + MAX_AGE * 1000;
      const sig = await hmacHex(secret, `dallu-care:${expiry}`);
      return new Response(null, {
        status: 303,
        headers: {
          Location: "/care/",
          "Set-Cookie": `${COOKIE}=${expiry}.${sig}; Path=/care; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
          "Cache-Control": "no-store",
        },
      });
    }
    return new Response(loginPage("That password did not match. Please try again."), {
      status: 401,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  if (!(await isAuthed(context.request, secret))) {
    return new Response(loginPage(""), {
      status: 401,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const response = await context.next();
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.set("Cache-Control", "private, no-store");
  return new Response(response.body, { status: response.status, headers });
}
