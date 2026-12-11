import { LogOut } from "lucide-react";
import { signOut } from "../api.js";
import PasswordForm from "../components/PasswordForm.jsx";
import { Button, displayName } from "../components/ui.jsx";

// Primeiro acesso (ou senha redefinida pela administração): a senha provisória precisa ser trocada.
export default function FirstAccess({ profile, onDone }) {
  return (
    <main className="login-form" style={{ minHeight: "100dvh" }}>
      <div className="stack" style={{ width: "min(400px, 100%)" }}>
        <div>
          <p className="overline" style={{ marginBottom: 8 }}>Primeiro acesso</p>
          <h2>Olá, {displayName(profile.account)}. Crie sua senha.</h2>
          <p className="muted" style={{ marginTop: 8 }}>A senha que você recebeu é provisória. Digite-a em “Senha atual” e escolha uma senha só sua para continuar.</p>
        </div>
        <PasswordForm onDone={onDone} submitLabel="Salvar e continuar" />
        <Button variant="ghost" icon={LogOut} block onClick={async () => { await signOut().catch(() => {}); location.replace("/"); }}>Sair</Button>
      </div>
    </main>
  );
}
