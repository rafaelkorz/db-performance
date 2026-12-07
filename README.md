# DB Performance: monitor de locks (SQL Server)

Conecta num SQL Server e, a cada 3 segundos, identifica **quem está causando bloqueio**:

- a **sessão causadora** (raiz da cadeia), com login, host, aplicação e banco;
- **por que** ela está segurando o lock (transação aberta sem COMMIT, query longa, cliente sem ler resultado...);
- o **último comando SQL** que ela enviou;
- os **locks** que ela segura, com o recurso disputado destacado (`schema.tabela (índice)`);
- a **árvore de sessões bloqueadas**: há quanto tempo cada uma espera, qual lock quer e a SQL de cada uma.

## Requisitos

- **Node.js >= 20.9** (Next.js 16). O projeto tem `.nvmrc`: rode `nvm use`.
  > Em Mac com Apple Silicon, use um Node **arm64**. Um Node x64 (Rosetta) não encontra os binários nativos do Tailwind/Lightning CSS e o build falha.
- **SQL Server 2016+** (ou Azure SQL).
- Um login com permissão para ver o estado do servidor:

  ```sql
  GRANT VIEW SERVER STATE TO [seu_login];          -- SQL Server 2016–2019
  GRANT VIEW SERVER PERFORMANCE STATE TO [seu_login]; -- alternativa no SQL Server 2022
  ```

  Sem ela o SQL Server só mostra a sessão do próprio login, e nenhum bloqueio aparece. A tela avisa quando falta a permissão.

## Configuração

```bash
npm install
npm run dev
```

Abra http://localhost:3000 e clique em **Conexão** (ou vá direto em http://localhost:3000/conexao). Preencha servidor, porta, usuário, senha e banco, use **Testar conexão** e depois **Salvar e conectar**.

- A conexão fica salva **só no seu navegador** (localStorage), e cada pessoa usa a sua. O servidor não grava nada.
- A cada atualização o navegador envia a conexão para `POST /api/locks`. O servidor conecta no banco, consulta e devolve o retrato, reaproveitando a conexão enquanto estiver ativo.
- O navegador não consegue falar direto com o SQL Server (protocolo TDS/TCP), por isso a consulta passa pelo servidor do Next.js.
- **Esquecer conexão**, na tela de conexão, apaga os dados do navegador.

## Publicando com Docker

Sobe só o monitor (o banco é externo e é informado na tela de conexão):

```bash
docker compose up -d --build
```

- Acesse em http://localhost:8080, ou de outra máquina da rede em `http://IP-DESTA-MAQUINA:8080`.
- Outra porta: `APP_PORT=9000 docker compose up -d`.
- Reinicia sozinho junto com o Docker (`restart: unless-stopped`).
- Para atualizar depois de mudar o código: `docker compose up -d --build` de novo.

No campo **Servidor** da tela de conexão, dentro do container `localhost` é o próprio container:

| Onde está o banco | O que colocar em Servidor |
| --- | --- |
| Outro servidor / endereço na rede ou internet | o nome ou IP normal (ex.: `sql.empresa.com`) |
| Rodando direto nesta máquina (fora do Docker) | `host.docker.internal` |

> O app não tem login. A senha fica só no navegador de quem a digitou, mas qualquer pessoa que acesse o app pode usá-lo para tentar conectar em qualquer SQL Server alcançável a partir dele. Ok para teste.

### SQL Server de teste (opcional)

```bash
docker compose --profile banco-teste up -d   # SQL Server 2022 na porta 1433 (sa / DbPerf_Local_123!)
```

Na tela de conexão do monitor em Docker, use `host.docker.internal` como servidor.

## Publicando na Vercel

1. Suba o projeto para um repositório no GitHub.
2. Em https://vercel.com, clique em **Add New → Project**, importe o repositório e clique em **Deploy**. Não precisa de variáveis de ambiente.
3. Abra a URL gerada, vá em **Conexão** e informe o banco.

Cuidados:

