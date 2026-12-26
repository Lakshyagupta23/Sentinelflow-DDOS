import DashboardLayout from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Mail, MessageSquare, Webhook, Plus, Trash2, Download, CheckCircle2, AlertTriangle, ExternalLink } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Spinner } from "@/components/ui/spinner";
import { useState } from "react";
import { useBulkActions } from "@/hooks/useBulkActions";
import { useToast } from "@/hooks/useToast";
import { useAuth } from "@/_core/hooks/useAuth";
import { exportToCSV, exportToJSON } from "@/lib/export";
import { Link } from "wouter";

export default function AlertsConfig() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const configsQuery = trpc.alertConfig.getUserConfigs.useQuery();
  const integrationsQuery = trpc.integrations.status.useQuery(undefined, { enabled: isAdmin });
  const { success, error } = useToast();
  const createConfigMutation = trpc.alertConfig.create.useMutation();
  const toggleConfigMutation = trpc.alertConfig.toggle.useMutation();
  const deleteConfigMutation = trpc.alertConfig.delete.useMutation();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [formData, setFormData] = useState({
    eventType: "attack_detected",
    threshold: "1",
    channels: [] as string[],
  });

  const handleCreateConfig = async () => {
    if (formData.channels.length === 0) {
      error("Please select at least one notification channel");
      return;
    }
    const parsedThreshold = parseFloat(formData.threshold);
    if (!Number.isFinite(parsedThreshold) || parsedThreshold < 0) {
      error("Please enter a valid non-negative numeric threshold");
      return;
    }

    try {
      await createConfigMutation.mutateAsync({
        eventType: formData.eventType,
        threshold: parsedThreshold,
        notificationChannels: formData.channels,
      });
      success("Alert configuration created");
      setFormData({ eventType: "attack_detected", threshold: "1", channels: [] });
      setIsDialogOpen(false);
      void configsQuery.refetch();
    } catch (err) {
      error(err instanceof Error ? err.message : "Failed to create alert configuration");
    }
  };

  const handleToggleConfig = async (id: number, current: boolean) => {
    try {
      await toggleConfigMutation.mutateAsync({ id, isEnabled: !current });
      success(`Alert configuration ${!current ? "enabled" : "disabled"}`);
      void configsQuery.refetch();
    } catch (err) {
      error(err instanceof Error ? err.message : "Failed to toggle alert configuration");
    }
  };

  const handleDeleteConfig = async (id: number) => {
    try {
      await deleteConfigMutation.mutateAsync({ id });
      success("Alert configuration deleted");
      void configsQuery.refetch();
    } catch (err) {
      error(err instanceof Error ? err.message : "Failed to delete alert configuration");
    }
  };

  const handleBulkDelete = async () => {
    const selected = bulkActions.getSelectedItems();
    try {
      await Promise.all(selected.map((c: any) => deleteConfigMutation.mutateAsync({ id: c.id })));
      success(`Deleted ${selected.length} alert configuration(s)`);
      bulkActions.deselectAll();
      void configsQuery.refetch();
    } catch (err) {
      error(err instanceof Error ? err.message : "Failed to delete selected configurations");
    }
  };

  const bulkActions = useBulkActions(configsQuery.data || []);
  const recentAlertsQuery = trpc.alerts.list.useQuery({ limit: 10 });
  const slackStatus = integrationsQuery.data?.find((i) => i.provider === "slack");

  const parseChannels = (raw: unknown): string[] => {
    if (Array.isArray(raw)) return raw.map(String);
    if (typeof raw === "string") {
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.map(String) : [];
      } catch {
        return [];
      }
    }
    return [];
  };

  const handleExportCSV = () => {
    if (!configsQuery.data || configsQuery.data.length === 0) {
      error("No alert configurations to export");
      return;
    }
    const data = configsQuery.data.map((config: any) => ({
      eventType: config.eventType,
      threshold: config.threshold,
      channels: parseChannels(config.notificationChannels).join(", "),
      enabled: config.isEnabled ? "Yes" : "No",
    }));
    exportToCSV(data, "alert-configs");
    success("Alert configurations exported as CSV");
  };

  const handleExportJSON = () => {
    if (!configsQuery.data || configsQuery.data.length === 0) {
      error("No alert configurations to export");
      return;
    }
    exportToJSON(configsQuery.data, "alert-configs");
    success("Alert configurations exported as JSON");
  };

  const toggleChannel = (channel: string) => {
    setFormData({
      ...formData,
      channels: formData.channels.includes(channel) ? formData.channels.filter((c) => c !== channel) : [...formData.channels, channel],
    });
  };

  const alertTypes = [
    { value: "attack_detected", label: "Attack Detected", icon: "!" },
    { value: "traffic_spike", label: "Traffic Spike", icon: "^" },
    { value: "anomaly", label: "Traffic Anomaly", icon: "~" },
    { value: "threshold_exceeded", label: "Threshold Exceeded", icon: "#" },
  ];

  const channels = [
    { id: "slack", label: "Slack", icon: MessageSquare },
    { id: "webhook", label: "Webhook", icon: Webhook },
    { id: "email", label: "Email (SMTP required)", icon: Mail },
  ];

  return (
    <DashboardLayout>
      <div className="space-y-8">
        <div className="flex items-center justify-between flex-wrap gap-4 border-l-2 border-[#c5a880] pl-4">
          <div>
            <h1 className="text-3xl font-serif text-[#c5a880] uppercase tracking-wider">Alerts &amp; Notifications</h1>
            <p className="text-xs font-mono text-muted-foreground mt-1">Manage persisted alert preferences and live channel status</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={handleExportCSV} className="rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30">
              <Download className="w-4 h-4 mr-1.5" />
              CSV
            </Button>
            <Button variant="outline" size="sm" onClick={handleExportJSON} className="rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30">
              <Download className="w-4 h-4 mr-1.5" />
              JSON
            </Button>
            <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
              <DialogTrigger asChild>
                <Button className="gap-2 rounded-none bg-[#c5a880] text-[#0d0e12] hover:bg-[#b09670] font-mono text-xs uppercase">
                  <Plus className="w-4 h-4" />
                  New Alert Config
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-md rounded-none bg-[#13151a] border-[#c5a880]/20">
                <DialogHeader>
                  <DialogTitle className="font-serif text-[#c5a880] uppercase tracking-wider text-sm">Create Alert Configuration</DialogTitle>
                  <DialogDescription className="text-xs font-mono">Saved directly to the alert_configs database table</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                  <div>
                    <Label className="text-[10px] font-mono uppercase">Event Type</Label>
                    <select
                      value={formData.eventType}
                      onChange={(e) => setFormData({ ...formData, eventType: e.target.value })}
                      className="w-full mt-2 px-3 py-2 border border-[#c5a880]/20 rounded-none bg-[#0d0e12] text-foreground font-mono text-xs"
                    >
                      {alertTypes.map((type) => (
                        <option key={type.value} value={type.value}>
                          {type.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <Label className="text-[10px] font-mono uppercase">Threshold</Label>
                    <Input
                      type="number"
                      min="0"
                      placeholder="1"
                      value={formData.threshold}
                      onChange={(e) => setFormData({ ...formData, threshold: e.target.value })}
                      className="mt-2 rounded-none font-mono text-xs"
                    />
                  </div>

                  <div>
                    <Label className="text-[10px] font-mono uppercase">Notification Channels</Label>
                    <div className="space-y-2 mt-2">
                      {channels.map((channel) => (
                        <div
                          key={channel.id}
                          className="flex items-center gap-3 p-3 border border-[#c5a880]/15 rounded-none hover:bg-[#c5a880]/5 cursor-pointer"
                          onClick={() => toggleChannel(channel.id)}
                        >
                          <input type="checkbox" checked={formData.channels.includes(channel.id)} readOnly className="cursor-pointer accent-[#c5a880]" />
                          <channel.icon className="w-4 h-4 text-[#c5a880]" />
                          <span className="text-xs font-mono">{channel.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <Button onClick={handleCreateConfig} className="w-full rounded-none bg-[#c5a880] text-[#0d0e12] font-mono text-xs uppercase" disabled={createConfigMutation.isPending}>
                    {createConfigMutation.isPending ? "Saving..." : "Create Configuration"}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        <Card className="glass-card rounded-none border-[#c5a880]/15">
          <CardHeader>
            <CardTitle className="font-serif text-[#c5a880] text-sm uppercase tracking-wider">Active Alert Configurations</CardTitle>
            <CardDescription className="text-xs font-mono">Live persisted toggle and delete controls</CardDescription>
          </CardHeader>
          <CardContent>
            {configsQuery.isLoading ? (
              <div className="flex justify-center py-8">
                <Spinner />
              </div>
            ) : configsQuery.data && configsQuery.data.length > 0 ? (
              <>
                <div className="flex items-center justify-between p-3 bg-[#13151a]/40 border border-[#c5a880]/10 mb-4 font-mono text-xs">
                  <span className="text-muted-foreground">
                    {bulkActions.selectedCount} of {configsQuery.data.length} selected
                  </span>
                  {bulkActions.hasSelection && (
                    <Button
                      size="sm"
                      variant="destructive"
                      className="rounded-none font-mono text-[10px] uppercase"
                      disabled={deleteConfigMutation.isPending}
                      onClick={handleBulkDelete}
                    >
                      Delete Selected
                    </Button>
                  )}
                </div>
                <div className="space-y-3">
                  {configsQuery.data.map((config: any) => {
                    const configChannels = parseChannels(config.notificationChannels);
                    const alertType = alertTypes.find((t) => t.value === config.eventType);
                    return (
                      <div
                        key={config.id}
                        className={`flex items-center justify-between p-4 border rounded-none transition-colors ${bulkActions.isSelected(config.id) ? "border-[#c5a880]" : "border-[#c5a880]/15"}`}
                      >
                        <div className="flex items-start gap-3 flex-1">
                          <input
                            type="checkbox"
                            checked={bulkActions.isSelected(config.id)}
                            onChange={() => bulkActions.toggleSelect(config.id)}
                            className="mt-1 cursor-pointer accent-[#c5a880]"
                          />
                          <div className="flex-1">
                            <p className="font-serif text-sm uppercase text-[#e2e8f0]">{alertType?.label ?? config.eventType}</p>
                            <div className="flex items-center gap-4 mt-1.5 flex-wrap">
                              <p className="text-xs font-mono text-muted-foreground">Threshold: {config.threshold}</p>
                              <div className="flex gap-1.5">
                                {configChannels.map((channel: string) => (
                                  <Badge key={channel} variant="outline" className="rounded-none font-mono text-[9px] uppercase border-[#c5a880]/30 text-[#c5a880]">
                                    {channel}
                                  </Badge>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <Switch
                            checked={Boolean(config.isEnabled)}
                            disabled={toggleConfigMutation.isPending}
                            onCheckedChange={() => handleToggleConfig(config.id, Boolean(config.isEnabled))}
                            className="data-[state=checked]:bg-[#c5a880]"
                          />
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={deleteConfigMutation.isPending}
                            onClick={() => handleDeleteConfig(config.id)}
                            className="text-[#e05a5a] hover:bg-[#e05a5a]/10 rounded-none"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="text-center text-muted-foreground py-8 font-mono text-xs">
                No alert configurations yet. Create one above or define condition-based rules in Alert Rules Builder.
              </div>
            )}
          </CardContent>
        </Card>

        <Tabs defaultValue="slack" className="space-y-4">
          <TabsList className="grid w-full grid-cols-3 rounded-none bg-[#13151a] border border-[#c5a880]/15">
            <TabsTrigger value="slack" className="rounded-none font-mono text-[10px] uppercase">Slack</TabsTrigger>
            <TabsTrigger value="webhook" className="rounded-none font-mono text-[10px] uppercase">Webhooks</TabsTrigger>
            <TabsTrigger value="email" className="rounded-none font-mono text-[10px] uppercase">Email (SMTP)</TabsTrigger>
          </TabsList>

          <TabsContent value="slack">
            <Card className="glass-card rounded-none border-[#c5a880]/15">
              <CardHeader>
                <CardTitle className="font-serif text-[#c5a880] text-sm uppercase flex items-center gap-2">
                  {slackStatus?.configured ? (
                    <CheckCircle2 className="w-4 h-4 text-green-500" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-500" />
                  )}
                  Slack Delivery Status
                </CardTitle>
                <CardDescription className="text-xs font-mono">
                  {isAdmin
                    ? slackStatus?.configured
                      ? `Live: ${slackStatus.mode}. Managed via server env SLACK_WEBHOOK_URL / SLACK_BOT_TOKEN.`
                      : "Not configured on this server. Add SLACK_WEBHOOK_URL in Render Environment."
                    : "Admins can view and test live Slack delivery under System Settings -> Integrations."}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex gap-3">
                <Link href="/settings">
                  <Button variant="outline" size="sm" className="rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30 text-[#c5a880]">
                    <ExternalLink className="w-3.5 h-3.5 mr-1.5" /> Open Integrations Diagnostics
                  </Button>
                </Link>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="webhook">
            <Card className="glass-card rounded-none border-[#c5a880]/15">
              <CardHeader>
                <CardTitle className="font-serif text-[#c5a880] text-sm uppercase">Signed Outbound Webhooks</CardTitle>
                <CardDescription className="text-xs font-mono">
                  Register HTTPS endpoints with HMAC-SHA256 signing, exponential retry backoff, live ping testing, and delivery logs.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex gap-3">
                <Link href="/webhooks">
                  <Button variant="outline" size="sm" className="rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30 text-[#c5a880]">
                    <ExternalLink className="w-3.5 h-3.5 mr-1.5" /> Manage Webhooks
                  </Button>
                </Link>
                <Link href="/alert-rules">
                  <Button variant="outline" size="sm" className="rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30">
                    Open Alert Rules Builder
                  </Button>
                </Link>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="email">
            <Card className="glass-card rounded-none border-[#c5a880]/15">
              <CardHeader>
                <CardTitle className="font-serif text-[#c5a880] text-sm uppercase flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-500" />
                  SMTP Email (Optional, Not Configured)
                </CardTitle>
                <CardDescription className="text-xs font-mono">
                  Direct SMTP sending is not configured on this deployment. Use live Slack alerts, Jira tickets, or signed webhooks for instant delivery.
                </CardDescription>
              </CardHeader>
            </Card>
          </TabsContent>
        </Tabs>

        <Card className="glass-card rounded-none border-[#c5a880]/15">
          <CardHeader>
            <CardTitle className="font-serif text-[#c5a880] text-sm uppercase tracking-wider">Recent Alerts</CardTitle>
            <CardDescription className="text-xs font-mono">Last 10 persisted alerts</CardDescription>
          </CardHeader>
          <CardContent>
            {recentAlertsQuery.isLoading ? (
              <div className="flex justify-center py-6"><Spinner /></div>
            ) : recentAlertsQuery.data && recentAlertsQuery.data.length > 0 ? (
              <div className="space-y-3">
                {recentAlertsQuery.data.map((alert: any) => (
                  <div key={alert.id} className="flex items-center justify-between gap-3 p-3 border border-[#c5a880]/15 rounded-none">
                    <div>
                      <p className="font-mono text-xs text-[#e2e8f0]">{alert.message || alert.type}</p>
                      <p className="text-[10px] font-mono text-muted-foreground mt-1">
                        {alert.createdAt ? new Date(alert.createdAt).toLocaleString() : "Unknown time"}
                      </p>
                    </div>
                    <Badge className={`badge-${alert.severity} rounded-none font-mono text-[9px] uppercase`}>{alert.severity}</Badge>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center text-muted-foreground py-6 text-xs font-mono">No alerts recorded yet.</div>
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
