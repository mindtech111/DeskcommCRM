# Storage externo para `whatsapp-media` (Cloudflare R2 / S3)

O DeskcommCRM permite mover o bucket privado `whatsapp-media` do Supabase Storage para qualquer storage S3-compatível (como **Cloudflare R2**, que oferece 10 GB/mês gratuitos e zero taxa de egresso), mantendo o banco de dados e os demais buckets leves no Supabase.

## Comportamento padrão

- `STORAGE_BACKEND` tem padrão **`supabase`**.
- Instalações que não definirem `STORAGE_BACKEND=s3` mantêm 100% do comportamento original, sem nenhuma alteração ou regressão.
- Todas as chaves (`{org}/{conversa}/...`, `{org}/avatars/...`, `{org}/templates/...`) e colunas do banco (`messages.media_storage_path`, `contacts.avatar_storage_path`, `message_templates.midias`) permanecem idênticas.

## Variáveis de ambiente

```dotenv
STORAGE_BACKEND=s3
S3_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com
S3_REGION=auto
S3_ACCESS_KEY_ID=<r2-access-key-id>
S3_SECRET_ACCESS_KEY=<r2-secret-access-key>
S3_WHATSAPP_MEDIA_BUCKET=whatsapp-media
S3_FORCE_PATH_STYLE=true
```

## Migração dos arquivos existentes

Com o bucket privado criado no R2 e o Supabase Storage acessível para leitura:

```bash
# Simulação (não grava no R2)
npx tsx scripts/migrate-whatsapp-media-to-r2.ts --dry-run

# Cópia idempotente com verificação final de contagem e tamanho
npx tsx scripts/migrate-whatsapp-media-to-r2.ts
```

O script é idempotente (`HeadObject` compara o tamanho no destino e pula arquivos já copiados) e aceita `--prefix <orgId>/` e `--concurrency <N>`.

## Notas operacionais e SQL

1. **Retenção de mídia (`fn_enfileirar_midia_vencida`) e LGPD (`storage_redaction_queue`):**
   - **Passo 1 (mensagens vencidas)** e **cascata LGPD** leem os caminhos de `public.messages` e `public.contacts` e enfileiram `(bucket='whatsapp-media', object_path)` em `storage_redaction_queue`. O worker `drainStorageRedactionQueue` roteia automaticamente `bucket === 'whatsapp-media'` para o backend configurado (R2 quando `STORAGE_BACKEND=s3`).
   - **Passo 2 (varredura de órfãos em `storage.objects`)**: consulta `storage.objects where bucket_id = 'whatsapp-media'`. Quando `whatsapp-media` está no R2 e o bucket do Supabase está vazio, essa consulta simplesmente retorna 0 linhas sem erro (e ainda limpa eventuais resíduos antigos no Supabase). Caso queira expurgar órfãos no próprio R2, configure uma *Object Lifecycle Rule* no bucket R2 ou rode uma varredura de prefixo comparada com `messages.media_storage_path` / `contacts.avatar_storage_path`.
2. **Exclusão de tenant (`excluirOrganizacao`):**
   - Além de drenar `fn_arquivos_da_organizacao` (Supabase), quando `STORAGE_BACKEND=s3` o passo 4 também lista e remove todo o prefixo `<orgId>/` no bucket R2.
3. **Validação anti-SSRF (`assertUrlDeMidiaSegura`):**
   - Quando `STORAGE_BACKEND=s3`, URLs pré-assinadas SigV4 (`X-Amz-Algorithm` + `X-Amz-Signature`) apontando exatamente para `S3_ENDPOINT` e `S3_WHATSAPP_MEDIA_BUCKET` (path-style ou virtual-hosted-style) são aceitas pelo gateway de mensageria.
4. **Limite SigV4 de 7 dias para URLs pré-assinadas:**
   - O protocolo S3/R2 SigV4 limita `X-Amz-Expires` a **604.800 segundos (7 dias)**. O adaptador limita automaticamente TTLs maiores (como os 5 anos usados em `/api/v1/channels/templates/media` no Supabase) a 7 dias com log de aviso, evitando erro na criação do cabeçalho de modelo.
