# AutoPlantão

[![build](https://github.com/saviogodinho2002/autoplantao/actions/workflows/build.yml/badge.svg)](https://github.com/saviogodinho2002/autoplantao/actions/workflows/build.yml)
[![Licença: GPL-3.0](https://img.shields.io/badge/licen%C3%A7a-GPL--3.0-blue.svg)](LICENSE)

App desktop (Windows, Linux e macOS) que acompanha grupos do WhatsApp, entende ofertas de plantão médico com regras + IA local e responde "Eu pego" quando a oferta bate com os objetivos do médico.

> Este é o README técnico, para quem desenvolve. Para baixar o app e entender como ele funciona para quem usa, veja o site: **https://saviogodinho2002.github.io/autoplantao/**

## Sumário

- [Como funciona (visão geral)](#como-funciona-visão-geral)
- [Velocidades e modos](#velocidades-e-modos)
- [Arquitetura](#arquitetura)
- [IA local](#ia-local)
- [Dados e privacidade](#dados-e-privacidade)
- [Segurança da API local](#segurança-da-api-local)
- [Desenvolvimento](#desenvolvimento)
- [Empacotamento e CI](#empacotamento-e-ci)
- [Estrutura de pastas](#estrutura-de-pastas)
- [Licença](#licença)

## Como funciona (visão geral)

```mermaid
flowchart LR
    WA["WhatsApp<br/>grupo monitorado"] --> PRE["Pré-filtro<br/>prefilter.mjs"]
    PRE --> SPLIT["Separa várias ofertas<br/>split.mjs"]
    SPLIT --> EXT["Extração<br/>regras + IA"]
    EXT --> MERGE["Combinação<br/>merge.mjs"]
    MERGE --> MATCH["Objetivos<br/>match.mjs"]
    MATCH --> DEC{"Decisão<br/>pipeline.mjs"}
    DEC -->|responder| REPLY["Resposta citando<br/>a mensagem"]
    DEC -->|avisar| NOTIFY["Aviso + agenda"]
    DEC -->|ignorar| DROP["Descartada ou<br/>gravada como incompatível"]
    REPLY --> AGENDA["Agenda"]
    NOTIFY --> AGENDA
```

Regra central: **a IA só extrai dados da mensagem; quem decide é código determinístico** (`server/src/pipeline/match.mjs`). Sem modelo baixado, as regras de texto funcionam sozinhas. Todo o fluxo roda em `server/src/pipeline/`.

1. **Entrada** (`server/src/whatsapp/manager.mjs`, `pickGroupMessage`). Só passa mensagem de grupo (`@g.us`) marcado como monitorado, que não seja minha, não seja resposta/citação de outra mensagem e tenha texto. O manager guarda a mensagem crua (`wa_raw`) para citá-la depois.
2. **Pré-filtro** (`prefilter.mjs`). Descarta conversa óbvia antes de gastar IA. Rejeita respostas curtas ("eu pego", "quero"), perguntas ("alguém sabe", "quanto paga"), pedidos ("procuro plantão") e vagas encerradas ("preenchida", "cancelada"). Aceita se o texto tem 15+ caracteres e a palavra "plant", ou se casa com pelo menos 2 sinais (vaga, cobertura, escala, R$, horário, data, diurno/noturno, UTI, PS, hospital, UPA etc.).
3. **Separação** (`split.mjs`, `splitOffers`). Se 2 ou mais linhas têm data própria (dd/mm, "dia 12", dia da semana, hoje/amanhã), cada uma vira um bloco, com o cabeçalho antes da primeira data e as linhas sem data que a seguem. Linhas como "pagamento dia 30" não contam como data de plantão.
4. **Extração por regras** (`regexExtract.mjs`, `dates.mjs`, `normalize.mjs`). Texto normalizado (minúsculas, sem acento) vira data (`resolveDate`: "hoje", "amanhã", dia da semana, dd/mm), horário de início e fim, duração (6/8/12/24/36/48 h), `SD`/`SN` (07:00–19:00 e 19:00–07:00), valor (R$, "reais", "valor:", "10mil"/"10k"; total ou por hora), local (hospital/HU/UPA/clínica) e setor (UTI, PS, UPA, SAMU etc.). `dates.mjs` concentra a leitura de datas e horas em PT-BR.
5. **Extração por IA** (`server/src/ai/engine.mjs`). Quando há modelo carregado, o mesmo bloco vai para o LLM local, que devolve JSON no formato `Extraction` (veja [IA local](#ia-local)).
6. **Combinação** (`merge.mjs`, `mergeExtractions`). Modelo pequeno erra número, data e hora; regra acerta quando acha. Então data, início, fim, duração e valor vêm das regras quando elas os encontram, e local, cidade, setor e especialidade vêm da IA, mas só se o texto sustenta o que ela disse (`grounded`); o que não tem indício no texto vira `null`. Um valor da IA só vale se o número aparece na mensagem. **Oferta clara pelas regras** (passou no pré-filtro, tem palavra de oferta como plantão/vaga/cobertura/SD/SN/escala e tem data, horário ou valor) **prevalece sobre a IA dizer "não é proposta"** (`clearOffer`).
7. **Objetivos** (`match.mjs`, `matchObjective`/`matchAll`). Cada objetivo ligado é avaliado por regras puras: data já passada reprova; grupos; dias da semana; janela de horário (inclusive virando a noite); valor mínimo, total ou por hora (converte pela duração); termos de local e de setor. Dado ausente reprova só se o objetivo tem `requireAll`; senão passa com a razão "... não informado". O primeiro objetivo que bate é o vencedor. Cada checagem gera uma razão em português, gravada na proposta.
8. **Decisão** (`pipeline.mjs`, `process`). Com vários blocos, o primeiro que bate vence (pulando bloco de dia já ocupado, se houver outro livre) e as razões ganham o prefixo "item N: ". Para responder sozinho, o app precisa estar ativo, no modo `auto` e com um objetivo vencedor, e ainda passar por três travas: **duplicidade** (mesmo texto já respondido, ou em espera de resposta, nos últimos 30 minutos, inclusive em outro grupo), **conflito de agenda** (já existe plantão respondido, ou em resposta, no mesmo dia, mesmo sem horário na oferta; ou sobrepõe o horário de um do dia anterior ou seguinte) e **limite por hora** (`maxPerHour`). A proposta é gravada com status `pendente` (bateu), `incompativel`, `respondida` ou `falhou`.
9. **Resposta** (`pipeline.mjs`, `sendReply`; envio em `whatsapp/`). Espera `delayMs`, envia o texto citando a mensagem original e marca `respondida`. Se a oferta pede contato no privado (`pipeline/contact.mjs`: "chama no pv", "privado", "inbox" ou um número com DDD perto de "manda mensagem", "contato", "whats" etc., ou um link `wa.me`) e `privado` está ligado, manda direto para a pessoa (quem postou, ou o número, resolvido com `onWhatsApp` com e sem o nono dígito): "Eu pego o plantão de 22/12, 19:00–07:00, Hospital X (PS), divulgado no grupo Y." Número sem WhatsApp cai na resposta no grupo. No modo `notify` (ou com o app pausado, conflito ou limite), a proposta fica `pendente` e a interface avisa (notificação do sistema) para o médico tocar em "Eu pego" (`POST /api/proposals/:id/take`).
10. **Verdict e importação** (`verdict.mjs`, `whatsappExport.mjs`). `buildVerdict` traduz o resultado em frase simples ("Responderia ... na hora", "a data já passou") para a tela de teste (`POST /api/ai/test`). `parseExport` lê a conversa exportada do WhatsApp (.txt Android e iPhone) para `POST /api/ai/import`, que mostra o que o app faria sem gravar nem enviar nada.

As mensagens passam por uma fila serial (`handle`): uma por vez, para a IA não disputar CPU.

## Velocidades e modos

Configurações gravadas na tabela `settings` (`server/src/db.mjs`, `DEFAULT_SETTINGS`), editadas por `PUT /api/settings`.

| Setting | Valores | Padrão | O que faz |
|---|---|---|---|
| `speed` | `relampago`, `rapido`, `cuidadoso` | `rapido` | Quando a IA entra antes da resposta (tabela abaixo) |
| `turbo` | `true`/`false` | `false` | Todos os núcleos, modelo travado na memória, lote maior; recarrega o modelo ao mudar |
| `mode` | `auto`, `notify` | `auto` | `auto` responde sozinho; `notify` só marca a proposta e avisa |
| `active` | `true`/`false` | `false` | `false` = pausado. Ligar exige o setup completo (veja [Segurança](#segurança-da-api-local)) |
| `maxPerHour` | inteiro >= 0 | `6` | Máximo de respostas automáticas na última hora (0 = sem limite) |
| `delayMs` | ms | `0` | Espera antes de enviar a resposta |
| `reply` | texto | `Eu pego` | Texto enviado. Variáveis: `{data}` (DD/MM), `{horario}` (HH:MM–HH:MM), `{local}`; sem valor, a variável some |
| `model` | id do catálogo | `qwen3.5-0.8b` | IA ativa |

Comportamento de `speed` em `process` (`pipeline.mjs`):

| `speed` | Antes de responder | Depois de responder |
|---|---|---|
| `relampago` | Só regras (a IA não é chamada) | A IA reavalia o bloco vencedor (`reviewWithAi`). Se achar que não é oferta, ou se o objetivo deixa de bater, a proposta ganha a razão "conferência da IA: ..." e a interface avisa. Nada é reenviado nem desfeito |
| `rapido` | Se as regras já têm data, início e valor e o objetivo bate sem nenhum "não informado" (`fastDecision`, mensagem de um bloco só), responde só com regras. Senão, usa a IA como no cuidadoso | Quando respondeu só com regras, a IA refina a extração gravada (`source` vira `ia`), sem reenviar |
| `cuidadoso` | Sempre IA + regras mescladas, antes de gravar e responder | Nada |

Se a IA não estiver pronta (sem modelo, carregando ou com erro), qualquer velocidade cai nas regras (`source: "regex"`). Quando as regras já trouxeram data, início e valor, a IA recebe o esquema curto (só `eh_proposta`, local, cidade, setor, especialidade).

Detalhes de contrato (tipos, status, SSE): [`docs/api.md`](docs/api.md).

## Arquitetura

```mermaid
flowchart TB
    subgraph Tauri["Shell Tauri v2 (Rust) - src-tauri/src/lib.rs"]
        WV["Webview<br/>window.__AUTOPLANTAO__ = apiBase + token"]
        TRAY["Bandeja"]
    end
    subgraph UI["Interface - src/ (React + TypeScript + Vite)"]
        APP["Páginas e componentes"]
    end
    subgraph SRV["Servidor local - server/ (Node 22, sidecar)"]
        API["Fastify 5<br/>/api + SSE"]
        PIPE["pipeline/"]
        AI["ai/ node-llama-cpp"]
        WAM["whatsapp/ libzapitu-rf"]
        DB[("SQLite")]
    end
    Tauri -- "spawn + PORT + AUTOPLANTAO_TOKEN" --> SRV
    WV --- APP
    APP -- "fetch + Bearer / EventSource" --> API
    API --> PIPE
    PIPE --> AI
    WAM --> PIPE
    PIPE --> DB
    WAM <--> WHATS["WhatsApp"]
```

### Shell Tauri v2 (Rust) — `src-tauri/src/lib.rs`

- Inicia o servidor Node empacotado como sidecar (`binaries/node`, configurado em `src-tauri/tauri.conf.json`), com `server/src/main.mjs` vindo dos recursos do app.
- Porta livre em `127.0.0.1` (ou a de `AUTOPLANTAO_PORT`) e token aleatório por sessão (24 bytes em hexadecimal). Os dois são injetados na webview em `window.__AUTOPLANTAO__` (`apiBase` e `token`) e passados ao servidor por `PORT`, `HOST=127.0.0.1`, `DATA_DIR` e `AUTOPLANTAO_TOKEN`.
- Bandeja do sistema com "Abrir AutoPlantão", "Ativar/pausar" (emite o evento `tray-toggle-active` que a interface trata em `src/live.tsx`) e "Sair". Clique esquerdo no ícone abre a janela.
- Inicia com o computador (`tauri-plugin-autostart`, com `--hidden`): ligado por padrão na primeira execução (marcado por `autostart-default` na pasta de dados) e desligável em Objetivos. Aberto assim, sobe sem janela, só no ícone da bandeja.
- Instância única (`tauri-plugin-single-instance`): abrir de novo só traz a janela existente.
- Fechar a janela só a esconde; na primeira vez mostra uma notificação avisando que o app continua rodando (marcada por `tray-hint-shown` na pasta de dados). Sair de vez é pelo menu da bandeja.
- Encerramento limpo: `POST /api/shutdown` com o token, depois espera até 5 s o sidecar terminar; se não terminar, mata o processo.
- Saída do servidor (stdout/stderr) gravada em `server.log` na pasta de dados.
- Plugins: shell, notification, autostart, single-instance.
- No Linux define `WEBKIT_DISABLE_DMABUF_RENDERER=1` (se ainda não definido) para evitar tela branca em NVIDIA/Wayland.

### Servidor local — `server/`

Node 22, Fastify 5, better-sqlite3, `libzapitu-rf` (fork do Baileys para a conexão com o WhatsApp), node-llama-cpp.

| Caminho | Papel |
|---|---|
| `src/main.mjs` | Entrada: abre o banco, cria engine, pipeline e manager, sobe a API e trata SIGTERM/SIGINT |
| `src/server.mjs` | Rotas `/api`, autenticação, CORS, SSE |
| `src/config.mjs` | Variáveis de ambiente |
| `src/db.mjs` | Esquema SQLite e repositórios (`settings`, `objectives`, `groups`, `proposals`, `bench`) |
| `src/events.mjs` | Barramento interno que alimenta o SSE |
| `src/whatsapp/` | `manager.mjs` (conexão, grupos, filtro de mensagens, envio), `session.mjs` (sessão da lib), `sessionRules.mjs` (decisões da sessão sem a lib, para testar), `authState.mjs` (credenciais em disco), `messageText.mjs` |
| `src/pipeline/` | Fluxo da mensagem, descrito acima |
| `src/ai/` | `engine.mjs` (carga, download, extração), `models.mjs` (catálogo), `bench.mjs` (medição), `mensagens-teste.json` (43 mensagens) |

Eventos SSE em `GET /api/events`: `status` (WhatsApp, IA, settings, setup), `proposal` (proposta nova ou alterada) e `groups` (lista de grupos). Há um `keep-alive` a cada 25 s.

### Interface — `src/`

React 19 + TypeScript + Vite.

- `api.ts`: `fetch` com `Authorization: Bearer` (token vindo de `window.__AUTOPLANTAO__`), `subscribeEvents` (EventSource com `?token=` e reconexão após 3 s).
- `live.tsx`: estado ao vivo (status, configurações, propostas) alimentado pelo SSE.
- `App.tsx`: abas por hash na URL, com chips de estado do WhatsApp e da IA.
- Páginas (`src/pages/`): `Agenda` (propostas por dia), `Objetivos`, `WhatsApp` (conexão por QR e grupos), `IA` (modelos, velocidade, medição, teste e importação) e `BoasVindas` (assistente de primeiro acesso).
- Componentes (`src/components/`): `Calendar`, `ProposalCard`, `ObjectiveForm`, `GroupPicker`, `SpeedPicker`, `SetupChecklist`, `WhatsAppConnect`, `Verdict` e outros. `notify.ts` dispara as notificações; `autostart.ts` liga a inicialização com o sistema.

## IA local

Catálogo em `server/src/ai/models.mjs` (modelos GGUF quantizados em Q4_K_M, baixados por URI `hf:`, isto é, do Hugging Face):

| Rótulo no app | Modelo | Arquivo | Licença | Observação |
|---|---|---|---|---|
| Mais rápido | LFM2.5 350M (`lfm2.5-350m`) | 229 MB | LFM Open License | Leve; erra um pouco mais em mensagem confusa |
| **Recomendado** | Qwen3.5 0.8B (`qwen3.5-0.8b`) | 508 MB | Apache 2.0 | Padrão do catálogo (`recommended`) |
| Mais preciso | Qwen3.5 2B (`qwen3.5-2b`) | 1,2 GB | Apache 2.0 | Entende melhor mensagem bagunçada, mais lento |

- **`fits`**: o modelo cabe se `ramMB` (arquivo × 1,2 + 400 MB, arredondado a 100) for no máximo 60% da memória total (`GET /api/ai/system`).
- **`recommendedHere`** (`pickRecommended`): com medições (`model_bench`), entre os baixados e medidos com acerto >= 90% e média <= 2 s, vale o de maior acerto (empate: o mais rápido); senão, o medido mais rápido com acerto >= 90%. Sem medições, o `recommended` do catálogo se couber; senão, o maior que couber com até 800 MB.
- **Onde ficam**: `MODELS_DIR` (padrão `<DATA_DIR>/models`), um arquivo `${id}.gguf` por modelo. O download roda no servidor (`POST /api/ai/download`), com progresso pelo SSE `status`; `DELETE /api/ai/models/:id` apaga o arquivo e a medição.

Como o `engine.mjs` roda o modelo:

- node-llama-cpp carregado por import dinâmico: se falhar, o servidor sobe do mesmo jeito e valem só as regras.
- Backend `gpu: "auto"` (GPU se houver; o backend usado aparece em `status.ai.backend`). Contexto de 4096 tokens. No Linux e no Windows o app empacotado leva só os binários de CPU e Vulkan (os de CUDA saem em `prepare-sidecar.mjs`: no Linux dependem de bibliotecas que o sistema não tem, no Windows pesam centenas de MB); no macOS usa Metal.
- Threads (só em CPU): metade dos núcleos, no máximo 4; `AI_THREADS` sobrescreve. Com `turbo`: todos os núcleos, `useMlock` e `batchSize` 1024.
- Saída restrita por gramática JSON (`EXTRACTION_SCHEMA`), temperatura 0, até 400 tokens. **Esquema completo** (13 campos) ou **curto** (`SHORT_SCHEMA`: `eh_proposta`, local, cidade, setor, especialidade), usado quando as regras já acharam data, início e valor. Cada esquema tem seu prompt de sistema.
- **Parada antecipada**: se o JSON começa com `"eh_proposta": false`, a geração é abortada.
- **Reaproveitamento do prompt**: uma sequência e uma sessão só; antes de cada extração o histórico volta ao prompt de sistema, e o node-llama-cpp reaproveita o prefixo já avaliado.
- Aquecimento com uma mensagem descartável ao carregar; extrações em fila (uma por vez); Qwen com `thoughts: "discourage"` para o JSON não cair dentro do "pensamento".
- A saída passa por `cleanExtraction` (hora HH:MM, data válida, números sãos) e depois por `mergeExtractions`.

Medição (CPU arm64, Docker, 4 threads, 43 mensagens de `server/src/ai/mensagens-teste.json`; acerto = mensagens com todos os campos esperados certos):

| Modelo | Tamanho | Tempo médio por mensagem | Acerto |
|---|---|---|---|
| Mais rápido: LFM2.5 350M | 229 MB | ~0,5 s | 43/43 |
| Recomendado: Qwen3.5 0.8B | 508 MB | ~1,1 s | 43/43 |
| Mais preciso: Qwen3.5 2B | 1,2 GB | ~2,3 s | 43/43 |

LFM2.5 1.2B, LFM2 1.2B Extract, LFM2.5 2.6B, Qwen3.5 4B e Gemma 4 E2B foram testados e ficaram de fora: mais lentos sem ganho de acerto, ou JSON inválido com node-llama-cpp 3.22.4.

Como medir:

```bash
cd server
npm run eval -- --model qwen3.5-0.8b   # acerto por campo e lista de erros (exige o modelo já baixado)
npm run bench -- --model qwen3.5-0.8b  # tempo de carga e de extração; baixa o modelo se faltar
```

Sem `--model`, os scripts usam o modelo ativo do banco em `DATA_DIR` (ou `qwen3.5-2b` se não houver banco). Na interface, o botão de medição da aba IA chama `POST /api/ai/bench` (202; progresso em `status.ai.bench`) e grava o resultado em `model_bench`.

## Dados e privacidade

Tudo fica na pasta de dados do app:

| Sistema | Pasta |
|---|---|
| Linux | `~/.local/share/com.autoplantao.app` |
| macOS | `~/Library/Application Support/com.autoplantao.app` |
| Windows | `%APPDATA%\com.autoplantao.app` |
| Desenvolvimento | `DATA_DIR` (padrão `server/data`) |

Conteúdo:

- `whatsapp/`: credenciais da sessão do WhatsApp (`WA_AUTH_DIR`, padrão `<DATA_DIR>/whatsapp`).
- `autoplantao.db`: SQLite com as tabelas `settings`, `objectives`, `groups`, `proposals` e `model_bench`.
- `models/`: modelos de IA (`.gguf`).
- `server.log`: log do servidor (escrito pelo shell Tauri).

Nada sai da máquina além da conexão com o WhatsApp e do download dos modelos (Hugging Face, via URI `hf:` do node-llama-cpp). A IA roda localmente; as mensagens não são enviadas a nenhum serviço.

## Segurança da API local

- O servidor escuta em `127.0.0.1` (`HOST` padrão).
- Com `AUTOPLANTAO_TOKEN` definido, toda rota `/api` exige `Authorization: Bearer <token>` (401 sem ele). O SSE (`/api/events`) também aceita `?token=`, porque `EventSource` não envia cabeçalhos. No app desktop o token é aleatório a cada execução.
- CORS por origem: requisição com `Origin` fora da lista recebe 403 (a lista é fixa para o app Tauri e o front de dev; `CORS_ORIGINS` acrescenta outras). Sem `Origin` (curl, app nativo) passa. Assim um site aberto no navegador não consegue mandar mensagem nem deslogar o WhatsApp.
- `POST /api/dev/simulate` só existe com `AUTOPLANTAO_DEV=1`.
- Setup obrigatório: `PUT /api/settings` com `active: true` devolve **409** com `{ error, missing }` enquanto faltar conectar o WhatsApp, escolher grupos ou criar um objetivo ligado (`missing` lista `whatsapp`, `groups` e/ou `objective`). A IA não é exigida.

Resumo das rotas principais (contrato completo, com tipos e erros, em [`docs/api.md`](docs/api.md)):

| Método | Rota | Para quê |
|---|---|---|
| GET | `/api/status` | WhatsApp, IA, settings e `setup` |
| GET | `/api/events` | SSE (`status`, `proposal`, `groups`) |
| POST | `/api/whatsapp/connect` | Inicia a conexão (QR chega por SSE) |
| POST | `/api/whatsapp/logout` | Desconecta o WhatsApp |
| GET | `/api/groups` | Lista de grupos |
| POST | `/api/groups/refresh` | Atualiza grupos pelo WhatsApp |
| PUT | `/api/groups/monitor` | Marca vários grupos como monitorados |
| PUT | `/api/groups/:jid` | Marca um grupo |
| GET, POST | `/api/objectives` | Lista e cria objetivos |
| PUT, DELETE | `/api/objectives/:id` | Edita e apaga um objetivo |
| GET | `/api/proposals` | Propostas (`from`, `to`, `limit`) |
| POST | `/api/proposals/:id/take` | Responde agora ("Eu pego") |
| GET, PUT | `/api/settings` | Lê e altera as configurações |
| GET | `/api/ai/system`, `/api/ai/models` | Máquina e catálogo de modelos |
| POST | `/api/ai/download` | Baixa e ativa um modelo |
| DELETE | `/api/ai/models/:id` | Apaga um modelo |
| POST | `/api/ai/bench` | Mede o modelo ativo |
| POST | `/api/ai/test` | Testa uma mensagem sem gravar nem enviar |
| POST | `/api/ai/import` | Analisa uma conversa exportada do WhatsApp |
| POST | `/api/dev/simulate` | Simula mensagem de grupo (só com `AUTOPLANTAO_DEV=1`) |
| POST | `/api/shutdown` | Encerra o servidor (usado pelo shell) |

## Desenvolvimento

### Requisitos

- Node 22.
- Para o app desktop: Rust e as dependências do sistema, instaladas por `./scripts/setup-dev.sh` (Ubuntu/Debian e derivados, Arch e derivados, Fedora, macOS).
- No Windows: Rust com toolchain MSVC (`rustup`), Visual Studio Build Tools com "Desktop development with C++" e WebView2 (já vem no Windows 10/11). O `setup-dev.sh` não roda no Windows; instale esses itens à mão e use os mesmos comandos `npm`. Em `server/`, instale com `npm ci --ignore-scripts`: o npm roda `node-gyp rebuild` no better-sqlite3 mesmo havendo binário pronto, e o node-gyp que vem no npm 10 não reconhece o Visual Studio 2026.

### Sem Docker

```bash
npm install && (cd server && npm install)
(cd server && npm run dev)   # API em http://127.0.0.1:8787
npm run dev                  # UI em http://localhost:1420, com proxy de /api para a API
```

Para simular mensagens sem WhatsApp: `AUTOPLANTAO_DEV=1 npm run dev` dentro de `server/`.

### Com Docker

```bash
cp .env.example .env
docker compose up
```

O `docker-compose.yml` tem dois serviços: `web` (Vite na porta 1420, `/api` vai por proxy ao serviço `server`) e `server` (API na 8787, só na rede interna, com `AUTOPLANTAO_DEV=1`). **Nenhuma porta é publicada.** Para abrir em http://localhost:1420, crie um `docker-compose.override.yml` (ignorado pelo git):

```yaml
services:
  web:
    ports: ["127.0.0.1:1420:1420"]
    environment:
      HMR_CLIENT_PORT: "1420"
```

Os dados (login do WhatsApp, banco, modelos) ficam no volume `server_data`. Com `AUTOPLANTAO_DEV=1` (já ligado no compose), `POST /api/dev/simulate` injeta uma mensagem como se viesse de um grupo, sem enviar nada ao WhatsApp:

```bash
curl -X POST http://127.0.0.1:8787/api/dev/simulate -H "content-type: application/json" \
  -d '{"text":"Plantão UTI sábado 19h às 7h R$ 1500 Hospital Santa Casa"}'
```

(No compose a API não é publicada; rode o `curl` dentro do contêiner `server`, ou publique a 8787 no override. Se `AUTOPLANTAO_TOKEN` estiver definido, acrescente `-H "Authorization: Bearer <token>"`.)

### Variáveis de ambiente

Servidor (`server/src/config.mjs`, `.env.example`):

| Variável | Padrão | Para quê |
|---|---|---|
| `PORT` | `8787` | Porta da API |
| `HOST` | `127.0.0.1` | Endereço de escuta (o compose usa `0.0.0.0`) |
| `DATA_DIR` | `server/data` | Pasta de dados |
| `MODELS_DIR` | `<DATA_DIR>/models` | Pasta dos modelos |
| `WA_AUTH_DIR` | `<DATA_DIR>/whatsapp` | Credenciais do WhatsApp |
| `LOG_LEVEL` | `warn` | Nível do log (pino) |
| `AI_THREADS` | metade dos núcleos, máx. 4 | Threads da IA em CPU |
| `AUTOPLANTAO_TOKEN` | vazio | Token Bearer da API (sem ele não há autenticação) |
| `AUTOPLANTAO_DEV` | vazio | `1` libera `/api/dev/simulate` |
| `CORS_ORIGINS` | vazio | Origens extras liberadas, separadas por vírgula |

Shell Tauri: `AUTOPLANTAO_PORT` fixa a porta do servidor (senão é uma porta livre). Vite (`vite.config.ts`): `API_PROXY` (destino do proxy `/api`, padrão `http://127.0.0.1:8787`), `AUTOPLANTAO_TOKEN` (o proxy injeta o cabeçalho), `VITE_HOST`, `HMR_CLIENT_PORT`, `VITE_POLLING` e `TAURI_DEV_HOST`.

### App desktop

```bash
./scripts/setup-dev.sh   # uma vez
npm run tauri dev
```

### Testes

```bash
cd server && npm test    # node:test
npx tsc --noEmit         # tipos do front, na raiz
```

`server/test/` tem 13 arquivos: `dates`, `prefilter`, `split`, `regexExtract`, `merge`, `match`, `pipeline`, `whatsappExport`, `models`, `db`, `manager`, `server` e `fixtures`. Cobrem leitura de datas e horários, pré-filtro, divisão de ofertas, extração por regras, combinação, comparação com objetivos, o fluxo do pipeline, a leitura de conversa exportada, o catálogo de modelos, o banco, o filtro de mensagens do manager, as rotas da API e as mensagens de teste.

## Empacotamento e CI

```bash
npm run build:linux   # Docker: gera .deb, .rpm e AppImage em dist-linux/bundle/
```

- `scripts/build-linux.sh`: constrói a imagem de `packaging/docker/Dockerfile.build-linux` e roda `tauri build` dentro dela (deb/rpm e depois o AppImage à parte).
- `scripts/prepare-sidecar.mjs` (chamado por `beforeBuildCommand` em `src-tauri/tauri.conf.json`): baixa o Node 22 oficial do alvo (`bin/node` do `.tar.gz`, ou o `node.exe` no Windows; confere o SHA-256), copia `server/src`, instala só as dependências de produção (`npm ci --omit=dev --ignore-scripts`: os scripts de instalação dessa árvore não fazem nada útil, e o `node-gyp rebuild` implícito do better-sqlite3 exigiria Visual Studio no Windows) e remove os binários nativos musl e, no Linux e no Windows, os de CUDA do node-llama-cpp.
- `src-tauri/tauri.conf.json` › `bundle.windows`: instalador NSIS por usuário (sem admin) em português; `bundleVCRuntime: true` põe as DLLs do Visual C++ (`vcruntime140.dll`, `vcruntime140_1.dll`, `msvcp140.dll`) ao lado do app, porque as DLLs do node-llama-cpp importam essas bibliotecas e o PC pode não ter o Redistributable. O sidecar sobe sem janela de console (o plugin shell usa `CREATE_NO_WINDOW`).
- `packaging/`: `arch/PKGBUILD` (empacota o `.deb` do release), `linux/autoplantao.desktop` e `docker/Dockerfile.build-linux`.

Workflows em `.github/workflows/`:

- `build.yml` (manual ou tag `v*`): `test` (testes do servidor e `npm run build` do front) → `bundle` (Linux x86_64 e aarch64 com deb/rpm/AppImage, macOS aarch64 com dmg, Windows x86_64 com instalador NSIS `.exe`) → `release` (só em tag `v*`, cria o release como rascunho com os artefatos). O job `bench-mac` roda só em execução manual e roda `npm run bench` com `qwen3.5-0.8b` no macOS.
- `pages.yml`: publica `site/` no GitHub Pages quando algo em `site/` muda em `main`.

Instaladores (baixe em [Releases](https://github.com/saviogodinho2002/autoplantao/releases)):

| Sistema | Pacote |
|---|---|
| Windows 10/11 (64 bits) | `.exe` (instalador NSIS, instala só para o usuário, sem admin). Não assinado: se o SmartScreen avisar, clique em Mais informações › Executar assim mesmo |
| Ubuntu, Debian e derivados | `.deb` |
| Fedora | `.rpm` |
| Qualquer distro Linux | `.AppImage` |
| Arch e derivados | `PKGBUILD` em `packaging/arch/` (veja o `README.md` da pasta) |
| macOS (Apple Silicon) | `.dmg`, não assinado: clique com o botão direito no app › Abrir |

## Estrutura de pastas

```
.
├── src/                  # Interface React + TypeScript
│   ├── pages/            # Agenda, Objetivos, WhatsApp, IA, BoasVindas
│   └── components/       # Calendar, ProposalCard, ObjectiveForm, ...
├── src-tauri/            # Shell Tauri v2 (Rust): lib.rs, tauri.conf.json, ícones
├── server/               # API local (Node 22)
│   ├── src/              # main, server, db, config, events
│   │   ├── pipeline/     # prefilter, split, regexExtract, dates, merge, match, verdict, ...
│   │   ├── whatsapp/     # manager, session, authState, ...
│   │   └── ai/           # engine, models, bench, mensagens-teste.json
│   ├── scripts/          # eval.mjs e bench.mjs
│   └── test/             # testes node:test
├── scripts/              # setup-dev.sh, prepare-sidecar.mjs, build-linux.sh
├── packaging/            # arch, linux (.desktop), docker (build Linux)
├── docs/api.md           # Contrato da API local
├── site/                 # Página para médicos (GitHub Pages)
├── .github/workflows/    # build.yml, pages.yml
└── docker-compose.yml    # Ambiente de desenvolvimento
```

## Licença

GPL-3.0-or-later ([LICENSE](LICENSE)). A conexão com o WhatsApp usa `libsignal-node` (GPL-3.0), o que leva o projeto inteiro à mesma licença.

Os modelos de IA têm licenças próprias (Qwen3.5: Apache 2.0; LFM2.5: LFM Open License) e são baixados pelo app, não distribuídos neste repositório.

Aviso: projeto não afiliado ao WhatsApp nem à Meta. O WhatsApp não oferece API oficial para contas pessoais e pode restringir contas com automação excessiva. Por isso o app tem limite de respostas por hora e só age nos grupos que você marca.
