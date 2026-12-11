import { useState } from "react";
import { KeyRound } from "lucide-react";
import { api } from "../api.js";
import { Button, Field } from "./ui.jsx";

export function passwordStrength(value = "") {
  if (!value) return { score: 0, label: "Não definida", tone: "none" };
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((pattern) => pattern.test(value)).length;
  const weak = /(.)\1{2,}|0123|1234|2345|3456|4567|5678|6789|abcd|qwer|senha|password|naap/i.test(value);
  let score = value.length >= 15 ? 2 : value.length >= 10 ? 1 : 0;
  score += classes >= 3 ? 2 : classes === 2 ? 1 : 0;
  if (value.length >= 20) score += 1;
  if (weak) score -= 2;
  score = Math.max(1, Math.min(4, score));
  if (value.length < 15) score = Math.min(score, 1);
  return [null, { score: 1, label: "Fraca", tone: "danger" }, { score: 2, label: "Razoável", tone: "warning" },
    { score: 3, label: "Boa", tone: "info" }, { score: 4, label: "Forte", tone: "success" }][score];
}

export function StrengthMeter({ value }) {
  const strength = passwordStrength(value);
  return (
    <div className={`strength ${strength.tone}`} aria-live="polite">
      <div className="strength-bar" aria-hidden="true">{[1, 2, 3, 4].map((step) => <i key={step} className={step <= strength.score ? "on" : ""} />)}</div>
      <span>Força da senha: <strong>{strength.label}</strong></span>
    </div>
  );
}

export function generatePassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint32Array(20));
  return Array.from(bytes, (value) => alphabet[value % alphabet.length]).join("");
}

// Troca da própria senha (contadores e líderes). As outras sessões abertas são encerradas no servidor.
export default function PasswordForm({ onDone, submitLabel = "Trocar senha" }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = Object.fromEntries(new FormData(formElement));
    if (form.new_password !== form.confirmation) {
      setError("A confirmação não confere com a nova senha.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api("/api/perfil/senha", { method: "POST", body: { current_password: form.current_password, new_password: form.new_password } });
      formElement.reset();
      setDraft("");
      setBusy(false);
      onDone?.();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };
  return (
    <form className="stack" onSubmit={submit}>
      {error && <div className="callout danger" role="alert">{error}</div>}
      <Field label="Senha atual"><input className="input" name="current_password" type="password" required maxLength={128} autoComplete="current-password" /></Field>
      <Field label="Nova senha" hint="Mínimo de 15 caracteres. Uma frase fácil de lembrar funciona bem."><input className="input" name="new_password" type="password" required minLength={15} maxLength={128} autoComplete="new-password" onChange={(event) => setDraft(event.target.value)} /></Field>
      <StrengthMeter value={draft} />
      <Field label="Confirme a nova senha"><input className="input" name="confirmation" type="password" required minLength={15} maxLength={128} autoComplete="new-password" /></Field>
      <Button variant="primary" type="submit" icon={KeyRound} loading={busy} block>{submitLabel}</Button>
    </form>
  );
}
