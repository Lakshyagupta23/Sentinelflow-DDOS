import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, Trash2, Plus, Download, Copy, Link, Send, History } from "lucide-react";
import { useBulkActions } from "@/hooks/useBulkActions";
import { useToast } from "@/hooks/useToast";
import { exportToCSV, exportToJSON } from "@/lib/export";
import DashboardLayout from "@/components/DashboardLayout";

const AVAILABLE_EVENTS = [
  "attack_detected",
  "alert_triggered",
  "mitigation_applied",
  "playbook_executed",
];

export function WebhookManagement() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const organizationId = user?.organizationId ?? 1;
  const { success, error } = useToast();
  const [showDialog, setShowDialog] = useState(false);
  const [deliveriesWebhookId, setDeliveriesWebhookId] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    url: "",
    secret: "",
    events: ["attack_detected", "alert_triggered"] as string[],
    maxRetries: 2,
    retryDelayMs: 500,
    backoffMultiplier: 2,
  });

  const { data: webhooks, isLoading, refetch } = trpc.webhooks.list.useQuery(
    { organizationId },
    { enabled: isAdmin && organizationId > 0 }
  );

  const deliveriesQuery = trpc.webhooks.deliveries.useQuery(
    { webhookId: deliveriesWebhookId ?? "", limit: 20 },
    { enabled: isAdmin && Boolean(deliveriesWebhookId) }
  );

  const registerMutation = trpc.webhooks.register.useMutation({
    onSuccess: () => {
      void refetch();
      setShowDialog(false);
      setFormData({
        url: "",
        secret: "",
        events: ["attack_detected", "alert_triggered"],
        maxRetries: 2,
        retryDelayMs: 500,
        backoffMultiplier: 2,
      });
      success("Webhook registered successfully");
    },
    onError: (err) => error(err.message || "Failed to register webhook"),
  });

  const deleteMutation = trpc.webhooks.delete.useMutation({
    onSuccess: () => {
      void refetch();
      success("Webhook deleted successfully");
    },
    onError: (err) => error(err.message || "Failed to delete webhook"),
  });

  const testMutation = trpc.webhooks.test.useMutation({
    onSuccess: (res) => {
      if (deliveriesWebhookId) void deliveriesQuery.refetch();
      if (res.status === "success") {
        success(`Webhook ping succeeded (HTTP ${res.statusCode}, retries: ${res.retryCount})`);
      } else {
        error(`Webhook ping failed (${res.statusCode ?? "network"}): ${res.response.slice(0, 100)}`);
      }
    },
    onError: (err) => error(err.message || "Webhook test failed"),
  });

  const bulkActions = useBulkActions(webhooks || []);

  if (!isAdmin) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center min-h-[60vh]">
          <Card className="w-full max-w-md rounded-none border-[#c5a880]/20 bg-[#13151a]/40">
            <CardHeader>
              <CardTitle className="font-serif text-[#c5a880]">Access Denied</CardTitle>
              <CardDescription>Only administrators can manage outbound webhooks.</CardDescription>
            </CardHeader>
          </Card>
        </div>
      </DashboardLayout>
    );
  }

  const handleExportCSV = () => {
    if (!webhooks || webhooks.length === 0) {
      error("No webhooks to export");
      return;
    }
    const data = webhooks.map((w) => ({
      url: w.url,
      status: w.isActive ? "Active" : "Inactive",
      events: w.events.join(", "),
      maxRetries: w.retryPolicy.maxRetries,
      retryDelayMs: w.retryPolicy.retryDelayMs,
    }));
    exportToCSV(data, "webhooks");
    success("Webhooks exported as CSV");
  };

  const handleExportJSON = () => {
    if (!webhooks || webhooks.length === 0) {
      error("No webhooks to export");
      return;
    }
    exportToJSON(webhooks, "webhooks");
    success("Webhooks exported as JSON");
  };

  const toggleEvent = (evt: string) => {
    setFormData((prev) => ({
      ...prev,
      events: prev.events.includes(evt) ? prev.events.filter((e) => e !== evt) : [...prev.events, evt],
    }));
  };

  const handleRegister = async () => {
    if (!formData.url || !formData.secret) {
      error("URL and secret are required");
      return;
    }
    if (formData.secret.length < 8) {
      error("HMAC secret must be at least 8 characters");
      return;
    }
    try {
      await registerMutation.mutateAsync({
        organizationId,
        url: formData.url,
        secret: formData.secret,
        events: formData.events.length > 0 ? formData.events : ["attack_detected", "alert_triggered"],
        retryPolicy: {
          maxRetries: formData.maxRetries,
          retryDelayMs: formData.retryDelayMs,
          backoffMultiplier: formData.backoffMultiplier,
        },
      });
    } catch {
      // Handled by onError
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-8">
        <div className="animate-fade-in-up border-l-2 border-[#c5a880] pl-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-3xl font-serif text-[#c5a880] uppercase tracking-wider mb-1">Webhook Dispatcher</h1>
              <p className="text-xs text-muted-foreground font-mono">Stream HMAC-signed security events with SSRF checks, retries, and delivery logs</p>
            </div>
            <div className="flex gap-2 flex-wrap">
              <Button variant="outline" size="sm" onClick={handleExportCSV} className="border-[#c5a880]/30 hover:bg-[#c5a880]/5 text-[#c5a880] rounded-none font-mono text-[10px] uppercase h-10 px-4">
                <Download className="w-3.5 h-3.5 mr-1" />
                CSV
              </Button>
              <Button variant="outline" size="sm" onClick={handleExportJSON} className="border-[#c5a880]/30 hover:bg-[#c5a880]/5 text-[#c5a880] rounded-none font-mono text-[10px] uppercase h-10 px-4">
                <Download className="w-3.5 h-3.5 mr-1" />
                JSON
              </Button>
              <Dialog open={showDialog} onOpenChange={setShowDialog}>
                <DialogTrigger asChild>
                  <Button className="bg-[#c5a880] text-[#0d0e12] hover:bg-[#b09670] font-mono text-xs uppercase tracking-wider rounded-none px-5 h-10">
                    <Plus className="w-4 h-4 mr-1.5" />
                    Register Webhook
                  </Button>
                </DialogTrigger>
                <DialogContent className="bg-[#13151a] border-[#c5a880]/20 rounded-none max-w-md">
                  <DialogHeader className="border-b border-[#c5a880]/10 pb-4">
                    <DialogTitle className="font-serif text-[#c5a880] uppercase tracking-wider text-sm">Register Callback Hook</DialogTitle>
                    <DialogDescription className="text-[10px] font-mono text-muted-foreground uppercase mt-1">
                      HTTPS-only endpoints validated against SSRF policies
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4 pt-4">
                    <div>
                      <Label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-1">Target Endpoint URL</Label>
                      <Input
                        type="url"
                        name="webhook-endpoint-url"
                        autoComplete="off"
                        placeholder="https://yourdomain.com/webhook"
                        value={formData.url}
                        onChange={(e) => setFormData({ ...formData, url: e.target.value })}
                        className="rounded-none bg-[#13151a]/20 border-[#c5a880]/15 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-1">HMAC Sign Secret (min 8 chars)</Label>
                      <Input
                        type="password"
                        name="webhook-hmac-secret"
                        autoComplete="new-password"
                        placeholder="Webhook authentication secret"
                        value={formData.secret}
                        onChange={(e) => setFormData({ ...formData, secret: e.target.value })}
                        className="rounded-none bg-[#13151a]/20 border-[#c5a880]/15 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-2 block">Subscribed Events</Label>
                      <div className="grid grid-cols-2 gap-2 border border-[#c5a880]/10 p-2.5 bg-[#0d0e12]/50">
                        {AVAILABLE_EVENTS.map((evt) => (
                          <label key={evt} className="flex items-center gap-2 font-mono text-[10px] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={formData.events.includes(evt)}
                              onChange={() => toggleEvent(evt)}
                              className="accent-[#c5a880]"
                            />
                            {evt}
                          </label>
                        ))}
                      </div>
                    </div>
                    <div>
                      <Label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-1">Max Retries (0-3 enforced)</Label>
                      <Input
                        type="number"
                        min="0"
                        max="3"
                        value={formData.maxRetries}
                        onChange={(e) => {
                          const parsed = parseInt(e.target.value, 10);
                          setFormData({ ...formData, maxRetries: Number.isFinite(parsed) ? Math.min(3, Math.max(0, parsed)) : 0 });
                        }}
                        className="rounded-none bg-[#13151a]/20 border-[#c5a880]/15 font-mono text-xs"
                      />
                    </div>
                    <Button onClick={handleRegister} disabled={registerMutation.isPending} className="w-full bg-[#c5a880] text-[#0d0e12] hover:bg-[#b09670] font-mono text-xs uppercase tracking-wider rounded-none mt-2">
                      {registerMutation.isPending ? <Spinner /> : "Register Webhook"}
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>
            </div>
          </div>
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <Spinner />
          </div>
        ) : !webhooks || webhooks.length === 0 ? (
          <Card className="glass-card rounded-none border-[#c5a880]/15">
            <CardContent className="pt-6">
              <div className="flex items-center gap-2 text-muted-foreground font-mono text-xs">
                <AlertCircle className="w-4 h-4 text-[#c5a880]" />
                <p>No webhooks configured yet. Register one above to start dispatching signed events.</p>
              </div>
            </CardContent>
          </Card>
        ) : (
          <>
            <div className="flex items-center justify-between p-3 border border-[#c5a880]/10 bg-[#13151a]/30 rounded-none font-mono text-xs text-muted-foreground">
              <span>
                Selected: {bulkActions.selectedCount} of {webhooks.length} webhooks
              </span>
              {bulkActions.hasSelection && (
                <Button
                  size="sm"
                  className="border border-[#e05a5a]/30 bg-transparent hover:bg-[#e05a5a]/5 text-[#e05a5a] rounded-none font-mono text-[9px] uppercase h-7 px-3"
                  onClick={() => {
                    bulkActions.getSelectedItems().forEach((w) => {
                      deleteMutation.mutate({ webhookId: w.webhookId });
                    });
                    bulkActions.deselectAll();
                  }}
                >
                  Decommission Selected
                </Button>
              )}
            </div>
            <div className="grid gap-4">
              {webhooks.map((webhook) => (
                <Card key={webhook.webhookId} className={`glass-card rounded-none border ${bulkActions.isSelected(webhook.id) ? "border-[#c5a880]" : "border-[#c5a880]/15"}`}>
                  <CardHeader className="pb-3 border-b border-[#c5a880]/10">
                    <div className="flex items-start justify-between">
                      <div className="flex items-start gap-3 flex-1">
                        <input
                          type="checkbox"
                          checked={bulkActions.isSelected(webhook.id)}
                          onChange={() => bulkActions.toggleSelect(webhook.id)}
                          className="mt-1.5 cursor-pointer w-4 h-4 accent-[#c5a880]"
                        />
                        <div className="flex-1 min-w-0">
                          <CardTitle className="text-sm font-serif uppercase tracking-wider text-[#e2e8f0] flex items-center gap-1.5 break-all">
                            <Link className="w-4 h-4 text-[#c5a880] shrink-0" />
                            {webhook.url}
                          </CardTitle>
                          <CardDescription className="text-[10px] font-mono text-muted-foreground mt-1">
                            Dispatch Key: {webhook.webhookId}
                          </CardDescription>
                        </div>
                      </div>
                      <Badge className="border-[#c5a880]/30 text-[#c5a880] bg-[#c5a880]/5 rounded-none font-mono text-[8px] uppercase">
                        {webhook.isActive ? "Active" : "Inactive"}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-4 font-mono text-xs text-[#e2e8f0]">
                    <div className="space-y-4">
                      <div>
                        <p className="text-[9px] text-muted-foreground uppercase">Subscribed Broadcast Events</p>
                        <div className="flex gap-1.5 flex-wrap mt-1">
                          {webhook.events.map((event) => (
                            <Badge key={event} className="border-[#c5a880]/30 text-[#c5a880] bg-[#c5a880]/5 rounded-none font-mono text-[8px] uppercase">
                              {event}
                            </Badge>
                          ))}
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-4 border-t border-[#c5a880]/10 pt-3">
                        <div>
                          <p className="text-[9px] text-muted-foreground uppercase">Max Retries</p>
                          <p className="font-semibold text-sm mt-0.5">{webhook.retryPolicy.maxRetries}</p>
                        </div>
                        <div>
                          <p className="text-[9px] text-muted-foreground uppercase">Retry Delay</p>
                          <p className="font-semibold text-sm mt-0.5">{webhook.retryPolicy.retryDelayMs}ms</p>
                        </div>
                        <div>
                          <p className="text-[9px] text-muted-foreground uppercase">Backoff Rate</p>
                          <p className="font-semibold text-sm mt-0.5">{webhook.retryPolicy.backoffMultiplier}x</p>
                        </div>
                      </div>
                      <div className="flex gap-2 pt-2 border-t border-[#c5a880]/10 flex-wrap">
                        <Button
                          size="sm"
                          onClick={() => testMutation.mutate({ webhookId: webhook.webhookId })}
                          disabled={testMutation.isPending}
                          className="bg-[#c5a880] text-[#0d0e12] hover:bg-[#b09670] rounded-none font-mono text-[9px] uppercase h-8 px-4"
                        >
                          <Send className="w-3 h-3 mr-1.5" />
                          Test Ping
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setDeliveriesWebhookId(deliveriesWebhookId === webhook.webhookId ? null : webhook.webhookId)}
                          className="border-[#c5a880]/35 bg-transparent hover:bg-[#c5a880]/5 text-[#c5a880] rounded-none font-mono text-[9px] uppercase h-8 px-4"
                        >
                          <History className="w-3 h-3 mr-1.5" />
                          Delivery Logs
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            navigator.clipboard.writeText(webhook.url);
                            success("Webhook URL copied");
                          }}
                          className="border border-[#c5a880]/35 bg-transparent hover:bg-[#c5a880]/5 text-[#c5a880] rounded-none font-mono text-[9px] uppercase h-8 px-4"
                        >
                          <Copy className="w-3 h-3 mr-1.5" />
                          Copy URL
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => deleteMutation.mutate({ webhookId: webhook.webhookId })}
                          disabled={deleteMutation.isPending}
                          className="border border-[#e05a5a]/30 bg-transparent hover:bg-[#e05a5a]/5 text-[#e05a5a] rounded-none font-mono text-[9px] uppercase h-8 px-4"
                        >
                          <Trash2 className="w-3 h-3 mr-1.5" />
                          Delete
                        </Button>
                      </div>

                      {deliveriesWebhookId === webhook.webhookId && (
                        <div className="border border-[#c5a880]/15 bg-[#0d0e12]/70 p-3 space-y-2">
                          <p className="text-[10px] uppercase text-[#c5a880]">Recent Deliveries</p>
                          {deliveriesQuery.isLoading ? (
                            <Spinner />
                          ) : (deliveriesQuery.data ?? []).length === 0 ? (
                            <p className="text-[11px] text-muted-foreground">No deliveries recorded yet. Click Test Ping above.</p>
                          ) : (
                            (deliveriesQuery.data ?? []).map((d) => (
                              <div key={d.deliveryId} className="flex items-center justify-between gap-2 border border-[#c5a880]/10 p-2 text-[10px]">
                                <div className="min-w-0">
                                  <span className={d.status === "success" ? "text-green-400" : "text-[#e05a5a]"}>
                                    [{d.status.toUpperCase()}]
                                  </span>{" "}
                                  <span>{d.eventType}</span>
                                  {d.statusCode ? ` (HTTP ${d.statusCode})` : ""}
                                  {d.retryCount > 0 ? ` · ${d.retryCount} retries` : ""}
                                </div>
                                <span className="text-muted-foreground shrink-0">
                                  {new Date(d.createdAt).toLocaleString()}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
