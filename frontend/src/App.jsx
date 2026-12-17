import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, checkSession, onSessionLost } from "./api.js";
import { useRouter } from "./router.jsx";
import Shell from "./components/Shell.jsx";
import Login from "./pages/Login.jsx";
import Home, { AdminOverview } from "./pages/Home.jsx";
import Portfolio from "./pages/Portfolio.jsx";
import Bids from "./pages/Bids.jsx";
import BidReview from "./pages/BidReview.jsx";
import Notices from "./pages/Notices.jsx";
import Requests from "./pages/Requests.jsx";
import Team from "./pages/Team.jsx";
import Reports from "./pages/Reports.jsx";
import Tools from "./pages/Tools.jsx";
import Balances from "./pages/Balances.jsx";
import Notes from "./pages/Notes.jsx";
import Suggestions from "./pages/Suggestions.jsx";
import Routines from "./pages/Routines.jsx";
import People from "./pages/admin/People.jsx";
import Structure from "./pages/admin/Structure.jsx";
import GroupMap from "./pages/admin/GroupMap.jsx";
import Activity from "./pages/admin/Activity.jsx";
import Administrators from "./pages/admin/Administrators.jsx";
import AiUsage from "./pages/admin/AiUsage.jsx";
import Backups from "./pages/admin/Backups.jsx";
import SuggestionBoard from "./pages/admin/SuggestionBoard.jsx";
import RoutineStandards from "./pages/admin/RoutineStandards.jsx";
import Permissions from "./pages/admin/Permissions.jsx";
import SystemLogs from "./pages/admin/SystemLogs.jsx";
import BidAgenda from "./pages/BidAgenda.jsx";
import ClientPanel from "./pages/ClientPanel.jsx";
import OrgChart from "./pages/OrgChart.jsx";
import FiscalStatus from "./pages/FiscalStatus.jsx";
import Profile from "./pages/Profile.jsx";
import FirstAccess from "./pages/FirstAccess.jsx";
import { Empty, Button } from "./components/ui.jsx";

const ProfileContext = createContext(null);
export const useProfile = () => useContext(ProfileContext);

function roleOf(profile) {
  if (profile.general_admin) return "admin";
  if (profile.profile === "diretor-financeiro") return "diretor";
  return profile.team_lead ? "lider" : "contador";
}

// Funções liberadas para a conta (padrão do perfil + exceções definidas em Gestão > Perfis e permissões).
// A administração geral vê tudo. O servidor confere a mesma regra em cada rota.
export function canUse(profile, feature) {
  return !feature || profile.role === "admin" || Boolean(profile.features?.includes(feature));
}

const MEMBERS = ["lider", "contador", "diretor"];
const EVERYONE = ["admin", ...MEMBERS];

