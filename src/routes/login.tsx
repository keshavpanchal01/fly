import { createFileRoute, Navigate } from "@tanstack/react-router";
import { signIn } from "@/lib/auth/client";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

export const Route = createFileRoute("/login")({ component: Login });

function Login() {
  const { user, isPending } = useCurrentUserState();
  if (isPending) {
    return <main className="grid min-h-full place-items-center" />;
  }
  if (user) return <Navigate to="/" />;
  return (
    <main className="grid min-h-full place-items-center px-6">
      <div className="w-full max-w-sm space-y-4">
        <p className="font-display text-2xl font-extrabold tracking-[0.18em] text-slate-900 dark:text-white">
          fly
        </p>
        <p className="text-sm text-slate-500 dark:text-slate-400">Sign in to keep your flashcards with you.</p>
        <button
          type="button"
          onClick={() => signIn("grok-google", { callbackURL: "/" })}
          className="w-full min-h-11 rounded-2xl bg-slate-900 py-3 text-xs font-bold tracking-[0.14em] text-white dark:bg-white dark:text-slate-900"
        >
          sign in with Google
        </button>
      </div>
    </main>
  );
}
