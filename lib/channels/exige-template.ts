/**
 * O canal exige definição aprovada para falar primeiro?
 *
 * Feature nenhuma pergunta o nome do provider: pergunta esta capability.
 * `requiresTemplates` é o que separa texto livre de modelo — WAHA não exige,
 * o canal oficial e os parceiros que espelham a Cloud API exigem.
 */
import {
  capabilitiesOf,
  DEFAULT_CHANNEL_PROVIDER,
  type ChannelProvider,
} from "./capabilities";
import { transportaMensagem } from "./capabilities";

export function canalExigeTemplate(provider: string | null | undefined): boolean {
  const nome = provider && transportaMensagem(provider) ? provider : DEFAULT_CHANNEL_PROVIDER;
  try {
    return capabilitiesOf(nome as ChannelProvider).requiresTemplates;
  } catch {
    return false;
  }
}
