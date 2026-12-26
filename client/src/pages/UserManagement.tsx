import { useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Users, Trash2, RefreshCw } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";

type Role = "admin" | "security_analyst" | "devops_sre" | "it_manager" | "user";

const roleLabels: Record<Role, string> = {
  admin: "Administrator",
  security_analyst: "Security Analyst",
  devops_sre: "DevOps/SRE",
  it_manager: "IT Manager",
  user: "User",
};

const roleColors: Record<Role, string> = {
  admin: "border-red-500/40 text-red-400",
  security_analyst: "border-blue-500/40 text-blue-400",
  devops_sre: "border-purple-500/40 text-purple-400",
  it_manager: "border-green-500/40 text-green-400",
  user: "border-[#c5a880]/30 text-muted-foreground",
};

export default function UserManagement() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedRole, setSelectedRole] = useState<string>("all");

  const usersQuery = trpc.users.list.useQuery(undefined, {
    enabled: user?.role === "admin",
  });

  const updateRoleMut = trpc.users.updateRole.useMutation({
    onSuccess: (res) => {
      void utils.users.list.invalidate();
      toast.success(`Role updated to ${roleLabels[res.role]}`);
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteMut = trpc.users.delete.useMutation({
    onSuccess: () => {
      void utils.users.list.invalidate();
      toast.success("User deleted from database");
    },
    onError: (err) => toast.error(err.message),
  });

  if (user?.role !== "admin") {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center min-h-[60vh]">
          <Card className="w-full max-w-md rounded-none border-[#c5a880]/20 bg-[#13151a]/40">
            <CardHeader>
              <CardTitle className="font-serif text-[#c5a880]">Access Denied</CardTitle>
              <CardDescription>Only administrators can access user management.</CardDescription>
            </CardHeader>
          </Card>
        </div>
      </DashboardLayout>
    );
  }

  const allUsers = usersQuery.data ?? [];
  const filteredUsers = allUsers.filter((u) => {
    const q = searchTerm.toLowerCase();
    const matchesSearch =
      (u.name ?? "").toLowerCase().includes(q) ||
      (u.email ?? "").toLowerCase().includes(q);
    const matchesRole = selectedRole === "all" || u.role === selectedRole;
    return matchesSearch && matchesRole;
  });

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="border-l-2 border-[#c5a880] pl-4 flex items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-serif text-[#c5a880] uppercase tracking-wider flex items-center gap-2">
              <Users className="w-7 h-7" /> User Management
            </h1>
            <p className="text-xs font-mono text-muted-foreground mt-1">
              Real database accounts ({allUsers.length} total). New users register via /login.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30"
            onClick={() => void usersQuery.refetch()}
          >
            <RefreshCw className="w-3.5 h-3.5 mr-1" /> Refresh
          </Button>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <Input
            placeholder="Search by name or email..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="rounded-none max-w-sm"
          />
          <Select value={selectedRole} onValueChange={setSelectedRole}>
            <SelectTrigger className="w-48 rounded-none">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="rounded-none">
              <SelectItem value="all">All Roles</SelectItem>
              {(Object.keys(roleLabels) as Role[]).map((r) => (
                <SelectItem key={r} value={r}>{roleLabels[r]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Card className="rounded-none border-[#c5a880]/20 bg-[#13151a]/30">
          <CardContent className="p-0">
            {usersQuery.isLoading ? (
              <p className="p-6 text-center font-mono text-xs text-muted-foreground">Loading users...</p>
            ) : usersQuery.isError ? (
              <p className="p-6 text-center font-mono text-xs text-[#e05a5a]">{usersQuery.error.message}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>ID</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Method</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Last Signed In</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredUsers.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell className="font-mono text-xs">{u.id}</TableCell>
                      <TableCell>{u.name || "Operator"}</TableCell>
                      <TableCell className="font-mono text-xs">{u.email || "-"}</TableCell>
                      <TableCell className="font-mono text-xs">{u.loginMethod || "local"}</TableCell>
                      <TableCell>
                        <Select
                          value={u.role}
                          onValueChange={(next) =>
                            updateRoleMut.mutate({ userId: u.id, role: next as Role })
                          }
                        >
                          <SelectTrigger className="w-40 h-8 rounded-none text-xs">
                            <Badge variant="outline" className={`rounded-none text-[10px] ${roleColors[u.role as Role] || ""}`}>
                              {roleLabels[u.role as Role] || u.role}
                            </Badge>
                          </SelectTrigger>
                          <SelectContent className="rounded-none">
                            {(Object.keys(roleLabels) as Role[]).map((r) => (
                              <SelectItem key={r} value={r}>{roleLabels[r]}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {new Date(u.lastSignedIn).toLocaleString()}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={u.id === user.id || deleteMut.isPending}
                          onClick={() => deleteMut.mutate({ userId: u.id })}
                          className="text-red-400 hover:text-red-300"
                          title={u.id === user.id ? "Cannot delete active admin" : "Delete user"}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {filteredUsers.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center font-mono text-xs text-muted-foreground py-8">
                        No matching accounts found.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
