/**
 * Link de descadastro do resumo do CEO.
 *
 * HMAC-SHA256 sobre o id da organização e o e-mail, com um propósito fixo
 * para o mesmo segredo não valer em outro fluxo. O segredo é o que a
 * instalação já tem: LGPD_SIGNING_KEY, e na falta dele INTERNAL_SECRET.
 * Sem os dois, o cron não envia — um e-mail sem como sair da lista não sai.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { env } from "@/lib/env";

import { emailValido } from "./lista";

const PROPOSITO = "resumo-ceo-descadastro";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface Descadastrado {
  orgId: string;
  email: string;
}

export function segredoDoResumo(): string | null {
  const lgpd = env.LGPD_SIGNING_KEY.trim();
  if (lgpd.length >= 16) return lgpd;
  const interno = env.INTERNAL_SECRET.trim();
  if (interno.length >= 16) return interno;
  return null;
}

function mac(segredo: string, payload: string): Buffer {
  return createHmac("sha256", segredo).update(`${PROPOSITO}.${payload}`).digest();
}

export function assinarDescadastro(orgId: string, email: string, segredo: string): string | null {
  const e = email.trim().toLowerCase();
  if (!UUID.test(orgId) || !emailValido(e) || segredo.trim().length < 16) return null;
  const payload = Buffer.from(JSON.stringify({ v: 1, o: orgId, e }), "utf8").toString("base64url");
  return `${payload}.${mac(segredo, payload).toString("base64url")}`;
}

export function verificarDescadastro(token: string, segredo: string): Descadastrado | null {
  if (segredo.trim().length < 16) return null;
  const ponto = token.indexOf(".");
  if (ponto <= 0 || ponto !== token.lastIndexOf(".")) return null;
  const payload = token.slice(0, ponto);
  const sig = token.slice(ponto + 1);
  if (!payload || !sig) return null;
  let recebida: Buffer;
  try {
    recebida = Buffer.from(sig, "base64url");
  } catch {
    return null;
  }
  const esperada = mac(segredo, payload);
  if (recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada)) return null;
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown;
  } catch {
    return null;
  }
  if (!json || typeof json !== "object") return null;
  const o = (json as { o?: unknown }).o;
  const e = (json as { e?: unknown }).e;
  if (typeof o !== "string" || typeof e !== "string") return null;
  if (!UUID.test(o) || !emailValido(e)) return null;
  return { orgId: o, email: e };
}

export function urlDeDescadastro(base: string, token: string): string {
  return `${base.replace(/\/$/, "")}/resumo-ceo/descadastro?t=${encodeURIComponent(token)}`;
}
