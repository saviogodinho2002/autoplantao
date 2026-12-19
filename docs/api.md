# Contrato da API local (`server/`, porta 8787, prefixo `/api`)

JSON em tudo. Datas `YYYY-MM-DD`, horas `HH:MM` (24h), instantes ISO 8601.

## Tipos

```ts
type Settings = {
  active: boolean;          // false = pausado (não responde nada). Padrão false.
  mode: "auto" | "notify";  // auto = responde sozinho; notify = só marca e avisa. Padrão "auto".
  reply: string;            // texto enviado. Padrão "Eu pego". Variáveis: {data} (DD/MM), {horario} (HH:MM–HH:MM), {local}; sem valor vira vazio.
  delayMs: number;          // espera antes de responder. Padrão 0.
  model: string;            // id da IA escolhida (catálogo de 3: "lfm2.5-350m", "qwen3.5-0.8b", "qwen3.5-2b"). Padrão "qwen3.5-0.8b"; id gravado que saiu do catálogo volta pro padrão.
  speed: "relampago" | "rapido" | "cuidadoso"; // relampago = responde só com as regras e a IA confere depois (razão "conferência da IA: ..."); rapido = responde pelas regras se já têm data+início+valor e a IA refina depois; cuidadoso = IA antes de gravar e responder. Padrão "rapido". (Substitui o antigo fastPath: fastPath=false gravado vira "cuidadoso"; PUT com fastPath é ignorado.)
  turbo: boolean;           // usa todos os núcleos, trava o modelo na memória e lote maior; recarrega o modelo ao mudar. Padrão false.
  onboarded: boolean;       // assistente de início já foi feito. Padrão false; sem a chave gravada vira true se já existe objetivo ou grupo monitorado (quem já usa o app não vê o assistente).
  privado: boolean;         // responde no privado quando a oferta pedir ("chama no pv" ou número para contato). Padrão true.
  maxPerHour: number;       // inteiro >= 0: máximo de respostas automáticas na última hora (0 = sem limite). Padrão 6.
};

type Objective = {
  id: number;
  name: string;
  enabled: boolean;
  weekdays: number[];       // 0=domingo..6=sábado; [] = qualquer dia
  startTime: string | null; // janela aceita; plantão deve caber nela (vira a noite se fim < início)
  endTime: string | null;
  minValue: number | null;  // R$
  valueType: "total" | "hora";
  places: string[];         // termos de local/hospital/cidade; [] = qualquer
  sectors: string[];        // termos de setor/especialidade (UTI, PS…); [] = qualquer
  groups: string[];         // jids de grupo; [] = todos os monitorados
  requireAll: boolean;      // true = dado não identificado reprova; false = passa
};

type Extraction = {
  eh_proposta: boolean;
  confianca: number;        // 0..1
  data: string | null;
  inicio: string | null;
  fim: string | null;
  duracao_h: number | null;
  valor: number | null;
  valor_tipo: "total" | "hora" | null;
  local: string | null;
  cidade: string | null;
  setor: string | null;
  especialidade: string | null;
  obs: string | null;
};

type Proposal = {
  id: number;
  receivedAt: string;
  groupJid: string;
  groupName: string;
  sender: string;
  text: string;
  extraction: Extraction;
  source: "ia" | "regex";
  date: string | null;              // extraction.data (dia do plantão)
  status: "incompativel" | "pendente" | "respondida" | "falhou";
  objectiveId: number | null;       // objetivo que bateu
  reasons: string[];                // por que bateu / não bateu (PT-BR)
  repliedAt: string | null;
};

type Group = { jid: string; name: string; monitored: boolean };

// Estado de configuração (vem em Status.setup). A IA não entra em `missing`: sem ela valem só as regras de texto.
type Setup = {
  whatsapp: boolean;        // WhatsApp conectado
  groups: number;           // grupos monitorados
  objectives: number;       // objetivos ligados (enabled)
  ai: "ready" | "downloading" | "absent"; // "ready" = modelo pronto; "downloading" = baixando; senão "absent" (inclui carregando e erro)
  missing: ("whatsapp" | "groups" | "objective")[]; // o que falta, nessa ordem
  ready: boolean;           // missing vazio
};

// Resposta de POST /api/ai/test em `verdict`: só objetivos ligados; ignora limite por hora e conflito de agenda.
type Verdict = {
  wouldReply: boolean;      // true só em kind "reply"
  kind: "reply" | "notify" | "no";
  text: string;             // frase pronta pra mostrar (ex.: "Não responderia: o valor está abaixo do seu mínimo.")
  reasons: string[];        // razões do objetivo vencedor, ou do que chegou mais perto
};

type Status = {
  whatsapp: {
    state: "disconnected" | "connecting" | "qr" | "connected";
    qr: string | null /* data URL PNG */;
    me: string | null;
    loggedOut: boolean;     // true = deslogado pelo celular (state "disconnected", login apagado); connect() e logout() limpam
    qrExpired: boolean;     // true = a sessão parou depois de esgotar os QRs sem conectar (state "disconnected"); connect() limpa
  };
  ai: {
    model: string;
    state: "absent" | "downloading" | "loading" | "ready" | "error";
    progress: number | null /* 0..1 */;
    error: string | null;
    backend: "metal" | "vulkan" | "cuda" | "cpu" | null; // null = modelo ainda não carregado
    avgMs: number | null;   // média das últimas 20 extrações; null sem dados
    turbo: boolean;         // modo turbo em uso (settings.turbo já aplicado ao motor)
    bench: { done: number; total: number } | null; // progresso da medição de velocidade (POST /api/ai/bench); null = não está medindo
  };
  settings: Settings;
  setup: Setup;
  dev: boolean;             // true com AUTOPLANTAO_DEV=1 (rotas /api/dev/* ligadas)
};

type AiBench = { avgMs: number; p90Ms: number; ok: number; total: number; accuracy: number /* 0..1, mensagens 100% certas */; backend: string | null; turbo: boolean; measuredAt: string };

type AiModel = {
  id: string;
  friendly: string;         // nome pro médico ("Mais rápido", "Recomendado", "Mais preciso")
  label: string;            // nome técnico
  profile: string;          // frase curta sem jargão
  sizeMB: number;           // arquivo
  ramMB: number;            // memória aproximada em uso
  license: string;
  uri: string;
  recommended: boolean;     // recomendação fixa do catálogo
  downloaded: boolean;
  fits: boolean;            // ramMB <= 60% da memória do computador
  bench: AiBench | null;    // última medição neste computador
  recommendedHere: boolean; // um só true: melhor escolha pelas medições (acerto >= 90% e média <= 2 s); sem medições, o do catálogo se couber
};

type AiSystem = { ramMB: number; freeRamMB: number; cores: number; backend: "metal" | "vulkan" | "cuda" | "cpu" | null };
```

