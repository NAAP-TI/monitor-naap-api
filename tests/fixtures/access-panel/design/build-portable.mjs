import { readFile, writeFile } from "node:fs/promises";

const dist = new URL("./dist/", import.meta.url);
const html = await readFile(new URL("index.html", dist), "utf8");
const script = html.match(/<script\b[^>]*\bsrc="(\.\/assets\/[\w-]+\.js)"[^>]*><\/script>/);
const stylesheet = html.match(/<link\b[^>]*\bhref="(\.\/assets\/[\w-]+\.css)"[^>]*>/);
if (!script || !stylesheet) throw new Error("O build precisa ter um script e uma folha de estilos locais.");

const [js, css] = await Promise.all([
  readFile(new URL(script[1], dist), "utf8"),
  readFile(new URL(stylesheet[1], dist), "utf8"),
]);
if (/<\/script/i.test(js) || /<\/style/i.test(css)) throw new Error("O build contém uma tag de fechamento inesperada.");

const standalone = html
  .replace(script[0], () => '<script type="module">\n' + js + '\n</script>')
  .replace(stylesheet[0], () => '<style>\n' + css + '\n</style>');
await writeFile(new URL("NAAP-Monitor-Previa.html", dist), standalone, "utf8");
