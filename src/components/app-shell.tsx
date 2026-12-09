import { ReactNode, useEffect } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Calendar,
  Scissors,
  Users,
  Package,
  BarChart3,
  Wallet,
  LogOut,
  Receipt,
  CreditCard,
  Clock,
  Heart,
  Settings as SettingsIcon,
  Tv,
  ChevronDown,
  FolderCog,
  Megaphone,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NewAppointmentNotifier } from "@/components/new-appointment-notifier";
import { PushNotificationManager } from "@/components/push-notification-manager";
import { PixKeyNudge } from "@/components/pix-key-nudge";

interface NavLink {
  to: string;
  label: string;
  icon: ReactNode;
  ownerOnly?: boolean;
  barberOnly?: boolean;
}

// Operação do dia a dia
const links: NavLink[] = [
  {
    to: "/dashboard",
    label: "Dashboard",
    icon: <BarChart3 className="h-4 w-4" />,
    ownerOnly: true,
  },
  { to: "/agenda", label: "Agenda", icon: <Calendar className="h-4 w-4" /> },
  { to: "/comanda", label: "Comanda", icon: <Receipt className="h-4 w-4" /> },
  { to: "/clientes", label: "Clientes", icon: <Users className="h-4 w-4" /> },
  { to: "/fila-espera", label: "Fila", icon: <Clock className="h-4 w-4" /> },
  { to: "/financeiro", label: "Financeiro", icon: <Wallet className="h-4 w-4" />, ownerOnly: true },
  {
    to: "/meu-financeiro",
    label: "Meu financeiro",
    icon: <Wallet className="h-4 w-4" />,
    barberOnly: true,
  },
  {
    to: "/assinaturas",
    label: "Assinaturas",
    icon: <CreditCard className="h-4 w-4" />,
    ownerOnly: true,
  },
  {
    to: "/reengajamento",
    label: "Reengajar",
    icon: <Heart className="h-4 w-4" />,
    ownerOnly: true,
  },
  {
    to: "/marketing",
    label: "Marketing",
    icon: <Megaphone className="h-4 w-4" />,
    ownerOnly: true,
  },
  { to: "/signage", label: "Signage TV", icon: <Tv className="h-4 w-4" />, ownerOnly: true },
];

// Cadastros (dropdown)
const cadastroLinks: NavLink[] = [
  { to: "/servicos", label: "Serviços", icon: <Package className="h-4 w-4" />, ownerOnly: true },
  { to: "/produtos", label: "Produtos", icon: <Package className="h-4 w-4" />, ownerOnly: true },
  { to: "/barbeiros", label: "Barbeiros", icon: <Users className="h-4 w-4" />, ownerOnly: true },
];

// Configurações (sempre por último, depois de Cadastros)
const settingsLink: NavLink = {
  to: "/configuracoes",
  label: "Configurações",
  icon: <SettingsIcon className="h-4 w-4" />,
  ownerOnly: true,
};

