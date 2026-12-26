import { useEffect, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Settings, PlugZap, CheckCircle2, AlertTriangle, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";

const TESTABLE_PROVIDERS = new Set(["jira", "servicenow", "slack", "pagerduty", "splunk"]);

export default function SystemSettings() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const utils = trpc.useUtils();

  const settingsQuery = trpc.settings.get.useQuery(undefined, { enabled: isAdmin });
  const integrationsQuery = trpc.integrations.status.useQuery(undefined, { enabled: isAdmin });

  const [form, setForm] = useState({
    platformName: "SentinelFlow",
    maintenanceMode: false,
    enableAutoBackup: false,
    backupFrequency: "daily" as "hourly" | "daily" | "weekly" | "monthly",
    enableEmailAlerts: false,
    enableSlackAlerts: false,
    enableWebhookAlerts: true,
    alertRetentionDays: 90,
    sessionTimeoutMinutes: 1440,
    enableMFA: false,
    passwordMinLength: 8,
    enforcePasswordHistory: false,
    maxConnections: 10,
    queryTimeoutSeconds: 30,
    enableQueryLogging: false,
    rateLimit: 1000,
    rateLimitWindow: "hour" as "minute" | "hour" | "day",
    enableApiLogging: true,
  });

  useEffect(() => {
    if (settingsQuery.data) {
      setForm((prev) => ({ ...prev, ...(settingsQuery.data as any) }));
    }
  }, [settingsQuery.data]);

  const saveMut = trpc.settings.update.useMutation({
    onSuccess: () => {
      void utils.settings.get.invalidate();
      toast.success("Settings saved to database");
    },
    onError: (err) => toast.error(err.message),
  });

  const testMut = trpc.integrations.test.useMutation({
    onSuccess: (res) => {
      if (res.status === "sent") {
        toast.success(`${res.provider.toUpperCase()}: ${res.detail}`);
      } else if (res.status === "skipped") {
        toast.warning(`${res.provider.toUpperCase()} not configured: ${res.detail}`);
      } else {
        toast.error(`${res.provider.toUpperCase()} failed: ${res.detail}`);
      }
    },
    onError: (err) => toast.error(err.message),
  });

  if (!isAdmin) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center min-h-[60vh]">
          <Card className="w-full max-w-md rounded-none border-[#c5a880]/20 bg-[#13151a]/40">
            <CardHeader>
              <CardTitle className="font-serif text-[#c5a880]">Access Denied</CardTitle>
              <CardDescription>Only administrators can access system settings and integration diagnostics.</CardDescription>
            </CardHeader>
          </Card>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="border-l-2 border-[#c5a880] pl-4 flex items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-serif text-[#c5a880] uppercase tracking-wider flex items-center gap-2">
              <Settings className="w-7 h-7" /> System Settings
            </h1>
            <p className="text-xs font-mono text-muted-foreground mt-1">
              Persisted platform configuration (system_settings table) and live external integration diagnostics
            </p>
          </div>
          <Button
            onClick={() => saveMut.mutate(form)}
            disabled={saveMut.isPending}
            className="bg-[#c5a880] text-[#0d0e12] hover:bg-[#b09670] rounded-none font-mono text-xs uppercase"
          >
            {saveMut.isPending ? "Saving..." : "Save Settings"}
          </Button>
        </div>

        <Tabs defaultValue="integrations" className="space-y-4">
          <TabsList className="grid w-full grid-cols-4 rounded-none">
            <TabsTrigger value="integrations" className="rounded-none font-mono text-xs uppercase">Integrations</TabsTrigger>
            <TabsTrigger value="general" className="rounded-none font-mono text-xs uppercase">General</TabsTrigger>
            <TabsTrigger value="alerts" className="rounded-none font-mono text-xs uppercase">Alerts</TabsTrigger>
            <TabsTrigger value="security" className="rounded-none font-mono text-xs uppercase">Security &amp; API</TabsTrigger>
          </TabsList>

          <TabsContent value="integrations" className="space-y-4">
            <Card className="rounded-none border-[#c5a880]/20 bg-[#13151a]/30">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="font-serif text-[#c5a880] flex items-center gap-2">
                    <PlugZap className="w-5 h-5" /> External Integration Status
                  </CardTitle>
                  <CardDescription className="text-xs font-mono">
                    Reads environment variables directly on the server. Secret values are never exposed. Unconfigured providers report skipped honestly.
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30"
                  onClick={() => void integrationsQuery.refetch()}
                >
                  <RefreshCw className="w-3.5 h-3.5 mr-1" /> Re-check
                </Button>
              </CardHeader>
              <CardContent className="space-y-3">
                {(integrationsQuery.data ?? []).map((it) => (
                  <div
                    key={it.provider}
                    className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-4 border border-[#c5a880]/15 bg-[#0d0e12]/50"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        {it.configured ? (
                          <CheckCircle2 className="w-4 h-4 text-green-500" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-500" />
                        )}
                        <span className="font-serif text-sm">{it.label}</span>
                        <Badge
                          variant="outline"
                          className={`rounded-none font-mono text-[9px] uppercase ${it.configured ? "border-green-500/40 text-green-400" : "border-amber-500/40 text-amber-400"}`}
                        >
                          {it.configured ? "Configured" : "Not Configured"}
                        </Badge>
                      </div>
                      <p className="text-[11px] font-mono text-muted-foreground mt-1">
                        Mode: {it.mode}
                        {it.missingEnvVars.length > 0 ? ` | Missing: ${it.missingEnvVars.join(", ")}` : ""}
                      </p>
                    </div>
                    {TESTABLE_PROVIDERS.has(it.provider) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30"
                        disabled={!it.configured || testMut.isPending}
                        onClick={() =>
                          testMut.mutate({ provider: it.provider as "jira" | "servicenow" | "slack" | "pagerduty" | "splunk" })
                        }
                      >
                        Test Live API
                      </Button>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="general" className="space-y-4">
            <Card className="rounded-none border-[#c5a880]/20 bg-[#13151a]/30">
              <CardHeader><CardTitle className="font-serif text-[#c5a880]">General Settings</CardTitle></CardHeader>
              <CardContent className="space-y-5">
                <div>
                  <Label>Platform Name</Label>
                  <Input
                    value={form.platformName}
                    onChange={(e) => setForm({ ...form, platformName: e.target.value })}
                    className="mt-2 rounded-none"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <div>
                    <Label>Maintenance Mode</Label>
                    <p className="text-xs text-muted-foreground">Stored flag for operator maintenance notices</p>
                  </div>
                  <Switch checked={form.maintenanceMode} onCheckedChange={(v) => setForm({ ...form, maintenanceMode: v })} />
                </div>
                <div>
                  <Label>Alert Retention Days</Label>
                  <Input
                    type="number"
                    value={form.alertRetentionDays}
                    onChange={(e) => setForm({ ...form, alertRetentionDays: Number(e.target.value) || 90 })}
                    className="mt-2 rounded-none max-w-xs"
                  />
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="alerts" className="space-y-4">
            <Card className="rounded-none border-[#c5a880]/20 bg-[#13151a]/30">
              <CardHeader><CardTitle className="font-serif text-[#c5a880]">Alert Channels</CardTitle></CardHeader>
              <CardContent className="space-y-5">
                <div className="flex items-center justify-between">
                  <Label>Enable Slack Alerts (requires SLACK_WEBHOOK_URL or SLACK_BOT_TOKEN)</Label>
                  <Switch checked={form.enableSlackAlerts} onCheckedChange={(v) => setForm({ ...form, enableSlackAlerts: v })} />
                </div>
                <div className="flex items-center justify-between">
                  <Label>Enable Outbound Webhooks</Label>
                  <Switch checked={form.enableWebhookAlerts} onCheckedChange={(v) => setForm({ ...form, enableWebhookAlerts: v })} />
                </div>
                <div className="flex items-center justify-between">
                  <Label>Enable Email Alerts</Label>
                  <Switch checked={form.enableEmailAlerts} onCheckedChange={(v) => setForm({ ...form, enableEmailAlerts: v })} />
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="security" className="space-y-4">
            <Card className="rounded-none border-[#c5a880]/20 bg-[#13151a]/30">
              <CardHeader><CardTitle className="font-serif text-[#c5a880]">Security &amp; API Policy</CardTitle></CardHeader>
              <CardContent className="space-y-5">
                <div>
                  <Label>Session Timeout (Minutes)</Label>
                  <Input
                    type="number"
                    value={form.sessionTimeoutMinutes}
                    onChange={(e) => setForm({ ...form, sessionTimeoutMinutes: Number(e.target.value) || 60 })}
                    className="mt-2 rounded-none max-w-xs"
                  />
                </div>
                <div>
                  <Label>API Rate Limit</Label>
                  <div className="flex gap-3 mt-2 max-w-sm">
                    <Input
                      type="number"
                      value={form.rateLimit}
                      onChange={(e) => setForm({ ...form, rateLimit: Number(e.target.value) || 1000 })}
                      className="rounded-none"
                    />
                    <Select
                      value={form.rateLimitWindow}
                      onValueChange={(v) => setForm({ ...form, rateLimitWindow: v as any })}
                    >
                      <SelectTrigger className="w-32 rounded-none"><SelectValue /></SelectTrigger>
                      <SelectContent className="rounded-none">
                        <SelectItem value="minute">/ min</SelectItem>
                        <SelectItem value="hour">/ hour</SelectItem>
                        <SelectItem value="day">/ day</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <Label>Enable API Logging</Label>
                  <Switch checked={form.enableApiLogging} onCheckedChange={(v) => setForm({ ...form, enableApiLogging: v })} />
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </DashboardLayout>
  );
}