## Rotas

| Método | Rota | Corpo | Resposta |
|---|---|---|---|
| GET | `/api/status` | – | `Status` |
| GET | `/api/events` | – | SSE: `event: status` (`Status`), `event: proposal` (`Proposal`, nova ou alterada), `event: groups` (`Group[]`) |
| POST | `/api/whatsapp/connect` | – | `{ok:true}` (QR chega por SSE/status) |
| POST | `/api/whatsapp/logout` | – | `{ok:true}` |
| GET | `/api/groups` | – | `Group[]` |
| POST | `/api/groups/refresh` | – | `Group[]` |
| PUT | `/api/groups/monitor` | `{jids:string[], monitored:boolean}` | `Group[]` (lista completa; jids que não existem são ignorados; emite SSE `groups` e `status`). Registrada antes de `/api/groups/:jid` |
| PUT | `/api/groups/:jid` | `{monitored}` | `Group` (jid com `encodeURIComponent`) |
| GET | `/api/objectives` | – | `Objective[]` |
| POST | `/api/objectives` | `Objective` sem id | `Objective` |
| PUT | `/api/objectives/:id` | `Objective` sem id | `Objective` |
| DELETE | `/api/objectives/:id` | – | `{ok:true}` |
| GET | `/api/proposals?from=&to=&limit=` | – | `Proposal[]` (por `date`, ou dia de `receivedAt` se `date` nulo), mais recentes primeiro. `limit` (1..200, senão 400); sem `from`/`to`, devolve as `limit` mais recentes por `receivedAt` |
| POST | `/api/proposals/:id/take` | – | `Proposal` (envia a resposta agora) |
| GET | `/api/settings` | – | `Settings` |
| PUT | `/api/settings` | `Partial<Settings>` | `Settings`. Pedir `active:true` com o app desligado e `status.setup.ready` falso dá 409 `{error:"Falta configurar antes de ligar: conectar o WhatsApp, escolher os grupos, criar um objetivo.", missing:["whatsapp"\|"groups"\|"objective"]}` (só os que faltam) |
| GET | `/api/ai/system` | – | `AiSystem` |
| GET | `/api/ai/models` | – | `AiModel[]` (com `bench`, `fits` e `recommendedHere`) |
| DELETE | `/api/ai/models/:id` | – | `AiModel[]` (apaga o arquivo e a medição; 404 se desconhecido; 409 "Escolha outra IA antes de apagar esta." se é o modelo ativo em `settings.model`) |
| POST | `/api/ai/bench` | – | 202 `{started:true}`. Mede o modelo ativo nas mensagens de teste em segundo plano (progresso em `status.ai.bench`, resultado em `AiModel.bench`). 409 "Baixe uma IA antes de medir." se a IA não está pronta; 409 se já há medição em andamento |
| POST | `/api/ai/download` | `{id}` | `{ok:true}` (progresso por SSE `status`; vira o modelo ativo) |
| POST | `/api/ai/test` | `{text, groupJid?}` | `{prefilter:boolean, extraction:Extraction\|null, source:"ia"\|"regex"\|null, matches:{objectiveId,name,ok,reasons}[], verdict:Verdict}` (não grava nem envia nada; `verdict` considera só objetivos ligados e o `settings.mode`/`active` atuais) |
| POST | `/api/ai/import` | `{text, useAi?, groupJid?}` | `{total, candidates, analyzed, results: {when:string\|null, sender, text, extraction:Extraction, source:"ia"\|"regex", wouldReply:boolean, objective:string\|null, reasons:string[]}[]}`. `text` = conversa exportada do WhatsApp (Android ou iPhone; corpo até 5 MB). Só candidatas (prefiltro) são analisadas: com IA (`useAi` e IA pronta) as 30 mais recentes, só com regras até 500. `now` de cada uma = data da mensagem. Nada é gravado nem enviado |
| POST | `/api/dev/simulate` | `{text, groupJid?, groupName?, sender?}` | `Proposal` gravada ou `null` se ignorada. Só existe com `AUTOPLANTAO_DEV=1` (senão 404). Passa pelo pipeline como mensagem de grupo, mas não envia ao WhatsApp: marca `respondida` e acrescenta a razão "simulação: nada foi enviado" |
| POST | `/api/shutdown` | – | `{ok:true}` (encerra o servidor depois de responder; usado pelo app desktop ao sair) |