export function AppShell({ children }: { children: ReactNode }) {
  const { user, loading, isOwner, isBarber } = useAuth();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    if (!loading && !user) navigate({ to: "/login" });
  }, [loading, user, navigate]);

  async function signOut() {
    await supabase.auth.signOut();
    navigate({ to: "/login" });
  }

  if (loading || !user) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-muted-foreground">
        Carregando...
      </div>
    );
  }

  const visible = links.filter((l) => {
    if (l.ownerOnly && !isOwner) return false;
    if (l.barberOnly && !isBarber) return false;
    return true;
  });

  const visibleCadastro = cadastroLinks.filter((l) => {
    if (l.ownerOnly && !isOwner) return false;
    return true;
  });
  const cadastroActive = visibleCadastro.some((l) => pathname === l.to);

  // Bottom nav (mobile only): essential items based on role
  const bottomNav: NavLink[] = isOwner
    ? [
        { to: "/dashboard", label: "Início", icon: <BarChart3 className="h-5 w-5" /> },
        { to: "/agenda", label: "Agenda", icon: <Calendar className="h-5 w-5" /> },
        { to: "/comanda", label: "Comanda", icon: <Receipt className="h-5 w-5" /> },
        { to: "/clientes", label: "Clientes", icon: <Users className="h-5 w-5" /> },
        { to: "/assinaturas", label: "Assinar", icon: <CreditCard className="h-5 w-5" /> },
      ]
    : [
        { to: "/agenda", label: "Agenda", icon: <Calendar className="h-5 w-5" /> },
        { to: "/comanda", label: "Comanda", icon: <Receipt className="h-5 w-5" /> },
        { to: "/clientes", label: "Clientes", icon: <Users className="h-5 w-5" /> },
        { to: "/meu-financeiro", label: "Financeiro", icon: <Wallet className="h-5 w-5" /> },
        { to: "/fila-espera", label: "Fila", icon: <Clock className="h-5 w-5" /> },
      ];

  return (
    <div className="min-h-dvh bg-background">
      {(isOwner || isBarber) && <PushNotificationManager />}
      {isOwner && <NewAppointmentNotifier />}
      {isOwner && <PixKeyNudge />}
      <header
        className="border-b border-border bg-sidebar"
        style={{
          // Recua da área segura (notch/status bar) em PWAs standalone no
          // iPhone e Android — sem isso o header fica atrás da UI do sistema.
          paddingTop: "env(safe-area-inset-top)",
        }}
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-5 sm:py-4">
          <Link to="/" className="flex items-center gap-2">
            <Scissors className="h-5 w-5" />
            <span className="font-display text-base sm:text-lg tracking-wider">MANO ELVES</span>
          </Link>
          <div className="flex items-center gap-2 sm:gap-3 text-sm">
            <span className="hidden text-xs text-muted-foreground lg:inline">
              {user.email} {isOwner ? "· dono" : isBarber ? "· barbeiro" : ""}
            </span>
            <Link
              to="/cliente"
              className="hidden text-xs text-muted-foreground underline hover:text-foreground lg:inline"
            >
              Área do cliente
            </Link>
            <ThemeToggle />
            <Button variant="ghost" size="sm" onClick={signOut}>
              <LogOut className="mr-1 h-3.5 w-3.5" /> <span>Sair</span>
            </Button>
          </div>
        </div>
        {/* Desktop / tablet top nav */}
        <nav className="mx-auto hidden max-w-7xl gap-0.5 overflow-x-auto px-5 pb-2 text-sm [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:flex">
          {visible.map((l) => {
            const active = pathname === l.to;
            return (
              <Link
                key={l.to}
                to={l.to}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs ${
                  active
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                }`}
              >
                {l.icon} {l.label}
              </Link>
            );
          })}
          {visibleCadastro.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs outline-none ${
                  cadastroActive
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                }`}
              >
                <FolderCog className="h-4 w-4" /> Cadastros <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-[10rem]">
                {visibleCadastro.map((l) => (
                  <DropdownMenuItem key={l.to} asChild>
                    <Link
                      to={l.to}
                      className={`flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-sm px-2 py-1.5 text-sm ${
                        pathname === l.to ? "bg-accent text-accent-foreground" : ""
                      }`}
                    >
                      {l.icon} {l.label}
                    </Link>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {isOwner && (
            <Link
              to={settingsLink.to}
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs ${
                pathname === settingsLink.to
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              {settingsLink.icon} {settingsLink.label}
            </Link>
          )}
        </nav>
        {/* Mobile: full menu access via dropdown */}
        <div className="flex md:hidden items-center gap-2 px-4 pb-2">
          <DropdownMenu>
            <DropdownMenuTrigger className="inline-flex items-center gap-1 rounded-md bg-secondary px-3 py-1.5 text-xs outline-none">
              <FolderCog className="h-4 w-4" /> Menu completo <ChevronDown className="h-3 w-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="grid max-h-[85vh] min-w-[17rem] grid-cols-2 gap-1 overflow-y-auto p-2"
            >
              {visible.map((l) => (
                <DropdownMenuItem key={l.to} asChild>
                  <Link
                    to={l.to}
                    className="flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-sm px-2 py-1.5 text-sm"
                  >
                    {l.icon} {l.label}
                  </Link>
                </DropdownMenuItem>
              ))}
              {visibleCadastro.map((l) => (
                <DropdownMenuItem key={l.to} asChild>
                  <Link
                    to={l.to}
                    className="flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-sm px-2 py-1.5 text-sm"
                  >
                    {l.icon} {l.label}
                  </Link>
                </DropdownMenuItem>
              ))}
              {isOwner && (
                <DropdownMenuItem asChild>
                  <Link
                    to={settingsLink.to}
                    className="flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-sm px-2 py-1.5 text-sm"
                  >
                    {settingsLink.icon} {settingsLink.label}
                  </Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem asChild>
                <Link
                  to="/cliente"
                  className="flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-sm px-2 py-1.5 text-sm"
                >
                  <Users className="h-4 w-4" /> Área do cliente
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-5 sm:px-5 sm:py-8 pb-24 md:pb-8">{children}</main>

      {/* Mobile bottom nav */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-sidebar md:hidden"
        style={{
          paddingBottom: "env(safe-area-inset-bottom)",
          // Garante o próprio layer de composição para nunca "sumir" atrás
          // da UI do sistema em PWAs standalone no Android.
          transform: "translateZ(0)",
        }}
      >
        <ul className="mx-auto flex max-w-md items-stretch justify-between">
          {bottomNav.map((l) => {
            const active = pathname === l.to;
            return (
              <li key={l.to} className="flex-1">
                <Link
                  to={l.to}
                  className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[10px] ${
                    active ? "text-foreground" : "text-muted-foreground"
                  }`}
                >
                  {l.icon}
                  <span className="leading-tight">{l.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
