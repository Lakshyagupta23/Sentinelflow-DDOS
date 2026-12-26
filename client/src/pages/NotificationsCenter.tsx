import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Bell, CheckCircle, AlertTriangle, Zap, Shield, Inbox, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import DashboardLayout from "@/components/DashboardLayout";

export default function NotificationsCenter() {
  const { user } = useAuth();
  const orgId = user?.organizationId ?? 1;
  const [filter, setFilter] = useState<"all" | "unread" | "critical">("all");
  const utils = trpc.useUtils();

  const listQuery = trpc.notifications.list.useQuery(
    { organizationId: orgId, limit: 100 },
    { enabled: Boolean(user) }
  );

  const markReadMut = trpc.notifications.markAsRead.useMutation({
    onSuccess: () => {
      void utils.notifications.list.invalidate();
      toast.success("Notification marked as read");
    },
    onError: (err) => toast.error(err.message),
  });

  const markAllMut = trpc.notifications.markAllAsRead.useMutation({
    onSuccess: () => {
      void utils.notifications.list.invalidate();
      toast.success("All notifications marked as read");
    },
    onError: (err) => toast.error(err.message),
  });

  const notifications = listQuery.data ?? [];
  const filteredNotifications = notifications.filter((notif) => {
    if (filter === "unread") return !notif.isRead;
    if (filter === "critical") return notif.severity === "critical";
    return true;
  });
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const getNotificationIcon = (type: string) => {
    switch (type) {
      case "attack_detected":
        return <AlertTriangle className="w-4 h-4 text-[#e05a5a]" />;
      case "alert_triggered":
        return <Bell className="w-4 h-4 text-[#d9c06c]" />;
      case "playbook_executed":
        return <Zap className="w-4 h-4 text-[#c5a880]" />;
      case "threat_detected":
        return <Shield className="w-4 h-4 text-[#e6955a]" />;
      default:
        return <Bell className="w-4 h-4 text-[#c5a880]" />;
    }
  };

  const getSeverityClass = (severity: string) => {
    switch (severity.toLowerCase()) {
      case "critical":
        return "border-[#e05a5a]/30 text-[#e05a5a] bg-[#e05a5a]/5 rounded-none font-mono text-[9px] uppercase";
      case "high":
        return "border-[#e6955a]/30 text-[#e6955a] bg-[#e6955a]/5 rounded-none font-mono text-[9px] uppercase";
      case "medium":
        return "border-[#d9c06c]/30 text-[#d9c06c] bg-[#d9c06c]/5 rounded-none font-mono text-[9px] uppercase";
      default:
        return "border-[#8a9a86]/30 text-[#8a9a86] bg-[#8a9a86]/5 rounded-none font-mono text-[9px] uppercase";
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-8">
        <div className="border-l-2 border-[#c5a880] pl-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-serif text-[#c5a880] uppercase tracking-wider mb-1">Notifications Center</h1>
            <p className="text-xs text-muted-foreground font-mono">
              Live database notifications for organization #{orgId} ({unreadCount} unread)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30"
              onClick={() => void listQuery.refetch()}
              disabled={listQuery.isFetching}
            >
              <RefreshCw className="w-3.5 h-3.5 mr-1" /> Refresh
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30 text-[#c5a880]"
              disabled={unreadCount === 0 || markAllMut.isPending}
              onClick={() => markAllMut.mutate({ organizationId: orgId })}
            >
              <CheckCircle className="w-3.5 h-3.5 mr-1" /> Mark All Read
            </Button>
          </div>
        </div>

        <div className="flex gap-2">
          {(["all", "unread", "critical"] as const).map((tab) => (
            <Button
              key={tab}
              size="sm"
              variant={filter === tab ? "default" : "outline"}
              className={filter === tab ? "bg-[#c5a880] text-[#0d0e12] rounded-none font-mono text-[10px] uppercase" : "rounded-none font-mono text-[10px] uppercase border-[#c5a880]/25"}
              onClick={() => setFilter(tab)}
            >
              {tab}
            </Button>
          ))}
        </div>

        {listQuery.isLoading ? (
          <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 p-8 text-center font-mono text-xs text-muted-foreground">
            Loading notifications from database...
          </Card>
        ) : listQuery.isError ? (
          <Card className="rounded-none border-[#e05a5a]/30 bg-[#e05a5a]/5 p-6 font-mono text-xs text-[#e05a5a]">
            Failed to load notifications: {listQuery.error.message}
          </Card>
        ) : filteredNotifications.length === 0 ? (
          <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 p-10 text-center">
            <Inbox className="w-8 h-8 mx-auto text-[#c5a880]/50 mb-3" />
            <p className="font-mono text-xs text-muted-foreground">
              No notifications recorded for this filter. Real playbook and alert events appear here automatically.
            </p>
          </Card>
        ) : (
          <div className="space-y-3">
            {filteredNotifications.map((notif) => (
              <Card
                key={notif.notificationId}
                className={`rounded-none border ${notif.isRead ? "border-[#c5a880]/10 bg-[#13151a]/20" : "border-[#c5a880]/40 bg-[#13151a]/50"}`}
              >
                <CardContent className="p-4 flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5">{getNotificationIcon(notif.type)}</div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-serif text-sm text-[#e5e0d8]">{notif.title}</span>
                        <Badge variant="outline" className={getSeverityClass(notif.severity)}>
                          {notif.severity}
                        </Badge>
                        {!notif.isRead && (
                          <Badge variant="outline" className="border-[#c5a880]/50 text-[#c5a880] rounded-none font-mono text-[9px] uppercase">
                            Unread
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">{notif.message}</p>
                      <p className="text-[10px] font-mono text-muted-foreground/80 mt-2">
                        {new Date(notif.createdAt).toLocaleString()}
                        {notif.relatedAttackId ? ` | Attack: ${notif.relatedAttackId}` : ""}
                      </p>
                    </div>
                  </div>
                  {!notif.isRead && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30"
                      disabled={markReadMut.isPending}
                      onClick={() => markReadMut.mutate({ notificationId: notif.notificationId })}
                    >
                      Mark Read
                    </Button>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
