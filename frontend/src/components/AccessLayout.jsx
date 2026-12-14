import { useEffect, useState } from "react";
const logo = `${import.meta.env.BASE_URL}naap-logo.png`;

const STATUS = {
  checking: ["Verificando serviço", "neutral"],
  ok: ["Serviço operacional", "ok"],
  down: ["Serviço indisponível", "down"],
};

// Moldura das telas fora do sistema (login e primeiro acesso): barra institucional, painel centralizado e rodapé.
export default function AccessLayout({ children }) {
  const [status, setStatus] = useState("checking");

  useEffect(() => {
    let alive = true;
    fetch("/api/saude", { cache: "no-store" })
      .then((response) => alive && setStatus(response.ok ? "ok" : "down"))
      .catch(() => alive && setStatus("down"));
    return () => { alive = false; };
  }, []);

  const [statusLabel, statusTone] = STATUS[status];

  return (
    <div className="access">
      <header className="access-bar">
        <div className="access-brand">
          <img src={logo} alt="NAAP · Núcleo de Assessoria à Administração Pública" width="120" height="44" />
          <span className="access-system"><strong>NAAP Monitor</strong><small>Sistema interno</small></span>
        </div>
        <span className={`access-status ${statusTone}`} role="status"><i aria-hidden="true" /><span>{statusLabel}</span></span>
      </header>

      <main className="access-main">{children}</main>

      <footer className="access-footer">
        <span>© {new Date().getFullYear()} NAAP · Núcleo de Assessoria à Administração Pública · Uso exclusivo interno</span>
        <span>Problemas de acesso: equipe de TI</span>
      </footer>
    </div>
  );
}
