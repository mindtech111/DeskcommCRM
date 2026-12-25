import { capabilitiesOf, DEFAULT_CHANNEL_PROVIDER } from "./capabilities";
import type { ChannelProvider } from "./types";

/** O número pode ser BANIDO por volume? É o que arma aquecimento, teto e espaçamento. */
export function temRiscoDeBan(provider: string | null | undefined): boolean {
  try {
    return capabilitiesOf((provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider).banRisk;
  } catch {
    // Provider fora da matriz: falha FECHADA. Errar para "sem risco" desarmaria
    // o freio num número que pode ser banido.
    return true;
  }
}
