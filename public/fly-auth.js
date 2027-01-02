var GOOGLE_CLIENT_ID = "437007721003-i8csj3qirbjbgp7d0kjfiso3mevi70q2.apps.googleusercontent.com";
    var GOOGLE_TOKEN_KEY = "fly_google_id_token";
    function googleRedirectUri() {
      var origin = window.location.origin;
      if (origin === "https://fly-e20.pages.dev") return origin;
      return null;
    }
    function googleRandom() {
      var bytes = new Uint8Array(24);
      crypto.getRandomValues(bytes);
      var raw = "";
      for (var i = 0; i < bytes.length; i++) raw += String.fromCharCode(bytes[i]);
      return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    }
    function googleJson(part) {
      var text = part.replace(/-/g, "+").replace(/_/g, "/");
      var bin = atob(text + "=".repeat((4 - (text.length % 4)) % 4));
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return JSON.parse(new TextDecoder().decode(bytes));
    }
    function googleBytes(part) {
      var text = part.replace(/-/g, "+").replace(/_/g, "/");
      var bin = atob(text + "=".repeat((4 - (text.length % 4)) % 4));
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return bytes;
    }
    function savedUsername(sub) {
      try { return localStorage.getItem("fly_username_" + sub) || ""; } catch (e) { return ""; }
    }
    function publishGoogle(user) {
      var username = user && typeof user.username === "string" ? user.username : "";
      var named = /^[a-z0-9_]{3,20}$/.test(username);
      window.flyAuth = {
        phase: !user ? "signed_out" : (named ? "ready" : "needs_username"),
        localOnly: true,
        userId: user ? user.id : null,
        email: user ? (user.email || null) : null,
        username: named ? username : null,
        signInGoogle: flyGoogleRedirect,
        signOut: flyGoogleSignOut,
        chooseUsername: flyChooseUsername,
        pull: function () { return Promise.resolve(null); },
        push: function () { return Promise.resolve({ ok: false, error: "offline" }); }
      };
      window.dispatchEvent(new Event("fly-auth"));
    }
    function verifyGoogleToken(token, nonce) {
      var parts = String(token || "").split(".");
      if (parts.length !== 3) return Promise.reject(new Error("bad token"));
      var header = googleJson(parts[0]);
      var claims = googleJson(parts[1]);
      var now = Math.floor(Date.now() / 1000);
      if (!header || header.alg !== "RS256" || !claims || typeof claims.sub !== "string" || !claims.sub) return Promise.reject(new Error("bad token"));
      if (claims.iss !== "accounts.google.com" && claims.iss !== "https://accounts.google.com") return Promise.reject(new Error("bad token"));
      if (claims.aud !== GOOGLE_CLIENT_ID || !Number.isFinite(claims.exp) || !(claims.exp > now)) return Promise.reject(new Error("bad token"));
      if (nonce && claims.nonce !== nonce) return Promise.reject(new Error("bad token"));
      if (claims.email_verified !== true && claims.email_verified !== "true") return Promise.reject(new Error("bad token"));
      return fetch("https://www.googleapis.com/oauth2/v3/certs").then(function (res) { return res.json(); }).then(function (certs) {
        var jwk = (certs.keys || []).find(function (key) { return key.kid === header.kid; });
        if (!jwk) throw new Error("bad token");
        return crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]).then(function (key) {
          return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, googleBytes(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
        }).then(function (valid) {
          if (!valid) throw new Error("bad token");
          return claims;
        });
      });
    }
    function rememberGoogleToken(token, nonce) {
      return verifyGoogleToken(token, nonce).then(function (claims) {
        try { localStorage.setItem(GOOGLE_TOKEN_KEY, token); } catch (e) {}
        publishGoogle({ id: claims.sub, email: claims.email || "", username: savedUsername(claims.sub) });
      });
    }
    function flyGoogleRedirect() {
      var nonce = googleRandom();
      var state = googleRandom();
      try {
        sessionStorage.setItem("fly_google_nonce", nonce);
        sessionStorage.setItem("fly_google_state", state);
      } catch (e) {}
      var redirect = googleRedirectUri();
      if (!redirect) { window.location.assign("https://fly-e20.pages.dev/"); return; }
      var url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.searchParams.set("client_id", GOOGLE_CLIENT_ID);
      url.searchParams.set("redirect_uri", redirect);
      url.searchParams.set("response_type", "id_token");
      url.searchParams.set("scope", "openid email profile");
      url.searchParams.set("nonce", nonce);
      url.searchParams.set("state", state);
      url.searchParams.set("prompt", "select_account");
      try {
        if (window.top && window.top !== window) { window.top.location.href = url.toString(); return; }
      } catch (e) {}
      window.location.href = url.toString();
    }
    function flyGoogleSignOut() {
      try { localStorage.removeItem(GOOGLE_TOKEN_KEY); } catch (e) {}
      publishGoogle(null);
      return Promise.resolve();
    }
    function flyChooseUsername(name) {
      var auth = window.flyAuth;
      if (!/^[a-z0-9_]{3,20}$/.test(name)) return Promise.resolve({ok:false,error:"use 3-20 letters, numbers, or underscores"});
      if (!auth || !auth.userId) return Promise.resolve({ ok: false, error: "sign in first" });
      try { localStorage.setItem("fly_username_" + auth.userId, name); } catch (e) {}
      publishGoogle({ id: auth.userId, email: auth.email, username: name });
      return Promise.resolve({ ok: true, username: name });
    }
    window.flyRestoreGoogle = function () {
      var hash = new URLSearchParams((window.location.hash || "").replace(/^#/, ""));
      var returned = hash.get("id_token");
      var failed = hash.get("error");
      if (returned || failed) {
        try { history.replaceState({}, "", window.location.pathname + window.location.search); } catch (e) {}
      }
      if (failed) { publishGoogle(null); return; }
      if (returned) {
        var nonce = "", state = "";
        try {
          nonce = sessionStorage.getItem("fly_google_nonce") || "";
          state = sessionStorage.getItem("fly_google_state") || "";
          sessionStorage.removeItem("fly_google_nonce");
          sessionStorage.removeItem("fly_google_state");
        } catch (e) {}
        if (!nonce || !state || hash.get("state") !== state) { publishGoogle(null); return; }
        rememberGoogleToken(returned, nonce).catch(function () { publishGoogle(null); });
        return;
      }
      var stored = "";
      try { stored = localStorage.getItem(GOOGLE_TOKEN_KEY) || ""; } catch (e) {}
      if (!stored) { publishGoogle(null); return; }
      rememberGoogleToken(stored, "").catch(function () {
        try { localStorage.removeItem(GOOGLE_TOKEN_KEY); } catch (e) {}
        publishGoogle(null);
      });
    };
    window.flyAuth = { phase: "loading", localOnly: true };
