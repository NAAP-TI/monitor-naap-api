export const profiles = {
  admin: { name: "Ana Martins", role: "Administrador geral", area: "Gestão do escritório", title: "Painel administrativo",
    description: "Acompanhe equipes, carteiras e concessões de acesso em uma só visão.", action: ["acessos", "Gerenciar acessos"],
    menu: [["Gestão", [["inicio", "Visão geral", "▦"], ["acessos", "Pessoas e acessos", "◎"], ["grupos", "Grupos", "▤"], ["clientes", "Municípios e entidades", "◇"]]],
      ["Operação", [["licitacoes", "Consulta de licitações", "≡"], ["agenda", "Agenda de prazos", "◷"]]]] },
  lider: { name: "Helena Rocha", role: "Contador-líder", area: "Grupo Litoral", title: "Painel da liderança",
    description: "Acompanhe quem está na sua equipe, como as carteiras estão distribuídas e o que vence primeiro.", action: ["equipe", "Ver minha equipe"],
    menu: [["Equipe", [["inicio", "Visão geral", "▦"], ["equipe", "Minha equipe", "◎"], ["carteiras", "Carteiras da equipe", "▤"]]],
      ["Operação", [["agenda", "Agenda da equipe", "◷"], ["licitacoes", "Consulta de licitações", "≡"]]]] },
  contador: { name: "Marina Duarte", role: "Contador", area: "Grupo Litoral", title: "Painel do contador",
    description: "Acesse seus clientes, acompanhe as oportunidades e organize os próximos prazos da sua carteira.", action: ["carteiras", "Abrir minha carteira"],
    menu: [["Carteira", [["inicio", "Visão geral", "▦"], ["carteiras", "Minha carteira", "▤"], ["agenda", "Meus prazos", "◷"]]],
      ["Operação", [["licitacoes", "Consulta de licitações", "≡"]]]] },
};

export const groups = [
  { id: "litoral", name: "Grupo Litoral" },
  { id: "agreste", name: "Grupo Agreste" },
  { id: "sertão", name: "Grupo Sertão" },
];
export const people = [
  { id: "helena", name: "Helena Rocha", group: "litoral", role: "lider", active: true },
  { id: "marina", name: "Marina Duarte", group: "litoral", role: "contador", active: true, leader: "helena" },
  { id: "paulo", name: "Paulo Cruz", group: "litoral", role: "contador", active: true, leader: "helena" },
  { id: "beatriz", name: "Beatriz Luz", group: "litoral", role: "contador", active: true },
  { id: "leonardo", name: "Leonardo Lima", group: "agreste", role: "lider", active: true },
  { id: "carla", name: "Carla Soares", group: "agreste", role: "contador", active: true, leader: "leonardo" },
  { id: "joao", name: "João Freitas", group: "sertão", role: "contador", active: false },
  { id: "alice", name: "Alice Reis", group: "sertão", role: "contador", active: true },
];
export const clients = [
  { id: "vila", name: "Prefeitura de Vila Exemplo", city: "Vila Exemplo", group: "litoral", type: "Município" },
  { id: "educacao", name: "Fundo de Educação de Vila Exemplo", city: "Vila Exemplo", group: "litoral", type: "Entidade" },
  { id: "porto", name: "Prefeitura de Porto Modelo", city: "Porto Modelo", group: "litoral", type: "Município" },
  { id: "santa", name: "Prefeitura de Santa Aurora", city: "Santa Aurora", group: "agreste", type: "Município" },
  { id: "saude", name: "Fundo de Saúde de Santa Aurora", city: "Santa Aurora", group: "agreste", type: "Entidade" },
  { id: "serra", name: "Prefeitura de Serra Clara", city: "Serra Clara", group: "sertão", type: "Município" },
  { id: "vale", name: "Câmara Municipal do Vale Modelo", city: "Vale Modelo", group: "sertão", type: "Entidade" },
];
export const grants = [
  { id: "g1", person: "marina", client: "vila" }, { id: "g2", person: "marina", client: "educacao" },
  { id: "g3", person: "marina", client: "porto" }, { id: "g4", person: "paulo", client: "porto" },
  { id: "g5", person: "beatriz", client: "vila" }, { id: "g6", person: "carla", client: "santa" },
  { id: "g7", person: "carla", client: "saude" }, { id: "g8", person: "joao", client: "serra" },
  { id: "g9", person: "helena", client: "vila" },
];
export const opportunities = [
  { id: "o1", client: "educacao", title: "Aquisição de material escolar", deadline: "2026-12-07", type: "Pregão eletrônico", value: 28540 },
  { id: "o2", client: "vila", title: "Serviços de manutenção predial", deadline: "2026-12-09", type: "Concorrência", value: 125000 },
  { id: "o3", client: "porto", title: "Compra de equipamentos de informática", deadline: "2026-12-11", type: "Pregão eletrônico", value: 49000 },
  { id: "o4", client: "santa", title: "Apoio ao transporte escolar", deadline: "2026-12-14", type: "Dispensa", value: 34700 },
  { id: "o5", client: "serra", title: "Fornecimento de mobiliário", deadline: "2026-12-16", type: "Pregão eletrônico", value: 61300 },
];
export const activity = [
  { who: "Ana Martins", text: "Cadastrou o Grupo Sertão", when: "04 dez" },
  { who: "Ana Martins", text: "Concedeu acesso a Paulo Cruz para Porto Modelo", when: "03 dez" },
  { who: "Ana Martins", text: "Desativou a conta de João Freitas", when: "02 dez" },
];