Regras do pipeline que aparecem em `Proposal.reasons`: mensagem com várias datas vira um item por linha ("item N: ..."), responde uma vez; data já passada reprova; conflito com plantão já respondido ou limite por hora deixam a proposta `pendente`. No modo `relampago`, depois da resposta a IA confere a oferta; se acha que não é plantão ou o objetivo deixa de bater, a proposta ganha uma razão `"conferência da IA: ..."` (ex.: "conferência da IA: pode não ser uma oferta de plantão") e volta por SSE `proposal`. Nada é reenviado nem desfeito.

Mensagens de erro (`error`) são sempre frases em português simples, sem nomes internos de campos.

Os eventos SSE `status` também saem quando um grupo muda de monitorado, a lista de grupos é atualizada ou um objetivo é criado, editado ou apagado (o `setup` muda junto).

## Autenticação

Se a variável `AUTOPLANTAO_TOKEN` estiver definida, toda rota `/api` exige `Authorization: Bearer <token>` (sem ele: 401). O SSE (`/api/events`) também aceita `?token=<token>`, já que `EventSource` não manda cabeçalhos. Sem a variável, não há autenticação (dev).

CORS só para as origens do app (Tauri) e do front de dev (`CORS_ORIGINS` acrescenta outras). Requisição com `Origin` desconhecida recebe 403; sem `Origin` (curl, app nativo) passa.

Erro: status 4xx/5xx com `{error: string}`.
