import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { signIn, signOut } from "@/lib/auth/client";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getFlyProfile, pullFlyState, pushFlyState, setFlyUsername, type FlyPayload } from "@/lib/fly-sync";
import { flyMarkup } from "@/fly/markup";
import engineSource from "@/fly/engine.js?raw";
import iconsSource from "@/fly/icons.js?raw";
import fsrsSource from "@/fly/fsrs-v6.js?raw";
import schedulerSource from "@/fly/scheduler.js?raw";

type FlyPhase = "loading" | "signed_out" | "needs_username" | "ready";

type FlyAuth = {
  phase: FlyPhase;
  userId: string | null;
  email: string | null;
  username: string | null;
  signInGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  chooseUsername: (name: string) => Promise<{ ok: true; username: string } | { ok: false; error: string }>;
  pull: () => Promise<FlyPayload | null>;
  push: (payload: FlyPayload) => Promise<{ ok: true; updatedAt: string } | { ok: false; error: string }>;
};

declare global {
  interface Window {
    lucide?: { createIcons: () => void };
    bootFly?: () => void;
    flyAuth?: FlyAuth;
    __flyBooted?: boolean;
  }
}

export const Route = createFileRoute("/")({ component: Home });

function publish(auth: FlyAuth) {
  window.flyAuth = auth;
  window.dispatchEvent(new Event("fly-auth"));
}

function FlyAuthBridge() {
  const { user, isPending } = useCurrentUserState();

  useEffect(() => {
    let cancelled = false;
    const signInGoogle = () => signIn("grok-google", { callbackURL: "/" });
    const signOutAccount = () => signOut("/");
    const pull = () => pullFlyState();
    const push = (payload: FlyPayload) => pushFlyState({ data: payload });

    if (isPending) {
      publish({
        phase: "loading",
        userId: null,
        email: null,
        username: null,
        signInGoogle,
        signOut: signOutAccount,
        chooseUsername: async () => ({ ok: false, error: "still signing in" }),
        pull,
        push,
      });
      return;
    }

    if (!user) {
      publish({
        phase: "signed_out",
        userId: null,
        email: null,
        username: null,
        signInGoogle,
        signOut: signOutAccount,
        chooseUsername: async () => ({ ok: false, error: "sign in first" }),
        pull,
        push,
      });
      return;
    }

    const userId = user.id;
    const email = user.primaryEmail;
    publish({
      phase: "loading",
      userId,
      email,
      username: null,
      signInGoogle,
      signOut: signOutAccount,
      chooseUsername: async () => ({ ok: false, error: "still signing in" }),
      pull,
      push,
    });

    void getFlyProfile()
      .then((profile) => {
        if (cancelled) return;
        const username = profile.username;
        const phase: FlyPhase = username ? "ready" : "needs_username";
        publish({
          phase,
          userId,
          email,
          username,
          signInGoogle,
          signOut: signOutAccount,
          chooseUsername: async (name: string) => {
            const res = await setFlyUsername({ data: name });
            if (res.ok) {
              publish({
                phase: "ready",
                userId,
                email,
                username: res.username,
                signInGoogle,
                signOut: signOutAccount,
                chooseUsername: async () => res,
                pull,
                push,
              });
            }
            return res;
          },
          pull,
          push,
        });
      })
      .catch(() => {
        if (cancelled) return;
        publish({
          phase: "needs_username",
          userId,
          email,
          username: null,
          signInGoogle,
          signOut: signOutAccount,
          chooseUsername: async (name: string) => {
            const res = await setFlyUsername({ data: name });
            if (res.ok) {
              publish({
                phase: "ready",
                userId,
                email,
                username: res.username,
                signInGoogle,
                signOut: signOutAccount,
                chooseUsername: async () => res,
                pull,
                push,
              });
            }
            return res;
          },
          pull,
          push,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [user, isPending]);

  return null;
}

function FlyMount() {
  useEffect(() => {
    if (!document.getElementById("fly-scheduler")) {
      const library = document.createElement("script"); library.textContent = fsrsSource; document.body.appendChild(library);
      const adapter = document.createElement("script"); adapter.id = "fly-scheduler"; adapter.textContent = schedulerSource; document.body.appendChild(adapter);
    }
    if (!document.getElementById("fly-engine")) {
      const script = document.createElement("script");
      script.id = "fly-engine";
      script.textContent = engineSource;
      document.body.appendChild(script);
    } else {
      const prev = document.getElementById("fly-engine");
      if (prev && prev.textContent !== engineSource) window.location.reload();
    }
    window.bootFly?.();

    const engineNode = document.getElementById("fly-engine");
    if (engineNode && engineNode.textContent !== engineSource) window.location.reload();

    if (!window.lucide) {
      const icons = document.createElement("script");
      icons.textContent = iconsSource;
      document.body.appendChild(icons);
    }
    window.lucide?.createIcons();
  }, []);

  useEffect(() => {
    const node = document.getElementById("fly-engine");
    if (node && node.textContent.includes("paintLip")) window.location.reload();
  }, []);

  useEffect(() => {
    const node = document.getElementById("fly-engine");
    if (node && node.textContent !== engineSource) window.location.reload();
  });

  return <div id="fly-root" dangerouslySetInnerHTML={{ __html: flyMarkup }} />;
}

function Home() {
  return (
    <>
      <FlyAuthBridge />
      <FlyMount />
    </>
  );
}
