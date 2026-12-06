import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const bodies = [
  { cnpj: "00000000000101", name: "Prefeitura de Aurora Modelo", city: "Aurora Modelo", uf: "PE", count: 12 },
  { cnpj: "00000000000102", name: "Fundo de Educação de Aurora Modelo", city: "Aurora Modelo", uf: "PE", count: 2 },
  { cnpj: "00000000000202", name: "Prefeitura de Vale Piloto", city: "Vale Piloto", uf: "MA", count: 3 },
];
const subjects = ["Materiais escolares", "Manutenção de prédios", "Equipamentos de informática",
  "Transporte escolar", "Serviços de jardinagem", "Insumos de saúde", "Material de expediente"];
const modes = { 6: "Pregão eletrônico", 7: "Pregão presencial", 8: "Dispensa de licitação", 9: "Inexigibilidade" };

function publications(filters) {
  const firstDay = filters.get("dataInicial");
  const day = filters.get("dataFinal");
  const mode = filters.get("codigoModalidadeContratacao");
  const page = Number(filters.get("pagina"));
  const cnpj = filters.get("cnpj");
  const uf = filters.get("uf");
  if (!/^\d{8}$/.test(firstDay) || !/^\d{8}$/.test(day) || firstDay > day ||
      filters.get("tamanhoPagina") !== "10" || !Object.hasOwn(modes, mode) || !Number.isInteger(page) || page < 1) {
    return [400];
  }
  if (uf === "RR") return [503];
  const year = Number(day.slice(0, 4));
  const published = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T08:00:00-03:00`;
  const items = bodies.filter(body => (!cnpj || cnpj === body.cnpj) && (!uf || uf === body.uf)).flatMap(body =>
    Array.from({ length: mode === "6" ? body.count : 1 }, (_, index) => {
      const number = Number(day.slice(4)) * 100 + (Number(mode) - 6) * 20 + index + 1;
      return {
        numeroControlePNCP: `${body.cnpj}-1-${String(number).padStart(6, "0")}/${year}`,
        objetoCompra: `${subjects[index % subjects.length]} · ${body.city} · exemplo ${index + 1}`,
        anoCompra: year,
        sequencialCompra: number,
        orgaoEntidade: { cnpj: body.cnpj, razaoSocial: body.name },
        unidadeOrgao: { municipioNome: body.city, ufSigla: body.uf, nomeUnidade: "Setor de Compras" },
        dataPublicacaoPncp: published,
        dataAtualizacaoGlobal: published,
        modalidadeNome: modes[mode],
        situacaoCompraNome: index % 3 === 2 ? "Suspensa" : "Divulgada no PNCP",
        valorTotalEstimado: index % 4 === 3 ? null : 9800 + index * 2450.5,
      };
    })
  );
  const data = items.slice((page - 1) * 10, page * 10);
  if (!data.length) return [204];
  return [200, { data, numeroPagina: page, totalRegistros: items.length, totalPaginas: Math.ceil(items.length / 10) }];
}

const server = createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, "http://fixtures");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.writeHead(405, { Allow: "GET" }).end();
    return;
  }
  if (pathname === "/pncp/publicacoes") {
    const [status, page] = publications(searchParams);
    res.writeHead(status, { "Content-Type": "application/json" }).end(page ? JSON.stringify(page) : undefined);
    return;
  }
  const detail = /^\/pncp\/orgaos\/(\d{14})\/compras\/(\d{4})\/(\d+)$/.exec(pathname);
  if (pathname === "/pncp/" || (detail && bodies.some(body => body.cnpj === detail[1]))) {
    const message = detail ? `Contratação fictícia ${detail[3]}/${detail[2]} · CNPJ ${detail[1]}` : "Fonte simulada para o laboratório local do NAAP Monitor";
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(
      `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>PNCP simulado</title><h1>PNCP simulado</h1><p>${message}</p></html>`
    );
    return;
  }
  const file = pathname === "/" ? "/index.html" : pathname;
  if (file !== "/index.html" && !/^\/assets\/[\w-]+\.(?:js|css)$/.test(file)) {
    res.writeHead(404).end();
    return;
  }
  const contentType = file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html";
  try {
    const content = await readFile(new URL(`./preview${file}`, import.meta.url));
    res.writeHead(200, { "Content-Type": `${contentType}; charset=utf-8` }).end(content);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(8211, "0.0.0.0");