- **O banco precisa ser acessível pela internet.** A Vercel não alcança banco em rede interna/VPN.
- **Firewall do banco:** a Vercel não tem IP de saída fixo nos planos comuns. Se o banco libera acesso por IP, vai ser preciso liberar geral (ok para banco de teste).
- **Região:** as funções rodam por padrão nos EUA. Se o banco está no Brasil, em *Project Settings → Functions → Function Region* escolha **São Paulo (gru1)**. Cada atualização faz várias consultas, e a distância soma.

## Testando com um lock

O arquivo [scripts/simular-lock.sql](scripts/simular-lock.sql) tem o passo a passo:

1. **Janela A**: `BEGIN TRAN; UPDATE dbo.Pedidos ... ;` e **não** faz COMMIT.
2. **Janela B**: tenta atualizar a mesma linha e fica travada.
3. O monitor mostra a sessão da janela A como **Causador**, com o diagnóstico
   "Transação aberta sem COMMIT/ROLLBACK", o lock `X` em `dbo.Pedidos (PK_Pedidos)` marcado como disputado e a janela B esperando com `LCK_M_U`.
4. `ROLLBACK` na janela A libera, e o monitor volta para "Nenhum bloqueio".

## Como funciona

| Arquivo | Papel |
| --- | --- |
| [lib/connection-settings.ts](lib/connection-settings.ts) | Tipo e validação dos dados de conexão (usado no navegador e no servidor). |
| [lib/connection-storage.ts](lib/connection-storage.ts) | Guarda/lê a conexão no localStorage do navegador. |
| [lib/db.ts](lib/db.ts) | Pools `mssql`, um por conexão recebida, reaproveitados (até 5). Também testa uma conexão avulsa. |
| [app/conexao/](app/conexao/) | Tela de conexão: formulário e Server Action que só **testa** (quem salva é o navegador). |
| [lib/locks/queries.ts](lib/locks/queries.ts) | Queries nas DMVs. Todas rodam com `READ UNCOMMITTED` + `LOCK_TIMEOUT 3000` para o monitor não ficar preso no próprio lock que está investigando. |
| [lib/locks/snapshot.ts](lib/locks/snapshot.ts) | Executa as queries e resolve ids para nomes de tabela/índice em cada banco. |
| [lib/locks/analyze.ts](lib/locks/analyze.ts) | Lógica pura: monta a árvore de bloqueio, marca o recurso disputado e gera o diagnóstico. |
| [app/api/locks/route.ts](app/api/locks/route.ts) | `POST /api/locks` com `{ connection }`: snapshot em JSON (sem cache). |
| [app/components/lock-monitor.tsx](app/components/lock-monitor.tsx) | Tela com atualização automática. |

DMVs usadas:

- `sys.dm_exec_requests`: quem está esperando (`blocking_session_id`, `wait_type`, `wait_time`).
- `sys.dm_exec_sessions` / `sys.dm_exec_connections`: login, host, aplicação, transações abertas.
- `sys.dm_exec_input_buffer` / `sys.dm_exec_sql_text`: SQL da sessão. O causador quase sempre está `sleeping` (sem requisição ativa), então o texto vem do último lote enviado.
- `sys.dm_tran_session_transactions` + `sys.dm_tran_active_transactions`: há quanto tempo a transação está aberta.
- `sys.dm_tran_locks`: locks concedidos (`GRANT`) e aguardados (`WAIT`).
- `sys.partitions` / `sys.objects` / `sys.indexes` (por banco): tradução de `hobt_id`/`object_id` para `schema.tabela (índice)`.

## Próximos passos possíveis

- Histórico: gravar cada ocorrência de bloqueio para ver padrões (horário, tabela, aplicação).
- Deadlocks: ler o `system_health` Extended Events e exibir o grafo.
- Ação de `KILL` pela tela, com confirmação e controle de acesso.
- Alertas (e-mail/Slack/Teams) quando uma espera passar de N segundos.
- Outros indicadores: queries mais caras, waits do servidor, índices faltantes.
