import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { Shield, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";

interface Providers {
  emailPassword: boolean;
  google: boolean;
  github: boolean;
}

const ERROR_MESSAGES: Record<string, string> = {
  google_not_configured: "Google sign-in is not configured on this server yet.",
  github_not_configured: "GitHub sign-in is not configured on this server yet.",
  invalid_oauth_state: "Sign-in session expired or did not match. Please try again.",
  google_token_failed: "Google authorization failed. Please try again.",
  google_token_missing: "Google did not return an access token.",
  google_profile_failed: "Could not read your Google account profile.",
  google_unverified_email: "A verified Google email address is required.",
  google_auth_error: "Google sign-in encountered an error.",
  github_token_failed: "GitHub authorization failed. Please try again.",
  github_token_missing: "GitHub did not return an access token.",
  github_profile_failed: "Could not read your GitHub profile.",
  github_missing_id: "GitHub did not return a user identifier.",
  github_unverified_email: "A verified GitHub email address is required.",
  github_auth_error: "GitHub sign-in encountered an error.",
  db_unavailable: "Database is currently unavailable. Check DATABASE_URL.",
};

export default function Login() {
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [providers, setProviders] = useState<Providers>({
    emailPassword: true,
    google: false,
    github: false,
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("error");
    if (code) {
      setError(ERROR_MESSAGES[code] ?? "Authentication failed. Please try again.");
    }

    fetch("/api/auth/providers")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Providers | null) => {
        if (data) setProviders(data);
      })
      .catch(() => {
        // Keep email/password enabled as default
      });
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);

    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload = mode === "login" ? { email, password } : { name, email, password };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Unable to complete authentication.");
        return;
      }

      await utils.auth.me.invalidate();
      setLocation("/dashboard");
    } catch {
      setError("Network error. Make sure the SentinelFlow server is running.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0c0d10] text-[#e2e8f0] drafting-grid flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md hud-border bg-[#13151a]/90 p-8 space-y-6">
        <div className="flex flex-col items-center text-center gap-3">
          <div className="w-11 h-11 border border-[#c5a880]/45 flex items-center justify-center relative">
            <div className="absolute inset-0.5 border border-[#c5a880]/20" />
            <Shield className="w-5 h-5 text-[#c5a880]" />
          </div>
          <div>
            <h1 className="font-serif text-xl tracking-widest text-[#c5a880] uppercase">
              SentinelFlow
            </h1>
            <p className="text-xs text-muted-foreground font-mono mt-1">
              {mode === "login" ? "Operator Sign In" : "Create Operator Account"}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 border border-[#c5a880]/20 bg-[#0c0d10]/60 p-0.5">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError("");
            }}
            className={`py-2 font-mono text-[11px] uppercase tracking-wider transition-colors ${
              mode === "login"
                ? "bg-[#c5a880] text-[#0c0d10] font-semibold"
                : "text-muted-foreground hover:text-[#e2e8f0]"
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("register");
              setError("");
            }}
            className={`py-2 font-mono text-[11px] uppercase tracking-wider transition-colors ${
              mode === "register"
                ? "bg-[#c5a880] text-[#0c0d10] font-semibold"
                : "text-muted-foreground hover:text-[#e2e8f0]"
            }`}
          >
            Register
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 border border-[#e05a5a]/40 bg-[#e05a5a]/10 text-[#fca5a5] p-3 text-xs"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "register" && (
            <div className="space-y-1.5">
              <Label htmlFor="sf-name" className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Full Name
              </Label>
              <Input
                id="sf-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
                placeholder="Lakshya Gupta"
                className="rounded-none bg-[#0c0d10] border-[#c5a880]/20 text-sm"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="sf-email" className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Email Address
            </Label>
            <Input
              id="sf-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              placeholder="operator@example.com"
              className="rounded-none bg-[#0c0d10] border-[#c5a880]/20 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sf-password" className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Password
            </Label>
            <Input
              id="sf-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={mode === "register" ? 8 : 1}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              placeholder={mode === "register" ? "Minimum 8 characters" : "Enter password"}
              className="rounded-none bg-[#0c0d10] border-[#c5a880]/20 text-sm"
            />
          </div>

          <Button
            type="submit"
            disabled={busy}
            className="w-full rounded-none bg-[#c5a880] text-[#0c0d10] hover:bg-[#b09670] font-mono text-xs uppercase tracking-widest h-10"
          >
            {busy
              ? "Authenticating..."
              : mode === "login"
                ? "Sign In"
                : "Create Account"}
          </Button>
        </form>

        {(providers.google || providers.github) && (
          <div className="space-y-3 pt-2 border-t border-[#c5a880]/15">
            <p className="text-center font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Or continue with
            </p>
            <div className="grid grid-cols-1 gap-2.5">
              {providers.google && (
                <a
                  href="/api/auth/google"
                  className="flex items-center justify-center h-10 border border-[#c5a880]/30 bg-[#0c0d10]/60 hover:bg-[#c5a880]/10 font-mono text-xs uppercase tracking-wider text-[#e2e8f0] transition-colors"
                >
                  Continue with Google
                </a>
              )}
              {providers.github && (
                <a
                  href="/api/auth/github"
                  className="flex items-center justify-center h-10 border border-[#c5a880]/30 bg-[#0c0d10]/60 hover:bg-[#c5a880]/10 font-mono text-xs uppercase tracking-wider text-[#e2e8f0] transition-colors"
                >
                  Continue with GitHub
                </a>
              )}
            </div>
          </div>
        )}

        <p className="text-center text-[10px] font-mono text-muted-foreground">
          Self-hosted authentication · HttpOnly JWT sessions
        </p>
      </div>
    </div>
  );
}
