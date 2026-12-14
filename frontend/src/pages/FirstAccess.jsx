import { KeyRound, LogOut } from "lucide-react";
import { signOut } from "../api.js";
import AccessLayout from "../components/AccessLayout.jsx";
import PasswordForm from "../components/PasswordForm.jsx";
import { Button, displayName } from "../components/ui.jsx";

// Primeiro acesso (ou senha redefinida pela administração): a senha provisória precisa ser trocada.
export default function FirstAccess({ profile, onDone }) {
  return (
    <AccessLayout>
      <section className="access-panel wide" aria-labelledby="first-access-title">
        <div className="access-panel-head">
          <KeyRound size={22} aria-hidden="true" />
          <div>
            <p className="access-overline">Primeiro acesso</p>
            <h1 id="first-access-title">Crie sua senha</h1>
            <p>Olá, {displayName(profile.account)}. A senha que você recebeu é provisória: digite-a em “Senha atual” e escolha uma senha só sua para continuar.</p>
          </div>
        </div>
        <div className="access-panel-body">
          <PasswordForm onDone={onDone} submitLabel="Salvar e continuar" />
          <Button variant="ghost" icon={LogOut} block onClick={async () => { await signOut().catch(() => {}); location.replace("/"); }}>Sair</Button>
        </div>
      </section>
    </AccessLayout>
  );
}