// Rotas da SPA por papel; `feature` exige também a função liberada para a pessoa.
const ROUTES = {
  "/": { title: "Início", element: Home, roles: EVERYONE },
  "/carteira": { title: "Minha carteira", element: Portfolio, roles: ["lider", "contador", "diretor"] },
  "/carteira/cliente": { title: "Painel do cliente", element: ClientPanel, roles: MEMBERS, feature: "consulta-pncp", prefix: true },
  "/diretoria/prazos": { title: "Prazos e contratos", element: BidAgenda, roles: ["diretor"] },
  "/licitacoes": { title: "Licitações", element: Bids, roles: EVERYONE, feature: "consulta-pncp" },
  "/licitacoes/ficha": { title: "Pontos de atenção", element: BidReview, roles: EVERYONE, feature: "consulta-pncp", prefix: true },
  "/avisos": { title: "Avisos", element: Notices, roles: EVERYONE },
  "/solicitacoes": { title: "Solicitações", element: Requests, roles: MEMBERS, feature: "solicitacoes" },
  "/equipe": { title: "Minha equipe", element: Team, roles: ["lider"] },
  "/organograma": { title: "Organograma", element: OrgChart, roles: EVERYONE, feature: "organograma" },
  "/situacao-fiscal": { title: "Situação fiscal", element: FiscalStatus, roles: MEMBERS, feature: "situacao-fiscal" },
  "/relatorios": { title: "Relatórios", element: Reports, roles: ["lider"] },
  "/ferramentas": { title: "Ferramentas", element: Tools, roles: EVERYONE, prefix: true },
  "/balancos": { title: "Análise de balanços", element: Balances, roles: MEMBERS, feature: "analise-balancos", prefix: true },
  "/notas": { title: "Notas explicativas", element: Notes, roles: MEMBERS, feature: "notas-explicativas", prefix: true },
  "/gestao/operacao": { title: "Visão da operação", element: AdminOverview, roles: ["admin"] },
  "/gestao/logs": { title: "Logs técnicos", element: SystemLogs, roles: ["admin"] },
  "/gestao/mapa": { title: "Mapa de grupos", element: GroupMap, roles: ["admin"] },
  "/gestao/pessoas": { title: "Pessoas e acessos", element: People, roles: ["admin"] },
  "/gestao/estrutura": { title: "Clientes", element: Structure, roles: ["admin"] },
  "/gestao/atividade": { title: "Atividade das equipes", element: Activity, roles: ["admin"] },
  "/gestao/administradores": { title: "Administradores", element: Administrators, roles: ["admin"] },
  "/gestao/backup": { title: "Backup e restauração", element: Backups, roles: ["admin"] },
  "/gestao/ia": { title: "Consumo de IA", element: AiUsage, roles: ["admin"] },
  "/gestao/sugestoes": { title: "Sugestões", element: SuggestionBoard, roles: ["admin"] },
  "/gestao/rotinas": { title: "Procedimentos padrão", element: RoutineStandards, roles: ["admin"] },
  "/gestao/permissoes": { title: "Perfis e permissões", element: Permissions, roles: ["admin"] },
  "/rotinas": { title: "Rotinas e POPs", element: Routines, roles: MEMBERS, feature: "rotinas" },
  "/sugestoes": { title: "Sugestões", element: Suggestions, roles: MEMBERS },
  "/perfil": { title: "Meu perfil", element: Profile, roles: EVERYONE },
};

// Endereços da versão anterior continuam funcionando.
const LEGACY = {
  "/gestao": "/", "/perfil/licitacoes": "/licitacoes", "/perfil/equipe": "/equipe",
  "/minhas-carteiras": "/carteira", "/entrar": "/",
};

export function matchRoute(path) {
  if (ROUTES[path]) return ROUTES[path];
  const prefix = Object.keys(ROUTES).find((key) => ROUTES[key].prefix && path.startsWith(key + "/"));
  return prefix ? ROUTES[prefix] : null;
}

export default function App() {
  const { path, navigate } = useRouter();
  const [state, setState] = useState({ status: "loading", profile: null });

  const loadProfile = useCallback(async () => {
    if (!(await checkSession())) {
      setState({ status: "signed-out", profile: null });
      return;
    }
    try {
      const profile = await api("/api/minhas-carteiras");
      setState({ status: "ready", profile: { ...profile, role: roleOf(profile) } });
    } catch {
      setState({ status: "signed-out", profile: null });
    }
  }, []);

  useEffect(() => { loadProfile(); }, [loadProfile]);
  useEffect(() => onSessionLost(() => setState({ status: "signed-out", profile: null })), []);
  useEffect(() => {
    if (LEGACY[path]) navigate(LEGACY[path], { replace: true });
  }, [path, navigate]);

  if (state.status === "loading") {
    return <div className="login-form" style={{ minHeight: "100dvh" }} aria-busy="true"><span className="spinner" /></div>;
  }
  if (state.status === "signed-out") {
    return <Login onSignedIn={loadProfile} />;
  }

  const { profile } = state;
  if (profile.must_change_password) {
    return <FirstAccess profile={profile} onDone={loadProfile} />;
  }
  const route = matchRoute(path);
  const allowed = route && route.roles.includes(profile.role) && canUse(profile, route.feature);
  const Page = allowed ? route.element : null;

  return (
    <ProfileContext.Provider value={{ ...profile, reload: loadProfile }}>
      <Shell title={allowed ? route.title : "Página não encontrada"}>
        {Page ? <Page key={path} /> : (
          <div className="card">
            <Empty
              title={!route ? "Página não encontrada" : route.roles.includes(profile.role) ? "Esta função não está liberada para você" : "Esta área não faz parte do seu perfil"}
              action={<Button variant="primary" onClick={() => navigate("/")}>Voltar ao início</Button>}
            >
              {route ? "Peça à administração caso precise deste acesso." : "O endereço pode ter mudado na nova versão do NAAP Monitor."}
            </Empty>
          </div>
        )}
      </Shell>
    </ProfileContext.Provider>
  );
}
