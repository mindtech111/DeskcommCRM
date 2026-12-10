"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";

export function ListaDeNumerosInternos({ iniciais }: { iniciais: string[] }) {
  const t = useT();
  const [numeros, setNumeros] = useState(iniciais);
  const [rascunho, setRascunho] = useState("");
  const [gravando, setGravando] = useState(false);

  async function gravar(proxima: string[]) {
    setGravando(true);
    try {
      const resposta = await apiClient.put<{ data: { numeros: string[] } }>(
        "/api/v1/settings/numeros-internos",
        { numeros: proxima },
      );
      setNumeros(resposta.data.numeros);
      setRascunho("");
      toast.success(t("Lista salva."));
    } catch (erro) {
      showApiError(erro);
    } finally {
      setGravando(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <div>
        <h1 className="text-xl font-semibold">{t("Números internos")}</h1>
        <p className="mt-1 text-sm text-text-muted">
          {t(
            "Telefones da própria clínica. Os negócios desses números ficam fora do painel, do funil, do e-mail diário e da cadência. A lista começa vazia.",
          )}
        </p>
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const texto = rascunho.trim();
          if (!texto) return;
          void gravar([...numeros, texto]);
        }}
      >
        <Input
          value={rascunho}
          onChange={(e) => setRascunho(e.target.value)}
          placeholder={t("DDD e número")}
          aria-label={t("Telefone interno")}
          inputMode="tel"
        />
        <Button type="submit" disabled={gravando || rascunho.trim() === ""}>
          {t("Adicionar número")}
        </Button>
      </form>
      {numeros.length === 0 ? (
        <p className="text-sm text-text-muted">{t("Nenhum número interno cadastrado.")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {numeros.map((numero) => (
            <li key={numero} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="font-mono">{numero}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={gravando}
                onClick={() => void gravar(numeros.filter((item) => item !== numero))}
              >
                {t("Remover número")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
