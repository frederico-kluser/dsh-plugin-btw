window.__ModuleLoader__.load({ id: "dsh-btw-sidecar", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
// src/client/index.ts
/** Serviços Cordis requeridos (vazio no esqueleto). */
const inject = [];
/** Aplicação do cliente (inerte até a F2-02). */
function apply(_ctx) {
	console.info("[dsh-btw] ativo (esqueleto do cliente)");
}

exports.apply = apply;
exports.inject = inject;
return module.exports; } });