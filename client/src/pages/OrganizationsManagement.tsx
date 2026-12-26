import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Building2, Plus, UserPlus } from "lucide-react";
import { toast } from "sonner";
import DashboardLayout from "@/components/DashboardLayout";

export default function OrganizationsManagement() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const [createOpen, setCreateOpen] = useState(false);
  const [memberUserId, setMemberUserId] = useState("");
  const [memberRole, setMemberRole] = useState<"member" | "admin" | "owner">("member");
  const [selectedOrgId, setSelectedOrgId] = useState<number | null>(null);

  const orgsQuery = trpc.organizations.myOrganizations.useQuery(undefined, {
    enabled: Boolean(user),
  });

  const createOrgMut = trpc.organizations.create.useMutation({
    onSuccess: (created) => {
      void utils.organizations.myOrganizations.invalidate();
      toast.success(`Organization "${created.name}" saved to database`);
      setCreateOpen(false);
    },
    onError: (err) => toast.error(err.message),
  });

  const addMemberMut = trpc.organizations.addMember.useMutation({
    onSuccess: () => {
      void utils.organizations.myOrganizations.invalidate();
      toast.success("Member added to organization");
      setMemberUserId("");
    },
    onError: (err) => toast.error(err.message),
  });

  const organizations = orgsQuery.data ?? [];

  return (
    <DashboardLayout>
      <div className="space-y-8">
        <div className="border-l-2 border-[#c5a880] pl-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-serif text-[#c5a880] uppercase tracking-wider mb-1">Organizations Directory</h1>
            <p className="text-xs text-muted-foreground font-mono">
              Persisted multi-tenant workspaces backed by MySQL/TiDB ({organizations.length} memberships)
            </p>
          </div>
          <Dialog open={createOpen} onOpenChange={setCreateOpen}>
            <DialogTrigger asChild>
              <Button className="bg-[#c5a880] text-[#0d0e12] hover:bg-[#b09670] font-mono text-xs uppercase tracking-wider rounded-none px-5 h-10">
                <Plus className="w-4 h-4 mr-1.5" /> Create Organization
              </Button>
            </DialogTrigger>
            <DialogContent className="bg-[#13151a] border-[#c5a880]/20 rounded-none max-w-md">
              <DialogHeader className="border-b border-[#c5a880]/10 pb-3">
                <DialogTitle className="font-serif text-[#c5a880] uppercase tracking-wider text-sm">
                  Create Organization
                </DialogTitle>
              </DialogHeader>
              <form
                className="space-y-4 pt-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  const name = String(fd.get("name") || "").trim();
                  const description = String(fd.get("description") || "").trim();
                  const website = String(fd.get("website") || "").trim();
                  if (!name) return;
                  createOrgMut.mutate({
                    name,
                    description: description || undefined,
                    website: website || undefined,
                  });
                }}
              >
                <Input name="name" placeholder="Organization name" required className="rounded-none" />
                <Textarea name="description" placeholder="Security operations description" className="rounded-none" />
                <Input name="website" placeholder="https://example.org (optional)" className="rounded-none" />
                <Button
                  type="submit"
                  disabled={createOrgMut.isPending}
                  className="w-full bg-[#c5a880] text-[#0d0e12] rounded-none font-mono text-xs uppercase"
                >
                  {createOrgMut.isPending ? "Creating..." : "Create Workspace"}
                </Button>
              </form>
            </DialogContent>
          </Dialog>
        </div>

        {orgsQuery.isLoading ? (
          <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 p-8 text-center font-mono text-xs text-muted-foreground">
            Loading organizations...
          </Card>
        ) : orgsQuery.isError ? (
          <Card className="rounded-none border-[#e05a5a]/30 bg-[#e05a5a]/5 p-6 font-mono text-xs text-[#e05a5a]">
            Failed to load organizations: {orgsQuery.error.message}
          </Card>
        ) : organizations.length === 0 ? (
          <Card className="rounded-none border-[#c5a880]/15 bg-[#13151a]/30 p-10 text-center">
            <Building2 className="w-8 h-8 mx-auto text-[#c5a880]/50 mb-3" />
            <p className="font-mono text-xs text-muted-foreground">
              You do not belong to any persisted organization yet. Create one above to start isolating tenants.
            </p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {organizations.map((org) => (
              <Card key={org.orgId} className="rounded-none border-[#c5a880]/20 bg-[#13151a]/40">
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="font-serif text-lg text-[#c5a880] flex items-center gap-2">
                      <Building2 className="w-4 h-4" />
                      {org.name}
                    </CardTitle>
                    <Badge variant="outline" className="rounded-none font-mono text-[9px] uppercase border-[#c5a880]/35 text-[#c5a880]">
                      {org.role}
                    </Badge>
                  </div>
                  <CardDescription className="text-xs">{org.description || "No description provided."}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs font-mono">
                  <div className="text-muted-foreground">
                    ID: <span className="text-foreground">{org.orgId}</span> (numeric #{org.id})
                  </div>
                  <div className="text-muted-foreground">
                    Created: {new Date(org.createdAt).toLocaleDateString()}
                  </div>
                  {user?.role === "admin" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full rounded-none font-mono text-[10px] uppercase border-[#c5a880]/30"
                      onClick={() => setSelectedOrgId(org.id === selectedOrgId ? null : org.id)}
                    >
                      <UserPlus className="w-3.5 h-3.5 mr-1" /> Add Member (Admin)
                    </Button>
                  )}
                  {selectedOrgId === org.id && user?.role === "admin" && (
                    <div className="pt-2 border-t border-[#c5a880]/15 space-y-2">
                      <Input
                        type="number"
                        placeholder="User numeric ID"
                        value={memberUserId}
                        onChange={(e) => setMemberUserId(e.target.value)}
                        className="rounded-none h-8 text-xs"
                      />
                      <select
                        value={memberRole}
                        onChange={(e) => setMemberRole(e.target.value as any)}
                        className="w-full bg-[#0d0e12] border border-[#c5a880]/20 px-2 h-8 text-xs"
                      >
                        <option value="member">member</option>
                        <option value="admin">admin</option>
                        <option value="owner">owner</option>
                      </select>
                      <Button
                        size="sm"
                        className="w-full rounded-none bg-[#c5a880] text-[#0d0e12] font-mono text-[10px] uppercase"
                        disabled={!memberUserId || addMemberMut.isPending}
                        onClick={() =>
                          addMemberMut.mutate({
                            organizationId: org.id,
                            userId: Number(memberUserId),
                            role: memberRole,
                          })
                        }
                      >
                        Persist Member
                      </Button>
                    </div>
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
