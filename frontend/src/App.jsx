import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, checkSession, onSessionLost } from "./api.js";
import { useRouter } from "./router.jsx";
import Shell from "./components/Shell.jsx";
import Login from "./pages/Login.jsx";
import Home from "./pages/Home.jsx";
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
import Profile from "./pages/Profile.jsx";
import FirstAccess from "./pages/FirstAccess.jsx";
import { Empty, Button } from "./components/ui.jsx";

const ProfileContext = createContext(null);
export const useProfile = () => useContext(ProfileContext);

function roleOf(profile) {
  if (profile.general_admin) return "admin";
  return profile.team_lead ? "lider" : "contador";
}

// Rotas da SPA por papel. A primeira entrada de cada lista vale como página inicial.
const ROUTES = {
  "/": { title: "Início", element: Home, roles: ["admin", "lider", "contador"] },
  "/carteira": { title: "Minha carteira", element: Portfolio, roles: ["lider", "contador"] },
  "/licitacoes": { title: "Licitações", element: Bids, roles: ["admin", "lider", "contador"] },
  "/licitacoes/ficha": { title: "Pontos de atenção", element: BidReview, roles: ["admin", "lider", "contador"], prefix: true },
  "/avisos": { title: "Avisos", element: Notices, roles: ["admin", "lider", "contador"] },
  "/solicitacoes": { title: "Solicitações", element: Requests, roles: ["lider", "contador"] },
  "/equipe": { title: "Minha equipe", element: Team, roles: ["lider"] },
  "/relatorios": { title: "Relatórios", element: Reports, roles: ["lider"] },
  "/ferramentas": { title: "Ferramentas", element: Tools, roles: ["admin", "lider", "contador"], prefix: true },
  "/balancos": { title: "Análise de balanços", element: Balances, roles: ["lider", "contador"], prefix: true },
  "/notas": { title: "Notas explicativas", element: Notes, roles: ["lider", "contador"], prefix: true },
  "/gestao/mapa": { title: "Mapa de grupos", element: GroupMap, roles: ["admin"] },
  "/gestao/pessoas": { title: "Pessoas e acessos", element: People, roles: ["admin"] },
  "/gestao/estrutura": { title: "Clientes", element: Structure, roles: ["admin"] },
  "/gestao/atividade": { title: "Log de atividade", element: Activity, roles: ["admin"] },
  "/gestao/administradores": { title: "Administradores", element: Administrators, roles: ["admin"] },
  "/gestao/backup": { title: "Backup e restauração", element: Backups, roles: ["admin"] },
  "/gestao/ia": { title: "Consumo de IA", element: AiUsage, roles: ["admin"] },
  "/gestao/sugestoes": { title: "Sugestões", element: SuggestionBoard, roles: ["admin"] },
  "/gestao/rotinas": { title: "Procedimentos padrão", element: RoutineStandards, roles: ["admin"] },
  "/rotinas": { title: "Rotinas e POPs", element: Routines, roles: ["lider", "contador"] },
  "/sugestoes": { title: "Sugestões", element: Suggestions, roles: ["lider", "contador"] },
  "/perfil": { title: "Meu perfil", element: Profile, roles: ["admin", "lider", "contador"] },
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
  const allowed = route && route.roles.includes(profile.role);
  const Page = allowed ? route.element : null;

  return (
    <ProfileContext.Provider value={{ ...profile, reload: loadProfile }}>
      <Shell title={allowed ? route.title : "Página não encontrada"}>
        {Page ? <Page key={path} /> : (
          <div className="card">
            <Empty
              title={route ? "Esta área não faz parte do seu perfil" : "Página não encontrada"}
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
